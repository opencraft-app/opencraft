import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readSync, realpathSync, rmSync, writeSync } from "node:fs";
import { join, relative, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HISTORY_ITEM_CHUNK_BYTES, HISTORY_PAGE_BYTE_BUDGET, type AppServerThreadItem, type AppServerTurn } from "@opencraft/appserver-protocol";

export const ITEM_CHUNK_BYTES = HISTORY_ITEM_CHUNK_BYTES;
export type ItemOffset = { id: string; type?: string; offset: number; bytes: number; sha256: string; chunks?: string[] };
export type BlobMetadata = { hash: string; size: number };
export type NativeProjection = { path: string; bytes: number; sha256: string; items: ItemOffset[]; blobs: BlobMetadata[]; metadata: Record<string, unknown> };

/** Runs only in the cache storage Worker. The native database is a read-only
 * upstream mirror, never opened through an OpenCraft migration or writer. */
export function materializeNativeTurn(home: string, directory: string, threadId: string, turn: AppServerTurn,
  encode: (item: AppServerThreadItem) => { item: AppServerThreadItem; blobs: BlobMetadata[] }): NativeProjection | null {
  const nativePath = join(home, "thread_history_1.sqlite");
  if (!existsSync(nativePath) || turn.status === "inProgress") return null;
  const canonicalHome = realpathSync(home), path = realpathSync(nativePath), rel = relative(canonicalHome, path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw Error("Native history escaped its HOME");
  const db = new DatabaseSync(path, { readOnly: true, timeout: 1000 });
  let stage: string | undefined, fd: number | undefined;
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN");
    let rows;
    try {
      if (!db.prepare("SELECT 1 FROM thread_turns WHERE thread_id=? AND turn_id=?").get(threadId, turn.id)) return null;
      rows = db.prepare("SELECT rowid,item_id,item_type,length(CAST(item_json AS BLOB)) AS bytes FROM thread_items WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal,item_id");
    } catch (error) {
      if (/no such (table|column)/u.test(String(error))) return null;
      throw error;
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    stage = join(directory, `.native-${randomUUID()}.tmp`); fd = openSync(stage, "wx", 0o600);
    const { items: _items, itemsView: _view, ...metadata } = turn;
    const hash = createHash("sha256"), items: ItemOffset[] = [], blobs: BlobMetadata[] = [];
    let bytes = 0;
    const put = (data: Buffer | string) => { const b = typeof data === "string" ? Buffer.from(data) : data;
      for (let offset = 0; offset < b.length;) offset += writeSync(fd!, b, offset);
      hash.update(b); bytes += b.length; };
    put(JSON.stringify(metadata).slice(0, -1) + ',"items":[');
    for (const row of rows.iterate(threadId, turn.id)) {
      if (typeof row.item_id !== "string" || !Number.isSafeInteger(row.bytes) || Number(row.bytes) < 1) throw Error("Invalid native Item row");
      if (items.length) put(",");
      const start = bytes, itemHash = createHash("sha256"), chunks: string[] = [];
      let itemType = String(row.item_type || "unknown");
      if (Number(row.bytes) <= HISTORY_PAGE_BYTE_BUDGET) {
        const raw = db.prepare("SELECT item_json FROM thread_items WHERE rowid=? AND thread_id=? AND turn_id=?").get(row.rowid!, threadId, turn.id);
        const item = JSON.parse(String(raw!.item_json)) as AppServerThreadItem;
        if (item.id !== row.item_id || typeof item.type !== "string") throw Error("Invalid native Item identity");
        itemType = item.type;
        const encoded = encode(item), data = Buffer.from(JSON.stringify(encoded.item));
        itemHash.update(data); put(data); blobs.push(...encoded.blobs);
      } else {
        // An individually oversized Item never enters the network process or
        // a JS object. SQLite BLOB substrings copy bounded byte ranges only.
        const part = db.prepare("SELECT substr(CAST(item_json AS BLOB),?,?) AS data FROM thread_items WHERE rowid=? AND thread_id=? AND turn_id=?");
        for (let offset = 0; offset < Number(row.bytes); offset += ITEM_CHUNK_BYTES) {
          const data = part.get(offset + 1, ITEM_CHUNK_BYTES, row.rowid!, threadId, turn.id)?.data;
          if (!(data instanceof Uint8Array) || !data.length || data.length > ITEM_CHUNK_BYTES) throw Error("Native Item changed during read");
          const chunk = Buffer.from(data); chunks.push(createHash("sha256").update(chunk).digest("hex")); itemHash.update(chunk); put(chunk);
        }
      }
      items.push({ id: row.item_id, type: itemType, offset: start, bytes: bytes - start, sha256: itemHash.digest("hex"), ...(chunks.length ? { chunks } : {}) });
    }
    put("]}\n");
    closeSync(fd); fd = undefined;
    const result = { path: stage, bytes, sha256: hash.digest("hex"), items, blobs, metadata };
    stage = undefined;
    return result;
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (stage) rmSync(stage, { force: true });
    try { db.exec("ROLLBACK"); } finally { db.close(); }
  }
}

export function readItemBytes(fd: number, item: ItemOffset, offset = 0, length = item.bytes): Buffer {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > item.bytes) throw Error("Invalid Item byte range");
  if (item.chunks) {
    const result = Buffer.alloc(length);
    let written = 0;
    for (let block = Math.floor(offset / ITEM_CHUNK_BYTES); block * ITEM_CHUNK_BYTES < offset + length; block++) {
      const start = block * ITEM_CHUNK_BYTES, data = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, item.bytes - start));
      if (readSync(fd, data, 0, data.length, item.offset + start) !== data.length || createHash("sha256").update(data).digest("hex") !== item.chunks[block]) throw Error("Corrupt transcript Item chunk");
      const from = Math.max(offset, start) - start, end = Math.min(offset + length, start + data.length) - start;
      data.copy(result, written, from, end); written += end - from;
    }
    return result;
  }
  const data = Buffer.alloc(item.bytes);
  if (readSync(fd, data, 0, data.length, item.offset) !== data.length || createHash("sha256").update(data).digest("hex") !== item.sha256) throw Error("Corrupt transcript Item");
  return data.subarray(offset, offset + length);
}

/** Index an existing schema-2 JSONL record without materializing its Turn. This
 * companion is disposable; the original bytes and database schema stay intact. */
export function indexProjection(fd: number, offset: number, length: number, expected: string): Omit<NativeProjection, "path" | "blobs"> {
  const hash = createHash("sha256"), metadata: number[] = [], items: ItemOffset[] = [];
  let depth = 0, string = false, escape = false, token: number[] = [], collect = false;
  let role: "key" | "value" | undefined, key = "", rootKey = "", expectKey = false, itemKey = false;
  let inItems = false, itemStart = -1, current: { id?: string; type?: string } = {};
  for (let block = 0; block < length; block += ITEM_CHUNK_BYTES) {
    const buffer = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, length - block));
    if (readSync(fd, buffer, 0, buffer.length, offset + block) !== buffer.length) throw Error("Truncated transcript");
    hash.update(buffer);
    for (let n = 0; n < buffer.length; n++) {
      const c = buffer[n]!, position = block + n;
      if (!inItems || (depth === 2 && !string && c === 93)) {
        if (metadata.length > 1024 * 1024) throw Error("Transcript metadata exceeds byte budget");
        metadata.push(c);
      }
      if (string) {
        if (collect) { if (token.length >= 8192) throw Error("Invalid transcript identity"); token.push(c); }
        if (escape) { escape = false; continue; }
        if (c === 92) { escape = true; continue; }
        if (c !== 34) continue;
        string = false;
        if (collect) {
          const value = JSON.parse(Buffer.from(token).toString("utf8")) as string;
          if (role === "key") { if (depth === 1) rootKey = value; else key = value; }
          else if (depth === 3 && (key === "id" || key === "type")) current[key] = value;
        }
        role = undefined; collect = false;
        continue;
      }
      if (c === 34) {
        string = true; escape = false;
        role = (depth === 1 && expectKey || depth === 3 && itemKey) ? "key" : "value";
        collect = role === "key" && (depth === 1 || depth === 3) || role === "value" && inItems && depth === 3 && (key === "id" || key === "type");
        token = collect ? [c] : [];
        expectKey = false; itemKey = false;
      } else if (c === 123 || c === 91) {
        if (c === 91 && depth === 1 && rootKey === "items") { inItems = true; rootKey = ""; }
        if (c === 123 && inItems && depth === 2) { itemStart = position; current = {}; key = ""; itemKey = true; }
        depth++; if (depth === 1) expectKey = true;
      } else if (c === 125 || c === 93) {
        if (c === 125 && inItems && depth === 3) {
          if (itemStart < 0 || typeof current.id !== "string") throw Error("Invalid transcript Item");
          items.push({ id: current.id, type: current.type, offset: itemStart, bytes: position + 1 - itemStart, sha256: "" });
          itemStart = -1;
        }
        if (c === 93 && inItems && depth === 2) inItems = false;
        depth--;
      } else if (c === 44) { if (depth === 1) expectKey = true; if (depth === 3 && inItems) { itemKey = true; key = ""; } }
    }
  }
  if (depth !== 0 || string || hash.digest("hex") !== expected) throw Error("Corrupt transcript projection");
  const meta = JSON.parse(Buffer.from(metadata).toString("utf8")) as Record<string, unknown>;
  delete meta.items;
  for (const item of items) {
    const digest = createHash("sha256"), chunks: string[] = [];
    for (let n = 0; n < item.bytes; n += ITEM_CHUNK_BYTES) {
      const data = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, item.bytes - n));
      if (readSync(fd, data, 0, data.length, offset + item.offset + n) !== data.length) throw Error("Truncated transcript Item");
      digest.update(data); chunks.push(createHash("sha256").update(data).digest("hex"));
    }
    item.sha256 = digest.digest("hex");
    if (item.bytes > HISTORY_PAGE_BYTE_BUDGET) item.chunks = chunks;
  }
  return { bytes: length, sha256: expected, metadata: meta, items };
}
