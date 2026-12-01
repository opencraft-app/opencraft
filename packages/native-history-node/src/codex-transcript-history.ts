import { HISTORY_PAGE_BYTE_BUDGET, HISTORY_ITEM_CHUNK_BYTES } from "@opencraft/appserver-protocol";
import type { AppServerThread, AppServerTurn, AppServerThreadItem } from "@opencraft/appserver-protocol";
import { NativeItemPaginationUnsupported, TranscriptReadCache } from "./transcript-read-cache.js";
import { canonicalRolloutPath } from "./codex-rollout-reader.js";
import { access } from "node:fs/promises";
import { HISTORY_PREVIEW_CURSOR_EXPIRED } from "@opencraft/appserver-protocol/history-preview";

type Value = Record<string, unknown>;
type NativePage<T> = { data: T[]; nextCursor: string | null };
const object = (value: unknown): Value =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Value) : {};
export const CODEX_TRANSCRIPT_PAGE_BYTES = HISTORY_PAGE_BYTE_BUDGET;
const tooLarge = () =>
  Object.assign(new Error("History response is too large; use a smaller history page"), {
    code: -32072,
    data: { code: "HISTORY_RESPONSE_TOO_LARGE", retryable: false },
  });
const oversized = (error: unknown) => object(error).code === -32072;

/** Reuses the former native Host's disposable index and projection. Only
 * cache misses/dirty Turns use isolated, bounded native pages. */
export class CodexTranscriptHistory {
  readonly cache: TranscriptReadCache;
  private active = 0;
  constructor(
    directory: string,
    home: () => string,
    private readonly native: (method: string, params: Value, signal?: AbortSignal) => Promise<unknown>,
    storageWorkerURL?: URL,
    nativeRawSocket?: string,
    private readonly preserveNativeMetadata = false,
  ) {
    const storage = {
      resolve: async (_threadId: string, path: string) => {
        const selected = home();
        await canonicalRolloutPath(path, selected);
        return {
          nativeHome: selected,
          key: JSON.stringify(["single", selected]),
          validate: async () => {
            if (home() !== selected) throw new Error("Native storage owner changed during read");
          },
        };
      },
    };
    const page = async <T = AppServerTurn>(
      method: string,
      params: Value,
      signal?: AbortSignal,
    ): Promise<NativePage<T>> => {
      let limit = Number(params.limit);
      for (;;) {
        try {
          return (await native(method, { ...params, limit }, signal)) as NativePage<T>;
        } catch (error) {
          if (!oversized(error) || limit <= 1) throw error;
          limit = Math.max(1, Math.floor(limit / 2));
        }
      }
    };
    const listTurns = (
      threadId: string,
      cursor: string | null,
      limit: number,
      signal?: AbortSignal,
      sortDirection = "desc",
    ) => page("thread/turns/list", { threadId, cursor, limit, sortDirection, itemsView: "full" }, signal);
    const legacyParams = async (threadId: string, turnId: string, signal?: AbortSignal): Promise<Value> => {
      let cursor: string | null = null;
      const seen = new Set<string | null>();
      for (;;) {
        if (seen.has(cursor)) throw new Error("Repeated native Turn cursor");
        seen.add(cursor);
        const headers: NativePage<AppServerTurn> = await page(
          "thread/turns/list",
          { threadId, cursor, limit: 100, sortDirection: "desc", itemsView: "notLoaded" },
          signal,
        );
        const index = headers.data.findIndex((turn) => turn.id === turnId);
        if (index >= 0) {
          // Obtain opaque cursor boundaries from native, then materialize only
          // the selected Turn on older protocols without Item pagination.
          if (index > 0) {
            const prefix = await page(
              "thread/turns/list",
              { threadId, cursor, limit: index, sortDirection: "desc", itemsView: "notLoaded" },
              signal,
            );
            if (prefix.nextCursor === null) throw new Error("Native Turn boundary changed");
            cursor = prefix.nextCursor;
          }
          return { threadId, cursor, limit: 1, sortDirection: "desc", itemsView: "full" };
        }
        if (headers.nextCursor === null) throw new Error("Native Turn is unavailable");
        cursor = headers.nextCursor;
      }
    };
    const legacyItems = async (
      threadId: string,
      turnId: string,
      signal?: AbortSignal,
    ): Promise<AppServerThreadItem[]> => {
      const params = await legacyParams(threadId, turnId, signal);
      const body = await page("thread/turns/list", params, signal);
      if (body.data[0]?.id !== turnId || !Array.isArray(body.data[0].items))
        throw new Error("Native Turn identity changed");
      return [...body.data[0].items];
    };
    this.cache = new TranscriptReadCache(
      directory,
      {
        nativeSqliteItems: true,
        nativeRawSocket,
        turnReadParams: legacyParams,
        get nativeHome() {
          return home();
        },
        resolveSource: (threadId, path) => storage.resolve(threadId, path),
        readThread: async (threadId, signal) =>
          object(await native("thread/read", { threadId, includeTurns: false }, signal)).thread as AppServerThread,
        listTurns,
        listTurnHeaders: async (threadId, cursor, limit, signal) => {
          try {
            const result = await page(
              "thread/turns/list",
              { threadId, cursor, limit, sortDirection: "desc", itemsView: "notLoaded" },
              signal,
            );
            return {
              ...result,
              data: result.data.map((turn: AppServerTurn) =>
                turn.itemsView !== "notLoaded" && turn.items?.length
                  ? turn
                  : { ...turn, items: [], itemsView: "notLoaded" },
              ),
            };
          } catch (error) {
            if (![-32601, -32602].includes(Number(object(error).code))) throw error;
            return listTurns(threadId, cursor, limit, signal);
          }
        },
        listTurnItems: async (threadId, turnId, signal) => {
          const items: AppServerThreadItem[] = [],
            seen = new Set<string>();
          let cursor: string | null = null;
          let byteLimit = 1;
          do {
            let result;
            try {
              result = await page<Value>(
                "thread/items/list",
                { threadId, turnId, cursor, limit: byteLimit, sortDirection: "asc" },
                signal,
              );
            } catch (error) {
              if (![-32601, -32602].includes(Number(object(error).code))) throw error;
              try {
                return await legacyItems(threadId, turnId, signal);
              } catch (fallbackError) {
                if (![-32601, -32602].includes(Number(object(fallbackError).code))) throw fallbackError;
                throw new NativeItemPaginationUnsupported("Native Item pagination is unavailable", {
                  cause: fallbackError,
                });
              }
            }
            if (!Array.isArray(result.data) || !(result.nextCursor === null || typeof result.nextCursor === "string"))
              throw new Error("Invalid native Item page");
            for (const entry of result.data) {
              const item = object(entry.item ?? entry);
              if (typeof item.id !== "string" || (entry.turnId !== undefined && entry.turnId !== turnId))
                throw new Error("Invalid native Item");
              items.push(item as AppServerThreadItem);
            }
            const measured = Buffer.byteLength(JSON.stringify(result));
            byteLimit = Math.max(
              1,
              Math.min(
                100,
                Math.floor((result.data.length * (CODEX_TRANSCRIPT_PAGE_BYTES - 4096)) / Math.max(1, measured)),
              ),
            );
            cursor = result.nextCursor;
            if (cursor !== null && seen.has(cursor)) throw new Error("Repeated native Item cursor");
            if (cursor !== null) seen.add(cursor);
          } while (cursor !== null);
          return items;
        },
      },
      { pageBytes: CODEX_TRANSCRIPT_PAGE_BYTES, hydrationTurns: 4, storageWorkerURL },
    );
  }
  async request(method: string, params: Value, signal?: AbortSignal): Promise<unknown> {
    if (++this.active > 64) {
      this.active--;
      throw Object.assign(new Error("History reader is busy; retry the read"), {
        code: -32073,
        data: { code: "HISTORY_READ_UNAVAILABLE", retryable: true },
      });
    }
    try {
      const result = await this.read(
        method,
        params,
        signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      );
      if (Buffer.byteLength(JSON.stringify(result)) > CODEX_TRANSCRIPT_PAGE_BYTES) throw tooLarge();
      return result;
    } catch (error) {
      if (object(error).code === "TRANSCRIPT_CURSOR_EXPIRED")
        throw Object.assign(new Error("History page expired; reload its boundary"), {
          code: -32602,
          data: { code: HISTORY_PREVIEW_CURSOR_EXPIRED },
        });
      if (oversized(error)) throw tooLarge();
      if (typeof object(error).code === "number") throw error;
      throw Object.assign(new Error(error instanceof Error ? error.message : "History read unavailable"), {
        code: -32073,
        data: { code: "HISTORY_READ_UNAVAILABLE", retryable: true },
      });
    } finally {
      this.active--;
    }
  }
  private async read(method: string, params: Value, signal: AbortSignal): Promise<unknown> {
    const threadId = String(params.threadId ?? "");
    if (params.detailItemRange !== undefined) {
      const range = object(params.detailItemRange);
      if (
        typeof params.detailItemId !== "string" ||
        !Number.isSafeInteger(range.offset) ||
        Number(range.offset) < 0 ||
        !Number.isSafeInteger(range.maxBytes) ||
        Number(range.maxBytes) < 1 ||
        Number(range.maxBytes) > HISTORY_ITEM_CHUNK_BYTES
      )
        throw Object.assign(new Error("Invalid history Item byte range"), { code: -32602 });
    }
    if (method === "thread/turns/list") {
      let limit = typeof params.limit === "number" ? params.limit : 10;
      for (;;) {
        const result = await this.cache.page(
          threadId,
          params.detailTurnId !== undefined ? null : params.cursor == null ? null : String(params.cursor),
          limit,
          undefined,
          params.itemsView === "notLoaded"
            ? "notLoaded"
            : params.itemsView === "presentation"
              ? "presentation"
              : "full",
          params.sortDirection === "asc" ? "asc" : "desc",
          signal,
          undefined,
          typeof params.detailItemId === "string" ? params.detailItemId : undefined,
          params.imageResources === true,
          typeof params.detailTurnId === "string" ? { id: params.detailTurnId } : undefined,
          params.detailItemRange as { offset: number; maxBytes: number } | undefined,
        );
        if (Buffer.byteLength(JSON.stringify(result)) <= CODEX_TRANSCRIPT_PAGE_BYTES) return result;
        if (limit <= 1 || params.detailItemId !== undefined) throw tooLarge();
        limit = Math.max(1, Math.floor(limit / 2));
      }
    }
    if (
      method === "thread/items/list" &&
      typeof params.turnId === "string" &&
      (params.cursor == null || String(params.cursor).startsWith("transcript-items:"))
    ) {
      const metadata = object(
        object(await this.native("thread/read", { threadId, includeTurns: false }, signal)).thread,
      );
      const local =
        typeof metadata.path === "string" &&
        (await access(metadata.path).then(
          () => true,
          () => false,
        ));
      if (local)
        return this.cache.itemsPage(
          threadId,
          params.turnId,
          params.cursor == null ? null : String(params.cursor),
          typeof params.limit === "number" ? params.limit : 100,
          params.sortDirection === "desc" ? "desc" : "asc",
          signal,
        );
      if (params.cursor != null)
        throw Object.assign(Error("Transcript cursor expired"), { code: "TRANSCRIPT_CURSOR_EXPIRED" });
    }
    if (method === "thread/read" && params.initialTurnsPage) {
      const metadata = object(await this.native(method, { threadId, includeTurns: false }, signal));
      const initialTurnsPage = await this.read(
        "thread/turns/list",
        { ...object(params.initialTurnsPage), threadId },
        signal,
      );
      return {
        ...metadata,
        thread: {
          ...object(metadata.thread),
          historyMode: "paginated",
          historyTurnCount: object(initialTurnsPage).totalTurnCount,
        },
        initialTurnsPage,
      };
    }
    if (method === "thread/read") {
      // A failed first page can make clients retry metadata without a window.
      // Even explicit full reads must not ask native for a whole rollout: an
      // upstream relay may receive that frame before this port can bound it.
      const metadata = object(await this.native(method, { ...params, includeTurns: false }, signal));
      const turns: AppServerTurn[] = [];
      const result = {
        ...metadata,
        boundedHistoryVersion: 1,
        thread: {
          ...object(metadata.thread),
          turns,
          ...(!this.preserveNativeMetadata || params.includeTurns === true ? { historyMode: "paginated" } : {}),
        },
      };
      if (params.includeTurns === true) {
        let bytes = Buffer.byteLength(JSON.stringify(result));
        let cursor: string | null = null;
        const seen = new Set<string | null>();
        do {
          if (seen.has(cursor)) throw new Error("Repeated transcript cursor");
          seen.add(cursor);
          let page: { data: AppServerTurn[]; nextCursor: string | null };
          try {
            page = (await this.read(
              "thread/turns/list",
              {
                threadId,
                cursor,
                limit: 100,
                itemsView: "full",
                sortDirection: "asc",
              },
              signal,
            )) as { data: AppServerTurn[]; nextCursor: string | null };
          } catch (error) {
            // Native materializes an empty allocation on includeTurns before
            // reporting its absent index. Preserve that lifecycle contract on
            // the independent 8MiB socket; an oversized reply stays isolated.
            if (cursor !== null || turns.length || ![-32600, -32601].includes(Number(object(error).code))) throw error;
            const fallback = object(await this.native(method, { ...params, includeTurns: true }, signal));
            return { ...fallback, thread: { ...object(fallback.thread), historyMode: "paginated" } };
          }
          for (const turn of page.data) {
            if (turn.items?.some((item) => item.historyDetail)) throw tooLarge();
            bytes += Buffer.byteLength(JSON.stringify(turn)) + (turns.length ? 1 : 0);
            if (bytes > CODEX_TRANSCRIPT_PAGE_BYTES) throw tooLarge();
            turns.push(turn);
          }
          cursor = page.nextCursor;
        } while (cursor !== null);
      }
      return result;
    }
    if (method === "thread/items/list") {
      let limit = typeof params.limit === "number" ? params.limit : 100;
      for (;;) {
        try {
          const result = await this.native(method, { ...params, limit }, signal);
          if (Buffer.byteLength(JSON.stringify(result)) <= CODEX_TRANSCRIPT_PAGE_BYTES) return result;
          throw tooLarge();
        } catch (error) {
          if (!oversized(error) || limit <= 1) throw error;
          limit = Math.max(1, Math.floor(limit / 2));
        }
      }
    }
    return this.native(method, params, signal);
  }
  close(): Promise<void> {
    return this.cache.close();
  }
}
