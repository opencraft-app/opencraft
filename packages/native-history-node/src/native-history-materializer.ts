import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readSync, realpathSync, rmSync, writeSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { isContainedRelativePath } from "./codex-rollout-reader.js";
import { NATIVE_HISTORY_EXPORTER } from "./native-history-exporter.js";
import { NATIVE_HISTORY_RPC_READER } from "./native-history-rpc-reader.js";
import {
  HISTORY_ITEM_CHUNK_BYTES,
  HISTORY_PAGE_BYTE_BUDGET,
  type AppServerThreadItem,
  type AppServerTurn,
} from "@opencraft/appserver-protocol";

export const ITEM_CHUNK_BYTES = HISTORY_ITEM_CHUNK_BYTES;
export type ItemOffset = {
  id: string;
  type?: string;
  offset: number;
  bytes: number;
  sha256: string;
  chunks?: string[];
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  preview?: Record<string, unknown>;
};
export type BlobMetadata = { hash: string; size: number };
export type NativeProjection = {
  path: string;
  bytes: number;
  sha256: string;
  items: ItemOffset[];
  blobs: BlobMetadata[];
  metadata: Record<string, unknown>;
};

/** The foreign SQLite owner is never migrated or written. A read-only
 * incremental BLOB handle keeps a single huge TEXT value off the JS heap. */
export function materializeNativeTurn(
  home: string,
  directory: string,
  threadId: string,
  turn: AppServerTurn,
  _encode: (item: AppServerThreadItem) => { item: AppServerThreadItem; blobs: BlobMetadata[] },
  source: string,
  blobDirectory: string,
  cancellation?: { path: string; deadline: number },
  sourceBytes?: number,
): NativeProjection | null {
  const nativePath = join(home, "thread_history_1.sqlite");
  if (!existsSync(nativePath)) return null;
  const canonicalHome = realpathSync(home),
    path = realpathSync(nativePath),
    rel = relative(canonicalHome, path);
  if (!isContainedRelativePath(rel)) throw Error("Native history escaped its HOME");
  const stage = join(directory, `.native-${randomUUID()}.tmp`),
    deadline = cancellation?.deadline ?? Date.now() + 30_000;
  const { items: _items, itemsView: _view, ...metadata } = turn;
  const child = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", NATIVE_HISTORY_EXPORTER], {
    input: JSON.stringify({
      home: canonicalHome,
      source,
      threadId,
      turnId: turn.id,
      path: stage,
      blobs: blobDirectory,
      metadata,
      deadline,
      cancel: cancellation?.path,
      ...(sourceBytes === undefined ? {} : { sourceBytes }),
    }),
    encoding: "utf8",
    timeout: Math.max(1, deadline - Date.now()),
    maxBuffer: HISTORY_PAGE_BYTE_BUDGET,
    windowsHide: true,
  });
  if (child.error || child.status !== 0) {
    rmSync(stage, { force: true });
    if ((child.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return null;
    throw Error(
      "Native history projection unavailable: " +
        (child.stderr?.slice(-1024) ?? child.error?.message ?? "reader failed"),
    );
  }
  const result = JSON.parse(child.stdout);
  if (result?.pending)
    throw Object.assign(Error("Native history projection is catching up"), {
      code: -32073,
      data: { code: "HISTORY_READ_UNAVAILABLE", retryable: true },
    });
  return result as NativeProjection | null;
}

export function materializeNativeRpcTurn(
  home: string,
  directory: string,
  threadId: string,
  turn: AppServerTurn,
  socket: string,
  params: Record<string, unknown>,
  encode: (item: AppServerThreadItem) => { item: AppServerThreadItem; blobs: BlobMetadata[] },
  cancellation?: { path: string; deadline: number },
): NativeProjection {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const replyPath = join(directory, `.rpc-${randomUUID()}.tmp`),
    path = join(directory, `.native-${randomUUID()}.tmp`);
  const deadline = cancellation?.deadline ?? Date.now() + 30_000;
  let source: number | undefined,
    output: number | undefined,
    complete = false;
  try {
    const child = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", NATIVE_HISTORY_RPC_READER], {
      input: JSON.stringify({ home, socket, params, path: replyPath, deadline, cancel: cancellation?.path }),
      encoding: "utf8",
      timeout: Math.max(1, deadline - Date.now()),
      maxBuffer: HISTORY_ITEM_CHUNK_BYTES,
      windowsHide: true,
    });
    if (child.error || child.status !== 0)
      throw Object.assign(Error("Native legacy history is unavailable"), {
        code: child.stderr?.includes("byte budget") ? -32072 : -32073,
      });
    const bytes = Number(JSON.parse(child.stdout).bytes);
    source = openSync(replyPath, "r");
    let depth = 0,
      quoted = false,
      escape = false,
      keyDepth = 0,
      token: number[] = [],
      rootKey = "",
      key = "",
      inData = false;
    let begin = -1,
      end = -1,
      count = 0;
    const expecting = new Set<number>();
    for (let at = 0; at < bytes; at += ITEM_CHUNK_BYTES) {
      const buffer = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, bytes - at));
      if (readSync(source, buffer, 0, buffer.length, at) !== buffer.length)
        throw Error("Truncated native history reply");
      for (let i = 0; i < buffer.length; i++) {
        const c = buffer[i]!;
        if (quoted) {
          if (keyDepth) {
            if (token.length > 8192) throw Error("Invalid native reply key");
            token.push(c);
          }
          if (escape) {
            escape = false;
            continue;
          }
          if (c === 92) {
            escape = true;
            continue;
          }
          if (c !== 34) continue;
          quoted = false;
          if (keyDepth) {
            const value = JSON.parse(Buffer.from(token).toString("utf8"));
            if (keyDepth === 1) rootKey = value;
            else key = value;
          }
          keyDepth = 0;
          continue;
        }
        if (c === 34) {
          quoted = true;
          keyDepth = depth <= 2 && expecting.has(depth) ? depth : 0;
          token = [c];
          expecting.delete(depth);
        } else if (c === 123 || c === 91) {
          if (c === 91 && depth === 2 && rootKey === "result" && key === "data") inData = true;
          if (c === 123 && inData && depth === 3) {
            count++;
            if (begin < 0) begin = at + i;
          }
          depth++;
          if (c === 123 && depth <= 2) expecting.add(depth);
        } else if (c === 125 || c === 93) {
          if (c === 125 && inData && depth === 4 && end < 0) end = at + i + 1;
          if (c === 93 && inData && depth === 3) inData = false;
          depth--;
        } else if (c === 44 && depth <= 2) expecting.add(depth);
      }
    }
    if (count !== 1 || begin < 0 || end <= begin || depth !== 0 || quoted) {
      if (bytes <= HISTORY_PAGE_BYTE_BUDGET) {
        const buffer = Buffer.alloc(bytes);
        readSync(source, buffer, 0, bytes, 0);
        const value = JSON.parse(buffer.toString("utf8"));
        if (value.error) throw Object.assign(Error(String(value.error.message)), value.error);
      }
      throw Error("Native Turn was not returned");
    }
    const checksum = createHash("sha256");
    for (let at = begin; at < end; at += ITEM_CHUNK_BYTES) {
      const buffer = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, end - at));
      if (readSync(source, buffer, 0, buffer.length, at) !== buffer.length) throw Error("Truncated native Turn");
      checksum.update(buffer);
    }
    const index = indexProjection(source, begin, end - begin, checksum.digest("hex"));
    if (index.metadata.id !== turn.id) throw Error("Native Turn identity changed");
    output = openSync(path, "wx", 0o600);
    const hash = createHash("sha256"),
      items: ItemOffset[] = [],
      blobs: BlobMetadata[] = [];
    let length = 0;
    const put = (data: Buffer | string) => {
      if (Date.now() >= deadline || (cancellation && existsSync(cancellation.path)))
        throw Error("History read cancelled");
      const b = typeof data === "string" ? Buffer.from(data) : data;
      for (let n = 0; n < b.length;) n += writeSync(output!, b, n);
      hash.update(b);
      length += b.length;
    };
    put(JSON.stringify(index.metadata).slice(0, -1) + ',"items":[');
    for (const item of index.items) {
      if (items.length) put(",");
      const offset = length;
      if (item.bytes <= HISTORY_PAGE_BYTE_BUDGET) {
        const encoded = encode(
          JSON.parse(readItemBytes(source, { ...item, offset: begin + item.offset }).toString("utf8")),
        );
        const buffer = Buffer.from(JSON.stringify(encoded.item));
        put(buffer);
        blobs.push(...encoded.blobs);
        items.push({
          ...item,
          offset,
          bytes: buffer.length,
          chunks: undefined,
          sha256: createHash("sha256").update(buffer).digest("hex"),
        });
      } else {
        for (let at = 0; at < item.bytes; at += ITEM_CHUNK_BYTES)
          put(
            readItemBytes(
              source,
              { ...item, offset: begin + item.offset },
              at,
              Math.min(ITEM_CHUNK_BYTES, item.bytes - at),
            ),
          );
        items.push({ ...item, offset });
      }
    }
    put("]}\n");
    closeSync(output);
    output = undefined;
    complete = true;
    return { path, bytes: length, sha256: hash.digest("hex"), items, blobs, metadata: index.metadata };
  } finally {
    if (source !== undefined) closeSync(source);
    if (output !== undefined) closeSync(output);
    rmSync(replyPath, { force: true });
    if (!complete) rmSync(path, { force: true });
  }
}

export function readItemBytes(fd: number, item: ItemOffset, offset = 0, length = item.bytes): Buffer {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > item.bytes
  )
    throw Error("Invalid Item byte range");
  if (item.chunks) {
    const result = Buffer.alloc(length);
    let written = 0;
    for (let block = Math.floor(offset / ITEM_CHUNK_BYTES); block * ITEM_CHUNK_BYTES < offset + length; block++) {
      const start = block * ITEM_CHUNK_BYTES,
        data = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, item.bytes - start));
      if (
        readSync(fd, data, 0, data.length, item.offset + start) !== data.length ||
        createHash("sha256").update(data).digest("hex") !== item.chunks[block]
      )
        throw Error("Corrupt transcript Item chunk");
      const from = Math.max(offset, start) - start,
        end = Math.min(offset + length, start + data.length) - start;
      data.copy(result, written, from, end);
      written += end - from;
    }
    return result;
  }
  const data = Buffer.alloc(item.bytes);
  if (
    readSync(fd, data, 0, data.length, item.offset) !== data.length ||
    createHash("sha256").update(data).digest("hex") !== item.sha256
  )
    throw Error("Corrupt transcript Item");
  return data.subarray(offset, offset + length);
}

/** Index an existing schema-2 JSONL record without materializing its Turn. This
 * companion is disposable; the original bytes and database schema stay intact. */
export function indexProjection(
  fd: number,
  offset: number,
  length: number,
  expected: string,
): Omit<NativeProjection, "path" | "blobs"> {
  const hash = createHash("sha256"),
    metadata: number[] = [],
    items: ItemOffset[] = [];
  let depth = 0,
    string = false,
    escape = false,
    token: number[] = [],
    collect = false;
  let role: "key" | "value" | undefined,
    key = "",
    rootKey = "",
    expectKey = false,
    itemKey = false;
  let inItems = false,
    itemStart = -1,
    current: {
      id?: string;
      type?: string;
      clientId?: string;
      status?: string;
      startedAtMs?: number | null;
      completedAtMs?: number | null;
    } = {};
  let clockToken = "";
  for (let block = 0; block < length; block += ITEM_CHUNK_BYTES) {
    const buffer = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, length - block));
    if (readSync(fd, buffer, 0, buffer.length, offset + block) !== buffer.length) throw Error("Truncated transcript");
    hash.update(buffer);
    for (let n = 0; n < buffer.length; n++) {
      const c = buffer[n]!,
        position = block + n;
      if (!string && inItems && depth === 3 && (key === "startedAtMs" || key === "completedAtMs")) {
        if (c === 44 || c === 125) {
          if (clockToken.trim()) {
            const value: unknown = JSON.parse(clockToken);
            if (value !== null && (typeof value !== "number" || !Number.isFinite(value)))
              throw Error("Invalid transcript clock");
            current[key] = value as number | null;
          }
          clockToken = "";
        } else if (c !== 58) {
          if (clockToken.length > 64) throw Error("Invalid transcript clock");
          clockToken += String.fromCharCode(c);
        }
      }
      if (!inItems || (depth === 2 && !string && c === 93)) {
        if (metadata.length > 1024 * 1024) throw Error("Transcript metadata exceeds byte budget");
        metadata.push(c);
      }
      if (string) {
        if (collect) {
          if (token.length >= 8192) throw Error("Invalid transcript identity");
          token.push(c);
        }
        if (escape) {
          escape = false;
          continue;
        }
        if (c === 92) {
          escape = true;
          continue;
        }
        if (c !== 34) continue;
        string = false;
        if (collect) {
          const value = JSON.parse(Buffer.from(token).toString("utf8")) as string;
          if (role === "key") {
            if (depth === 1) rootKey = value;
            else key = value;
          } else if (depth === 3 && (key === "id" || key === "type" || key === "clientId" || key === "status"))
            current[key] = value;
        }
        role = undefined;
        collect = false;
        continue;
      }
      if (c === 34) {
        string = true;
        escape = false;
        role = (depth === 1 && expectKey) || (depth === 3 && itemKey) ? "key" : "value";
        collect =
          (role === "key" && (depth === 1 || depth === 3)) ||
          (role === "value" &&
            inItems &&
            depth === 3 &&
            (key === "id" || key === "type" || key === "clientId" || key === "status"));
        token = collect ? [c] : [];
        expectKey = false;
        itemKey = false;
      } else if (c === 123 || c === 91) {
        if (c === 91 && depth === 1 && rootKey === "items") {
          inItems = true;
          rootKey = "";
        }
        if (c === 123 && inItems && depth === 2) {
          itemStart = position;
          current = {};
          key = "";
          itemKey = true;
        }
        depth++;
        if (depth === 1) expectKey = true;
      } else if (c === 125 || c === 93) {
        if (c === 125 && inItems && depth === 3) {
          if (itemStart < 0 || typeof current.id !== "string") throw Error("Invalid transcript Item");
          items.push({
            id: current.id,
            type: current.type,
            preview: { ...current },
            ...(Object.hasOwn(current, "startedAtMs") ? { startedAtMs: current.startedAtMs } : {}),
            ...(Object.hasOwn(current, "completedAtMs") ? { completedAtMs: current.completedAtMs } : {}),
            offset: itemStart,
            bytes: position + 1 - itemStart,
            sha256: "",
          });
          itemStart = -1;
        }
        if (c === 93 && inItems && depth === 2) inItems = false;
        depth--;
      } else if (c === 44) {
        if (depth === 1) expectKey = true;
        if (depth === 3 && inItems) {
          itemKey = true;
          key = "";
        }
      }
    }
  }
  if (depth !== 0 || string || hash.digest("hex") !== expected) throw Error("Corrupt transcript projection");
  const meta = JSON.parse(Buffer.from(metadata).toString("utf8")) as Record<string, unknown>;
  delete meta.items;
  for (const item of items) {
    const digest = createHash("sha256"),
      chunks: string[] = [];
    for (let n = 0; n < item.bytes; n += ITEM_CHUNK_BYTES) {
      const data = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, item.bytes - n));
      if (readSync(fd, data, 0, data.length, offset + item.offset + n) !== data.length)
        throw Error("Truncated transcript Item");
      digest.update(data);
      chunks.push(createHash("sha256").update(data).digest("hex"));
    }
    item.sha256 = digest.digest("hex");
    if (item.bytes > HISTORY_PAGE_BYTE_BUDGET) item.chunks = chunks;
  }
  return { bytes: length, sha256: expected, metadata: meta, items };
}
