import { AppServerRpcError, isHistoryResponseTooLargeError, type AppServerClient } from "@opencraft/appserver-client";
import { HISTORY_ITEM_CHUNK_BYTES, type AppServerThreadItem } from "@opencraft/appserver-protocol";
import { parseLocalItemCursor } from "./local-item-detail";

export async function readLocalHistoryItem(
  client: AppServerClient,
  params: { threadId: string; turnId: string; itemId: string; cursor: string; openArchivedHistory?: true },
  timeoutMs: number,
  signal: AbortSignal,
  assertCurrent: () => void,
): Promise<AppServerThreadItem> {
  const local = parseLocalItemCursor(params.cursor);
  if (!local || local.turnId !== params.turnId) throw new Error("Invalid local history cursor");
  let cursor = local.cursor,
    limit = 100,
    rebased = false;
  const visited = new Set<string | null>();
  for (;;) {
    assertCurrent();
    let page;
    try {
      page = await client.request(
        "thread/items/list",
        {
          threadId: params.threadId,
          turnId: params.turnId,
          cursor,
          limit,
          sortDirection: "asc",
          ...(params.openArchivedHistory ? { openArchivedHistory: true } : {}),
        },
        { timeoutMs, priority: "user-visible", signal },
      );
    } catch (error) {
      if (isHistoryResponseTooLargeError(error) && limit > 1) {
        limit = Math.max(1, Math.floor(limit / 2));
        continue;
      }
      if (
        !rebased &&
        error instanceof AppServerRpcError &&
        (error.data as { code?: unknown })?.code === "HISTORY_PREVIEW_CURSOR_EXPIRED"
      ) {
        cursor = null;
        rebased = true;
        visited.clear();
        continue;
      }
      throw error;
    }
    assertCurrent();
    const item = page.data
      .map((entry) =>
        entry.item && typeof entry.item === "object"
          ? ({
              ...entry.item,
              ...Object.fromEntries(
                ["startedAtMs", "completedAtMs"].flatMap((key) =>
                  Object.hasOwn(entry, key) ? [[key, entry[key]]] : [],
                ),
              ),
            } as AppServerThreadItem)
          : entry,
      )
      .find((candidate) => candidate.id === params.itemId) as AppServerThreadItem | undefined;
    if (item) return item;
    if (page.nextCursor === null || visited.has(page.nextCursor)) throw new Error("History Item detail is unavailable");
    visited.add(cursor);
    cursor = page.nextCursor;
  }
}

/** Loaded only for an explicit streaming disclosure, outside startup. */
export async function streamHistoryItem(
  client: AppServerClient,
  params: { threadId: string; detailTurnId: string; detailItemId: string; cursor: string; openArchivedHistory?: true },
  timeoutMs: number,
  signal: AbortSignal,
  assertSource: () => void,
  write: (chunk: Uint8Array, projected: AppServerThreadItem) => void | Promise<void>,
  knownItem?: AppServerThreadItem,
): Promise<void> {
  const read = (range?: { offset: number; maxBytes: number }) =>
    client.request(
      "thread/turns/list",
      {
        ...params,
        ...(range ? { detailItemRange: range } : {}),
        limit: 1,
        itemsView: "full",
        sortDirection: "desc",
      },
      { timeoutMs, priority: "user-visible", signal },
    );
  const first = knownItem ? { data: [{ id: params.detailTurnId, items: [knownItem] }] } : await read();
  assertSource();
  const projected = first.data[0]?.items?.find((candidate) => candidate.id === params.detailItemId),
    detail = projected?.historyDetail;
  if (first.data[0]?.id !== params.detailTurnId || !projected) throw new Error("History Item detail is unavailable");
  if (!detail) {
    // An inline detail keeps the same contract as the range branch: chunks of at most HISTORY_ITEM_CHUNK_BYTES,
    // with the source checked between them.
    const bytes = new TextEncoder().encode(JSON.stringify(projected));
    for (let offset = 0; offset < bytes.length; offset += HISTORY_ITEM_CHUNK_BYTES) {
      await write(bytes.subarray(offset, offset + HISTORY_ITEM_CHUNK_BYTES), projected);
      assertSource();
    }
    return;
  }
  if (!Number.isSafeInteger(detail.byteLength) || !detail.byteLength || !detail.sha256)
    throw new Error("Invalid History Item descriptor");
  let offset = 0;
  while (offset < detail.byteLength) {
    const page = await read({ offset, maxBytes: HISTORY_ITEM_CHUNK_BYTES });
    assertSource();
    const candidate = page.data[0]?.items?.find((candidate) => candidate.id === params.detailItemId);
    const chunk = candidate?.historyContentChunk as
      { offset?: unknown; totalBytes?: unknown; sha256?: unknown; data?: unknown; nextOffset?: unknown } | undefined;
    if (
      page.data[0]?.id !== params.detailTurnId ||
      !chunk ||
      chunk.offset !== offset ||
      chunk.totalBytes !== detail.byteLength ||
      chunk.sha256 !== detail.sha256 ||
      typeof chunk.data !== "string"
    )
      throw new Error("History Item chunk changed");
    const bytes = Uint8Array.from(atob(chunk.data), (value) => value.charCodeAt(0));
    if (!bytes.length || bytes.length > HISTORY_ITEM_CHUNK_BYTES || offset + bytes.length > detail.byteLength)
      throw new Error("Invalid History Item chunk");
    offset += bytes.length;
    if (chunk.nextOffset !== (offset < detail.byteLength ? offset : null))
      throw new Error("Invalid History Item continuation");
    await write(bytes, projected);
    assertSource();
  }
}

export async function restoreHistoryItem(
  client: AppServerClient,
  params: { threadId: string; detailTurnId: string; detailItemId: string; cursor: string; openArchivedHistory?: true },
  preview: AppServerThreadItem,
  timeoutMs: number,
  signal: AbortSignal,
  assertSource: () => void,
): Promise<AppServerThreadItem> {
  assertSource();
  let full: AppServerThreadItem | undefined;
  if (params.cursor.startsWith("client-history-item:"))
    full = await readLocalHistoryItem(
      client,
      {
        threadId: params.threadId,
        turnId: params.detailTurnId,
        itemId: params.detailItemId,
        cursor: params.cursor,
        ...(params.openArchivedHistory ? { openArchivedHistory: true } : {}),
      },
      timeoutMs,
      signal,
      assertSource,
    );
  else {
    const page = await client.request(
      "thread/turns/list",
      { ...params, limit: 1, itemsView: "full", sortDirection: "desc" },
      { timeoutMs, priority: "user-visible", signal },
    );
    assertSource();
    if (page.data[0]?.id === params.detailTurnId)
      full = page.data[0].items?.find((item) => item.id === params.detailItemId);
  }
  assertSource();
  if (!full) throw new Error("History Item detail is unavailable");
  const detail = full.historyDetail;
  if (!detail) return full;
  if (!Number.isSafeInteger(detail.byteLength) || !detail.byteLength) throw new Error("Invalid History Item length");
  if (detail.byteLength > 64 * 1024 * 1024)
    throw new AppServerRpcError({
      code: -32072,
      message: "History Item requires streaming detail",
      data: { code: "HISTORY_ITEM_STREAM_REQUIRED", byteLength: detail.byteLength },
    });
  const bytes = new Uint8Array(detail.byteLength);
  let offset = 0;
  await streamHistoryItem(
    client,
    { ...params, cursor: detail.cursor },
    timeoutMs,
    signal,
    assertSource,
    (chunk) => {
      bytes.set(chunk, offset);
      offset += chunk.length;
    },
    full,
  );
  if (offset !== bytes.length) throw new Error("Truncated History Item");
  const decoded = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes)) as AppServerThreadItem;
  if (!decoded || typeof decoded !== "object" || decoded.type !== full.type)
    throw new Error("Invalid History Item detail");
  const { historyDetail: _detail, outputBlobRef: _blob, sender: _sender, attachments: _attachments, ...body } = decoded;
  return {
    ...body,
    id: params.detailItemId,
    ...Object.fromEntries(
      ["sender", "attachments", "clientId", "startedAtMs", "completedAtMs"].flatMap((key) =>
        Object.hasOwn(full, key) ? [[key, full[key]]] : Object.hasOwn(preview, key) ? [[key, preview[key]]] : [],
      ),
    ),
  } as AppServerThreadItem;
}
