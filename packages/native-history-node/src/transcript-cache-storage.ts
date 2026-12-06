import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openManagedDatabase, createSchemaValidator, type DatabaseOutcome } from "@opencraft/sqlite-node";
import type { AppServerTurn, HistoryImageResource, ThreadTurnsListResponse } from "@opencraft/appserver-protocol";
import { isContainedRelativePath } from "./codex-rollout-reader.js";
import { materializeNativeTurn, materializeNativeRpcTurn, indexProjection, readItemBytes, ITEM_CHUNK_BYTES, type ItemOffset, type NativeProjection } from "./native-history-materializer.js";
import { StringDecoder } from "node:string_decoder";
function object(value: unknown): Record<string, any> {return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,any>:{};}
const OUTPUT_FIELDS = ["aggregatedOutput", "output", "result", "structuredResult", "contentItems", "results"] as const;
import { TRANSCRIPT_CACHE_MIGRATIONS, TRANSCRIPT_CACHE_SQL as SQL } from "./transcript-cache-schema.js";
type Row = Record<string, any>;
export type TranscriptItemsView = "full" | "notLoaded" | "presentation" | "text";
function stamp(path: string, withCtime = true): { identity: string; watermark: string; position: number } {
  const s = statSync(path, { bigint: true });
  if (!s.isFile() || s.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Invalid native transcript");
  const identity = `${s.dev}:${s.ino}`;
  return { identity, watermark: `${identity}:${s.size}:${s.mtimeNs}${withCtime ? `:${s.ctimeNs}` : ""}`, position: Number(s.size) };
}
function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const value = run(); db.exec("COMMIT"); return value; }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}
type ImageResources = Readonly<Record<string, HistoryImageResource>>;
function encodeTurn(turn: AppServerTurn, resources: ImageResources = {}) {
  if (typeof turn.id !== "string" || !Array.isArray(turn.items)) throw new Error("Invalid native Turn");
  const blobs: { hash: string; size: number; body: Buffer }[] = [];
  const items = turn.items.map(item => {
    const preview = { ...item }, refs: Record<string, unknown> = {};
    // This namespace is cache-owned; native payloads cannot manufacture a resource receipt.
    delete preview.outputBlobRef;
    for (const key of OUTPUT_FIELDS) {
      const value = preview[key];
      if (value == null) continue;
      const encoded = typeof value === "string" ? value : JSON.stringify(value);
      if (encoded === undefined || Buffer.byteLength(encoded) <= 1024) continue;
      const body = Buffer.from(encoded), hash = createHash("sha256").update(body).digest("hex");
      preview[key] = body.subarray(0, 1024).toString("utf8");
      refs[key] = { sha256: hash, byteSize: body.length, encoding: typeof value === "string" ? "utf8" : "json",
        ...(key === "result" && item.type === "imageGeneration" && resources[JSON.stringify([turn.id, item.id])]
          ? { imageResource: resources[JSON.stringify([turn.id, item.id])] } : {}) };
      blobs.push({ hash, size: body.length, body });
    }
    if (Object.keys(refs).length) preview.outputBlobRef = refs;
    return preview;
  });
  const buffer = Buffer.from(JSON.stringify({ ...turn, items }) + "\n");
  return { buffer, hash: createHash("sha256").update(buffer).digest("hex"), blobs };
}

/** Only collapsed tool details are deferred. Message content and attachment
 * identities retain their existing semantics. Unknown Item types stay lossless. */
export function presentationItem(item: import("@opencraft/appserver-protocol").AppServerThreadItem, cursor: string, deferImages = false) {
  if (item.status === "inProgress" || !["commandExecution", "fileChange", ...(deferImages ? ["imageGeneration"] : [])].includes(item.type ?? "")) {
    // Non-tool blobs must still be restored by the full reader.
    return null;
  }
  const preview = { ...item };
  let deferred = false;
  for (const key of Object.keys(object(item.outputBlobRef))) {
    // JSON blob previews are byte prefixes, not valid protocol objects.
    preview[key] = null;
    deferred = true;
  }
  delete preview.outputBlobRef;
  if (item.type === "commandExecution") {
    if (typeof preview.command === "string" && preview.command.length > 256) { preview.command = preview.command.slice(0, 256); deferred = true; }
    if (Array.isArray(preview.commandActions)) preview.commandActions = preview.commandActions.map(action => {
      const value = object(action);
      if (typeof value.command !== "string" || value.command.length <= 256) return action;
      deferred = true; return { ...value, command: value.command.slice(0, 256) };
    });
  }
  if (item.type === "fileChange" && Array.isArray(preview.changes)) preview.changes = preview.changes.map(change => {
    const value = object(change), diff = value.diff ?? value.unifiedDiff ?? value.unified_diff;
    if (typeof diff !== "string" || diff.length <= 1024) return change;
    deferred = true;
    const { diff: _diff, unifiedDiff: _unifiedDiff, unified_diff: _unified_diff, ...rest } = value;
    const started = performance.now();
    const kind = typeof value.kind === "string" ? value.kind : object(value.kind).type;
    const lines = diff.split("\n");
    if (lines.at(-1) === "") lines.pop();
    let additions = 0, deletions = 0, inHunk = false;
    if (kind === "add" || kind === "added") additions = lines.length;
    else if (kind === "delete" || kind === "deleted") deletions = lines.length;
    else for (const line of lines) {
      if (line.startsWith("diff --git ")) { inHunk = false; continue; }
      if (line.startsWith("@@ ")) { inHunk = true; continue; }
      if (!inHunk) continue;
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
    if (process.env.OPENCRAFT_TRACE_CHANGE_STATS === "1") console.debug("[change-stats]", JSON.stringify({
      stage: "presentation-prepared", at: Date.now(), durationMs: performance.now() - started,
      additions, deletions, bodyChars: diff.length }));
    return { ...rest, additions, deletions, diffStatsVersion: 1 };
  });
  return deferred ? { ...preview, historyDetail: { cursor } } : preview;
}

export class TranscriptCacheStorage {
  private db: DatabaseSync | null = null;
  private dbIdentity = "";
  readonly directory: string;
  private readonly databasePath: string;
  private readonly schema: number;
  outcome: DatabaseOutcome | null = null;
  private closed = false;
  constructor(readonly dataDirectory: string, schema: number) {
    this.directory=join(dataDirectory,"cache","transcripts");
    this.databasePath=join(dataDirectory,"cache","transcript-index.sqlite");
    this.schema=schema;
  }
  private database(): DatabaseSync {
    if (this.closed) throw new Error("Transcript cache closed");
    const identity = existsSync(this.databasePath) ? stamp(this.databasePath).identity : "";
    if (this.db && identity === this.dbIdentity) return this.db;
    this.db?.close(); this.db = null;
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    chmodSync(join(this.dataDirectory, "cache"), 0o700); chmodSync(this.directory, 0o700);
    const openIndex = () => openManagedDatabase({ schemaId: "transcript-read-cache", path: this.databasePath, migrations: TRANSCRIPT_CACHE_MIGRATIONS,
      legacyPolicy: "reject-unknown", validateSchema: createSchemaValidator(SQL) });
    let opened;
    try { opened = openIndex(); }
    catch (error) {
      const cause = object(object(error).cause), code = typeof cause.errcode === "number" ? cause.errcode & 0xff : null;
      // SQLITE_CORRUPT / SQLITE_NOTADB: only this disposable index can be
      // discarded. Busy, permission and migration errors retain their cause.
      if (code !== 11 && code !== 26) throw error;
      for (const suffix of ["", "-wal", "-shm"]) rmSync(this.databasePath + suffix, { force: true });
      opened = openIndex();
    }
    this.db = opened.database; this.outcome = opened.outcome;
    chmodSync(this.databasePath, 0o600);
    this.dbIdentity = stamp(this.databasePath).identity;
    return this.db;
  }
  private fileKey(threadId: string): string {
    return /^[a-zA-Z0-9_-]{1,128}$/.test(threadId) ? threadId : createHash("sha256").update(threadId).digest("hex");
  }
  private paths(threadId: string) {
    const key = this.fileKey(threadId);
    return { turns: join(this.directory, `${key}.turns.jsonl`), blobs: join(this.directory, `${key}.blobs`) };
  }
  private itemDirectory(threadId: string) { return join(this.directory, `${this.fileKey(threadId)}.items`); }
  private itemIndex(threadId: string, row: Row, fd: number) {
    const directory = this.itemDirectory(threadId), path = join(directory, `${row.turn_seq}-${row.content_sha256}.json`);
    if (existsSync(path)) {
      const value = JSON.parse(readFileSync(path, "utf8"));
      if (value.sha256 !== row.content_sha256 || value.bytes !== row.byte_length || !Array.isArray(value.items)) throw Error("Corrupt Item index");
      return value as { metadata: Row; items: ItemOffset[]; sha256: string; bytes: number };
    }
    const value = indexProjection(fd, Number(row.byte_offset), Number(row.byte_length), String(row.content_sha256));
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
    return value;
  }
  /** Import native canonical Items in the Worker, one bounded byte range at a
   * time. The old JSONL/index format remains readable by the previous adapter. */
  hydrateNative(threadId: string, turn: AppServerTurn, home: string, cancellation?: { path: string; deadline: number }): boolean {
    return this.storeNativeProjection(threadId, turn, encode => materializeNativeTurn(home, this.directory, threadId, turn,
      encode, String(this.meta(threadId)?.source_path), this.paths(threadId).blobs, cancellation, Number(this.meta(threadId)?.source_cursor ?? 0)));
  }
  hydrateNativeRPC(threadId: string, turn: AppServerTurn, home: string, socket: string, params: Record<string, unknown>, cancellation?: { path: string; deadline: number }): boolean {
    return this.storeNativeProjection(threadId, turn, encode => materializeNativeRpcTurn(home, this.directory, threadId, turn, socket, params, encode, cancellation));
  }
  assertNativeProgress(threadId: string, home: string, source: string, minimumBytes: number, required: boolean): void {
    const path = join(home, "thread_history_1.sqlite");
    if (!existsSync(path)) return;
    const rel = relative(realpathSync(home), realpathSync(path));
    if (!isContainedRelativePath(rel)) throw Error("Native history escaped its HOME");
    // Foreign Native database: read-only and never migrated by this owner.
    const native = new DatabaseSync(path, { readOnly: true });
    try {
      if (!native.prepare("SELECT 1 FROM sqlite_schema WHERE name='thread_history_projection_state'").get()) return;
      const physical = /([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.jsonl$/i.exec(source)?.[1] ?? threadId;
      const row = native.prepare("SELECT next_rollout_byte_offset AS progress FROM thread_history_projection_state WHERE thread_id=?").get(physical);
      if ((!row && required) || row && Number(row.progress) < minimumBytes) throw Object.assign(Error("Native history projection is catching up"),
        { code: -32073, data: { code: "HISTORY_READ_UNAVAILABLE", retryable: true } });
    } finally { native.close(); }
  }
  private storeNativeProjection(threadId: string, turn: AppServerTurn, make: (encode: (item: import("@opencraft/appserver-protocol").AppServerThreadItem) => { item: import("@opencraft/appserver-protocol").AppServerThreadItem; blobs: { hash: string; size: number }[] }) => NativeProjection | null): boolean {
    const paths = this.paths(threadId), row = this.turn(threadId, turn.id), epoch = this.meta(threadId)?.epoch;
    if (!row) throw Error("Transcript Turn disappeared during hydration");
    const projection = make(item => {
      const encoded = encodeTurn({ id: turn.id, items: [item] });
      for (const blob of encoded.blobs) {
        mkdirSync(paths.blobs, { recursive: true, mode: 0o700 });
        const path = join(paths.blobs, `${blob.hash}.blob`);
        if (!existsSync(path)) writeFileSync(path, blob.body, { mode: 0o600 });
      }
      return { item: JSON.parse(encoded.buffer.toString("utf8")).items[0], blobs: encoded.blobs.map(({ hash, size }) => ({ hash, size })) };
    });
    if (!projection) return false;
    if (projection.items.some(item => item.bytes > 8 * 1024 * 1024)) {
      const input = openSync(projection.path, "r");
      try {
        const scanned = indexProjection(input, 0, projection.bytes, projection.sha256);
        projection.items = scanned.items.map((item, index) => ({ ...projection.items[index], ...item }));
      } finally { closeSync(input); }
    }
    try {
      transaction(this.database(), () => {
        if (this.meta(threadId)?.epoch !== epoch || !this.turn(threadId, turn.id) || this.turn(threadId, turn.id)?.turn_seq !== row.turn_seq)
          throw Error("Transcript source changed during hydration");
        const offset = existsSync(paths.turns) ? statSync(paths.turns).size : 0;
        const fd = openSync(projection.path, "r");
        try {
          for (let at = 0; at < projection.bytes; at += ITEM_CHUNK_BYTES) {
            const b = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, projection.bytes - at));
            if (readSync(fd, b, 0, b.length, at) !== b.length) throw Error("Truncated native projection");
            appendFileSync(paths.turns, b, { mode: 0o600 });
          }
        } finally { closeSync(fd); }
        const directory = this.itemDirectory(threadId); mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(join(directory, `${row.turn_seq}-${projection.sha256}.json`), JSON.stringify(projection), { mode: 0o600 });
        this.database().prepare("UPDATE opencraft_turn_offset_index SET byte_offset=?,byte_length=?,content_sha256=? WHERE thread_id=? AND turn_seq=?")
          .run(offset, projection.bytes, projection.sha256, threadId, row.turn_seq);
        this.database().prepare("DELETE FROM opencraft_cache_blobs WHERE thread_id=? AND turn_seq=?").run(threadId, row.turn_seq);
        for (const blob of projection.blobs) this.database().prepare("INSERT OR IGNORE INTO opencraft_cache_blobs VALUES(?,?,?,?)").run(threadId, row.turn_seq, blob.hash, blob.size);
      });
    } finally { rmSync(projection.path, { force: true }); }
    return true;
  }
  private detailRecord(threadId: string, row: Row, item: import("@opencraft/appserver-protocol").AppServerThreadItem) {
    const directory = this.itemDirectory(threadId); mkdirSync(directory, { recursive: true, mode: 0o700 });
    const name = `${row.turn_seq}-${row.content_sha256}-${createHash("sha256").update(item.id).digest("hex")}.detail`;
    const path = join(directory, name), index = path + ".json";
    if (existsSync(path) && existsSync(index)) return { path, item: JSON.parse(readFileSync(index, "utf8")) as ItemOffset };
    const fd = openSync(path, "w", 0o600), refs = object(item.outputBlobRef);
    let bytes = 0;
    const put = (value: string | Buffer) => { const b = typeof value === "string" ? Buffer.from(value) : value; appendFileSync(fd, b); bytes += b.length; };
    try {
      put("{"); let first = true;
      for (const [key, value] of Object.entries(item)) {
        if (key === "outputBlobRef" || key === "historyDetail") continue;
        if (!first) put(","); first = false; put(JSON.stringify(key) + ":");
        const ref = object(refs[key]);
        if (!ref.sha256) { put(JSON.stringify(value)); continue; }
        if (!OUTPUT_FIELDS.includes(key as typeof OUTPUT_FIELDS[number]) || !/^[a-f0-9]{64}$/.test(ref.sha256)) throw Error("Invalid transcript blob field");
        const input = openSync(join(this.paths(threadId).blobs, `${ref.sha256}.blob`), "r"), size = fstatSync(input).size;
        const hash = createHash("sha256"), decoder = new StringDecoder("utf8");
        try {
          if (ref.encoding !== "json") put('"');
          for (let offset = 0; offset < size; offset += ITEM_CHUNK_BYTES) {
            const b = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, size - offset));
            if (readSync(input, b, 0, b.length, offset) !== b.length) throw Error("Truncated transcript blob");
            hash.update(b);
            put(ref.encoding === "json" ? b : JSON.stringify(decoder.write(b)).slice(1, -1));
          }
          if (ref.encoding !== "json") { put(JSON.stringify(decoder.end()).slice(1, -1)); put('"'); }
          if (hash.digest("hex") !== ref.sha256) throw Error("Corrupt transcript blob");
        } finally { closeSync(input); }
      }
      put("}");
    } finally { closeSync(fd); }
    const input = openSync(path, "r"), hash = createHash("sha256"), chunks: string[] = [];
    try {
      for (let offset = 0; offset < bytes; offset += ITEM_CHUNK_BYTES) {
        const b = Buffer.alloc(Math.min(ITEM_CHUNK_BYTES, bytes - offset));
        if (readSync(input, b, 0, b.length, offset) !== b.length) throw Error("Truncated Item detail");
        hash.update(b); chunks.push(createHash("sha256").update(b).digest("hex"));
      }
    } finally { closeSync(input); }
    const descriptor: ItemOffset = { id: item.id, type: item.type, offset: 0, bytes, sha256: hash.digest("hex"), chunks };
    writeFileSync(index, JSON.stringify(descriptor), { mode: 0o600 });
    return { path, item: descriptor };
  }
  drop(threadId: string): void {
    const db = this.database(), paths = this.paths(threadId);
    transaction(db, () => {
      for (const table of ["opencraft_cache_meta", "opencraft_turn_offset_index", "opencraft_cache_blobs"])
        db.prepare(`DELETE FROM ${table} WHERE thread_id=?`).run(threadId);
    });
    rmSync(paths.turns, { force: true }); rmSync(paths.blobs, { recursive: true, force: true });
    rmSync(this.itemDirectory(threadId), { recursive: true, force: true });
    mkdirSync(this.directory,{recursive:true,mode:0o700});
  }
  readItemsPage(threadId: string, turnId: string, cursor: string | null, limit: number, direction: "asc" | "desc", pageBytes: number) {
    const meta = this.meta(threadId), row = this.database().prepare("SELECT * FROM opencraft_turn_offset_index WHERE thread_id=? AND turn_id=?").get(threadId, turnId) as Row | undefined;
    if (!meta || !row) throw Error("Transcript Turn is unavailable");
    let offset = 0;
    if (cursor !== null) {
      const match = /^transcript-items:([^:]+):(-?\d+):(asc|desc):([A-Za-z0-9_-]+)$/.exec(cursor);
      if (!match || match[1] !== meta.epoch || Number(match[2]) !== row.turn_seq || match[3] !== direction) throw new InvalidTranscriptCursor();
    }
    const fd = openSync(this.paths(threadId).turns, "r");
    let ordered: ItemOffset[];
    try { ordered = this.itemIndex(threadId, row, fd).items; } finally { closeSync(fd); }
    if (direction === "desc") ordered = ordered.toReversed();
    if (cursor !== null) {
      const anchor = Buffer.from(cursor.split(":")[4]!, "base64url").toString("utf8");
      const at = ordered.findIndex(item => item.id === anchor);
      if (at < 0) throw new InvalidTranscriptCursor();
      offset = at + 1;
    }
    if (offset > ordered.length) throw new InvalidTranscriptCursor();
    const data = []; let bytes = 1024;
    for (const descriptor of ordered.slice(offset, offset + Math.min(100, Math.max(1, limit)))) {
      const page = this.readPage(threadId, null, 1, "full", "desc", descriptor.id, false, turnId, pageBytes);
      const item = page.data[0]?.items?.[0];
      if (!item) throw Error("Transcript Item disappeared");
      const entry = { turnId, item, ...(descriptor.startedAtMs === undefined ? {} : { startedAtMs: descriptor.startedAtMs }),
        ...(descriptor.completedAtMs === undefined ? {} : { completedAtMs: descriptor.completedAtMs }) }, size = Buffer.byteLength(JSON.stringify(entry)) + 1;
      if (bytes + size > pageBytes) break;
      data.push(entry); bytes += size;
    }
    if (!data.length && offset < ordered.length) throw Error("Transcript Item metadata exceeds byte budget");
    return { data, nextCursor: offset + data.length < ordered.length ? `transcript-items:${meta.epoch}:${row.turn_seq}:${direction}:${Buffer.from(ordered[offset + data.length - 1]!.id).toString("base64url")}` : null };
  }
  readPage(threadId: string, cursor: string | null, limit: number, itemsView: TranscriptItemsView, sortDirection: "asc" | "desc", detailItemId?: string, imageResources = false, turnId?: string, pageBytes?: number, hydrationTurns?: number, detailItemRange?: { offset: number; maxBytes: number }, hydrationOnly = false): ThreadTurnsListResponse {
    const db = this.database(), meta = db.prepare("SELECT * FROM opencraft_cache_meta WHERE thread_id=?").get(threadId)! as Row;
    let before = Number.MAX_SAFE_INTEGER;
    let after = -Number.MAX_SAFE_INTEGER;
    if (cursor !== null) {
      const parsed = /^(transcript|transcript-asc):([^:]+):(-?\d+)$/.exec(cursor);
      if (!parsed || parsed[2] !== meta.epoch || !Number.isSafeInteger(Number(parsed[3]))) throw new InvalidTranscriptCursor();
      if ((sortDirection === "asc") !== (parsed[1] === "transcript-asc")) throw new InvalidTranscriptCursor();
      if (sortDirection === "asc") after = Number(parsed[3]);
      else before = Number(parsed[3]);
    }
    const rows = (turnId !== undefined
      ? db.prepare("SELECT * FROM opencraft_turn_offset_index WHERE thread_id=? AND turn_id=?").all(threadId, turnId)
      : sortDirection === "asc"
      ? db.prepare("SELECT * FROM opencraft_turn_offset_index WHERE thread_id=? AND turn_seq>? ORDER BY turn_seq ASC LIMIT ?").all(threadId, after, limit + 1)
      : db.prepare("SELECT * FROM opencraft_turn_offset_index WHERE thread_id=? AND turn_seq<? ORDER BY turn_seq DESC LIMIT ?").all(threadId, before, limit + 1)) as Row[];
    const fd = itemsView !== "notLoaded" ? openSync(this.paths(threadId).turns, "r") : null;
    try {
      const fileSize = fd === null ? 0 : fstatSync(fd).size;
      const data = [];
      let bytes = 1024;
      let missing = 0;
      for (const row of rows.slice(0, limit)) {
        const read = () => {
        if (fd === null) return { id: row.turn_id, status: row.status, items: [], itemsView: "notLoaded" as const };
        if (!Number.isSafeInteger(row.byte_offset) || !Number.isSafeInteger(row.byte_length)
          || row.byte_offset < 0 || row.byte_length < 1 || row.byte_length > fileSize - row.byte_offset)
          throw new Error("Invalid transcript cache offset");
        const indexed = pageBytes === undefined ? null : this.itemIndex(threadId, row, fd);
        const rawResources = new Map<string, { path?: string; item: ItemOffset }>();
        const lazyItems = new Map<string, ItemOffset>();
        let turn: AppServerTurn;
        if (indexed) {
          if (indexed.metadata.id !== row.turn_id) throw Error("Transcript Turn identity is corrupt");
          const selected = indexed.items.filter(item => detailItemId === undefined || item.id === detailItemId);
          const items = selected.map(item => {
            const absolute = { ...item, offset: Number(row.byte_offset) + item.offset };
            if (item.bytes > pageBytes!) {
              rawResources.set(item.id, { item: absolute });
              return { ...item.preview, id: item.id, type: item.type,
                ...(item.startedAtMs === undefined ? {} : { startedAtMs: item.startedAtMs }),
                ...(item.completedAtMs === undefined ? {} : { completedAtMs: item.completedAtMs }), ...(item.type === "agentMessage" ? { text: "…" } : {}),
                ...(item.type === "userMessage" ? { content: [{ type: "text", text: "…" }] } : {}), historyDetail: {
                cursor: `transcript:${meta.epoch}:${row.turn_seq + 1}`, byteLength: item.bytes, sha256: item.sha256 } };
            }
            lazyItems.set(item.id, absolute);
            return { id: item.id, type: item.type };
          });
          turn = { ...indexed.metadata, id: String(row.turn_id), items, itemsView: indexed.metadata.itemsView === "notLoaded" ? "notLoaded" : "full" };
        } else {
          const buffer = Buffer.alloc(row.byte_length);
          const size = readSync(fd, buffer, 0, buffer.length, row.byte_offset);
          if (size !== buffer.length) throw new Error("Truncated transcript cache");
          if (createHash("sha256").update(buffer).digest("hex") !== row.content_sha256) throw new Error("Corrupt transcript cache");
          turn = JSON.parse(buffer.toString("utf8")) as AppServerTurn;
        }
        if (turn.id !== row.turn_id || !Array.isArray(turn.items)) throw new Error("Corrupt transcript projection");
        if (hydrationOnly) return { ...turn, items: [] };
        if (itemsView === "text") turn = { ...turn, items: (turn.items ?? []).filter(item => item.type === "userMessage" || item.type === "agentMessage") };
        // The wire's existing full-items contract is lossless. Cold bodies are
        // stored separately, then restored only for the requested ten Turns.
        const selectedItems = (turn.items ?? []).filter(item => detailItemId === undefined || item.id === detailItemId);
        const detailCursorForTurn = `transcript:${meta.epoch}:${row.turn_seq + 1}`;
        const stub = (item: import("@opencraft/appserver-protocol").AppServerThreadItem) => ({ id: item.id, type: item.type,
          ...(item.type === "agentMessage" ? { text: "…" } : {}),
          ...(item.type === "userMessage" ? { content: [{ type: "text", text: "…" }], ...(item.clientId === undefined ? {} : { clientId: item.clientId }) } : {}),
          historyDetail: item.historyDetail ?? { cursor: detailCursorForTurn } });
        let reserved = selectedItems.reduce((total, item) => total + Buffer.byteLength(JSON.stringify(stub(item))) + 257, 0);
        let itemBudget = pageBytes === undefined ? Number.POSITIVE_INFINITY : pageBytes - bytes - Buffer.byteLength(JSON.stringify({ ...turn, items: [] })) - 1024;
        return { ...turn, items: selectedItems.map(item => {
          reserved -= Buffer.byteLength(JSON.stringify(stub(item))) + 257;
          const lazy = lazyItems.get(item.id);
          if (lazy) item = JSON.parse(readItemBytes(fd, lazy).toString("utf8"));
          const detailCursor = `transcript:${meta.epoch}:${row.turn_seq + 1}`;
          const project = () => {
          let resource = rawResources.get(item.id);
          if (detailItemRange) {
            if (!detailItemId || detailItemRange.maxBytes < 1 || detailItemRange.maxBytes > ITEM_CHUNK_BYTES || !Number.isSafeInteger(detailItemRange.offset) || detailItemRange.offset < 0) throw Error("Invalid Item byte range");
            resource ??= this.detailRecord(threadId, row, item);
            if (detailItemRange.offset > resource.item.bytes) throw Error("Item byte range exceeds body");
            const input = resource.path ? openSync(resource.path, "r") : fd;
            try {
              const length = Math.min(detailItemRange.maxBytes, resource.item.bytes - detailItemRange.offset);
              const data = readItemBytes(input, resource.item, detailItemRange.offset, length);
              return { id: item.id, type: item.type, historyContentChunk: { offset: detailItemRange.offset, totalBytes: resource.item.bytes,
                sha256: resource.item.sha256, data: data.toString("base64"), nextOffset: detailItemRange.offset + length < resource.item.bytes ? detailItemRange.offset + length : null } };
            } finally { if (resource.path) closeSync(input); }
          }
          if (resource) return item;
          if (itemsView === "presentation" && imageResources && item.type === "imageGeneration") {
            const resource = object(object(object(item.outputBlobRef).result).imageResource);
            if (resource.version === 1 && typeof resource.path === "string" && resource.path.startsWith("/")
              && resource.path.length <= 8192 && !/[\0\r\n]/u.test(resource.path)
              && Number.isSafeInteger(resource.byteSize) && resource.byteSize > 0 && resource.byteSize <= 32 * 1024 * 1024
              && /^[a-f0-9]{64}$/.test(resource.sha256) && resource.mimeType === "image/png"
              && Number.isSafeInteger(resource.width) && resource.width > 0 && resource.width <= 32768
              && Number.isSafeInteger(resource.height) && resource.height > 0 && resource.height <= 32768 && resource.width * resource.height <= 64 * 1024 * 1024) {
              const { outputBlobRef: _refs, ...preview } = item;
              return { ...preview, result: null, src: resource.path,
                imageDimensions: { width: resource.width, height: resource.height },
                historyDetail: { cursor: `transcript:${meta.epoch}:${row.turn_seq + 1}` } };
            }
          }
          if (itemsView === "presentation") {
            const preview = presentationItem(item, `transcript:${meta.epoch}:${row.turn_seq + 1}`, pageBytes !== undefined);
            if (preview) return preview;
          }
          const refs = object(item.outputBlobRef);
          if (pageBytes !== undefined && Object.values(refs).reduce((sum, ref) => sum + Number(object(ref).byteSize ?? 0), 0) + Buffer.byteLength(JSON.stringify(item)) > pageBytes - 1024) {
            const record = this.detailRecord(threadId, row, item);
            const preview = { ...item };
            for (const key of Object.keys(refs)) preview[key] = null;
            delete preview.outputBlobRef;
            return { ...preview, historyDetail: { cursor: detailCursor, byteLength: record.item.bytes, sha256: record.item.sha256 } };
          }
          const restored = { ...item };
          for (const [key, ref] of Object.entries(object(item.outputBlobRef))) {
            if (!(OUTPUT_FIELDS as readonly string[]).includes(key)) throw new Error("Invalid transcript blob field");
            const hash = object(ref).sha256;
            if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid transcript blob");
            const body = readFileSync(join(this.paths(threadId).blobs, `${hash}.blob`));
            if (createHash("sha256").update(body).digest("hex") !== hash) throw new Error("Corrupt transcript blob");
            restored[key] = object(ref).encoding === "json" ? JSON.parse(body.toString("utf8")) : body.toString("utf8");
          }
          delete restored.outputBlobRef;
          if (itemsView === "presentation" && restored.type === "mcpToolCall" && restored.status !== "inProgress"
            && !restored.mcpAppUi && !restored.appContext && !restored.mcpAppResourceUri) {
            const result = object(restored.result);
            if (Array.isArray(result.content) && Buffer.byteLength(JSON.stringify([result.content, result.structuredContent])) > 1024) {
              // Keep the tool envelope and all surface metadata (Apps/browser/
              // computer identity); only the collapsed result body is deferred.
              const { structuredContent: _structured, ...envelope } = result;
              restored.result = { ...envelope, content: [] };
              restored.historyDetail = { cursor: `transcript:${meta.epoch}:${row.turn_seq + 1}` };
            }
          }
          return restored;
          };
          let projected = project();
          let size = Buffer.byteLength(JSON.stringify(projected)) + 1;
          if (!detailItemRange && size > itemBudget - reserved) {
            // A page budget is not an oversized Item. Its own disclosure has
            // an independent budget; do not duplicate small bodies on disk.
            if (detailItemId) {
              const record = rawResources.get(item.id) ?? this.detailRecord(threadId, row, item);
              projected = { ...stub(item), historyDetail: { cursor: detailCursor, byteLength: record.item.bytes, sha256: record.item.sha256 } };
            } else projected = stub({ ...item, historyDetail: projected.historyDetail });
            size = Buffer.byteLength(JSON.stringify(projected)) + 1;
          }
          itemBudget -= size;
          return projected;
        }) };
        };
        const turn = read();
        if (itemsView !== "notLoaded" && turn.itemsView === "notLoaded" && hydrationTurns !== undefined) {
          // A warm prefix is already a useful page. Do not hydrate older Turns
          // on every repeated open just because the caller permits more rows.
          if (data.length && missing === 0) break;
          if (++missing > hydrationTurns) {
            if (data.length) break;
            throw new Error("Transcript hydration changed during read");
          }
        }
        if (pageBytes !== undefined) {
          const size = Buffer.byteLength(JSON.stringify(turn)) + 1;
          if (bytes + size > pageBytes) {
            if (data.length) break;
            throw Object.assign(new Error("History response is too large; use a smaller history page"), { code: -32072 });
          }
          bytes += size;
        }
        data.push(turn);
      }
      return { data, nextCursor: rows.length > data.length ? `${sortDirection === "asc" ? "transcript-asc" : "transcript"}:${meta.epoch}:${rows[data.length - 1]!.turn_seq}` : null,
        itemsPaginationByTurnId: {}, totalTurnCount: Number(meta.total_turns) };
    } finally { if (fd !== null) closeSync(fd); }
  }
  private storeTurn(threadId: string, turn: AppServerTurn, seq: number, encoded = encodeTurn(turn)): void {
    const db = this.database(), paths = this.paths(threadId);
    const old = db.prepare("SELECT blob_sha256 FROM opencraft_cache_blobs WHERE thread_id=? AND turn_seq=?").all(threadId, seq) as Row[];
    const { buffer, hash, blobs } = encoded;
    for (const blob of blobs) {
      mkdirSync(paths.blobs, { recursive: true, mode: 0o700 });
      if (!existsSync(join(paths.blobs, `${blob.hash}.blob`))) writeFileSync(join(paths.blobs, `${blob.hash}.blob`), blob.body, { mode: 0o600 });
    }
    const existing = db.prepare("SELECT content_sha256 FROM opencraft_turn_offset_index WHERE thread_id=? AND turn_seq=?").get(threadId, seq) as Row | undefined;
    if (existing?.content_sha256 === hash) return;
    const offset = existsSync(paths.turns) ? statSync(paths.turns).size : 0;
    appendFileSync(paths.turns, buffer, { mode: 0o600 });
    {
      db.prepare("INSERT INTO opencraft_turn_offset_index VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(thread_id,turn_seq) DO UPDATE SET turn_id=excluded.turn_id,byte_offset=excluded.byte_offset,byte_length=excluded.byte_length,content_sha256=excluded.content_sha256,status=excluded.status,updated_at_ms=excluded.updated_at_ms")
        .run(threadId, seq, turn.id, offset, buffer.length, hash, typeof turn.status === "string" ? turn.status : "unknown", Date.now());
      db.prepare("DELETE FROM opencraft_cache_blobs WHERE thread_id=? AND turn_seq=?").run(threadId, seq);
      for (const blob of blobs) db.prepare("INSERT OR IGNORE INTO opencraft_cache_blobs VALUES(?,?,?,?)").run(threadId, seq, blob.hash, blob.size);
    }
    for (const blob of old) if (!db.prepare("SELECT 1 FROM opencraft_cache_blobs WHERE thread_id=? AND blob_sha256=? LIMIT 1").get(threadId, blob.blob_sha256))
      rmSync(join(paths.blobs, `${blob.blob_sha256}.blob`), { force: true });
  }

  meta(threadId: string) { return this.database().prepare("SELECT * FROM opencraft_cache_meta WHERE thread_id=?").get(threadId) as Row | undefined; }
  turn(threadId: string, turnId: string) { return this.database().prepare("SELECT turn_seq FROM opencraft_turn_offset_index WHERE thread_id=? AND turn_id=?").get(threadId,turnId) as Row | undefined; }
  maximum(threadId: string) { return this.database().prepare("SELECT max(turn_seq) AS seq FROM opencraft_turn_offset_index WHERE thread_id=?").get(threadId) as Row; }
  exists(threadId: string) { return existsSync(this.paths(threadId).turns); }
  batch(threadId: string, turns: Array<{turn: AppServerTurn; seq: number}>, resources: ImageResources = {}) { transaction(this.database(),()=>{ for(const value of turns)this.storeTurn(threadId,value.turn,value.seq,encodeTurn(value.turn,resources)); }); }
  hydrate(threadId: string, turns: AppServerTurn[], resources: ImageResources = {}) { transaction(this.database(),()=>{for(const turn of turns){const row=this.turn(threadId,turn.id);if(!row)throw new Error("Transcript Turn disappeared during hydration");this.storeTurn(threadId,turn,Number(row.turn_seq),encodeTurn(turn,resources));}}); }
  append(threadId: string, turns: AppServerTurn[], next: number, resources: ImageResources = {}) { transaction(this.database(),()=>{for(const turn of turns){const row=this.turn(threadId,turn.id);this.storeTurn(threadId,turn,row?Number(row.turn_seq):next++,encodeTurn(turn,resources));}}); }
  finish(threadId: string, watermark: string, cursor: number, identity: string, path: string, epoch: string, schema = this.schema) {
    const db=this.database();
    if(!existsSync(this.paths(threadId).turns))writeFileSync(this.paths(threadId).turns,"",{mode:0o600});
    const total=db.prepare("SELECT count(*) AS n FROM opencraft_turn_offset_index WHERE thread_id=?").get(threadId) as Row;
    db.prepare("INSERT OR REPLACE INTO opencraft_cache_meta VALUES(?,?,?,?,?,?,?,?,?)").run(threadId,schema,watermark,cursor,identity,path,epoch,total.n,Date.now());
  }
  snapshot(threadId: string, turns: AppServerTurn[], source: {position:number;identity:string;path:string}, watermark: string, meta: Row|undefined, rebuild: boolean, resources: ImageResources = {}): {kind:"rebuild"|"increment";nativeBytes:number} {
    const db = this.database();
    turns.reverse();
    if (new Set(turns.map(turn => turn.id)).size !== turns.length) throw new Error("Native transcript repeated Turn");
    const encoded = turns.map(turn => encodeTurn(turn, resources));
    const prior = db.prepare("SELECT turn_seq,turn_id,content_sha256,status FROM opencraft_turn_offset_index WHERE thread_id=? ORDER BY turn_seq").all(threadId) as Row[];
    if (!rebuild) {
      if (prior.length !== Number(meta!.total_turns) || turns.length < prior.length) rebuild = true;
      else for (let index = 0; index < prior.length; index++) {
        const previous = prior[index]!, next = turns[index]!;
        if (next.id !== previous.turn_id || (encoded[index]!.hash !== previous.content_sha256
          && !(index === prior.length - 1 && previous.status === "inProgress"))) { rebuild = true; break; }
      }
    }
    if (rebuild) {
      this.drop(threadId); meta = undefined;
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    }
    let nextSequence = rebuild || !prior.length ? 0 : Number(prior.at(-1)!.turn_seq) + 1;
    transaction(db, () => {
      for (let index = 0; index < turns.length; index++) {
        const previous = !rebuild ? prior[index] : undefined;
        if (previous?.content_sha256 === encoded[index]!.hash) continue;
        this.storeTurn(threadId, turns[index]!, previous ? Number(previous.turn_seq) : nextSequence++, encoded[index]);
      }
      db.prepare("INSERT OR REPLACE INTO opencraft_cache_meta VALUES(?,?,?,?,?,?,?,?,?)").run(threadId, this.schema,
        watermark, source.position, source.identity, source.path, meta?.epoch ?? randomUUID(), turns.length, Date.now());
    });
    if (!existsSync(this.paths(threadId).turns)) writeFileSync(this.paths(threadId).turns, "", { mode: 0o600 });
    return { kind: rebuild ? "rebuild" : "increment", nativeBytes: 0 };
  }

  close() { this.closed=true;this.db?.close();this.db=null; }
}
class InvalidTranscriptCursor extends Error { readonly code="TRANSCRIPT_CURSOR_EXPIRED"; constructor(){super("Transcript page expired; reload history");} }
