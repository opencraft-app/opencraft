import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile, readdir, appendFile, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { HISTORY_PAGE_BYTE_BUDGET, HISTORY_ITEM_CHUNK_BYTES } from "@opencraft/appserver-protocol";
import { CodexTranscriptHistory } from "../../apps/opencraft-daemon/src/codex-transcript-history.js";
import { NATIVE_HISTORY_EXPORTER } from "../../packages/native-history-node/src/native-history-exporter.js";
import { TranscriptCacheWorker } from "../../packages/native-history-node/src/transcript-cache-worker.js";
import { materializeNativeTurn } from "../../packages/native-history-node/src/native-history-materializer.js";

async function fixture(
  t: test.TestContext,
  count: number,
  large: boolean,
  options: { status?: string; item?: (n: number) => Record<string, unknown> } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "history-byte-budget-")),
    home = join(root, "native");
  await mkdir(home);
  const path = join(home, "rollout.jsonl");
  await writeFile(path, "{}\n");
  const db = new DatabaseSync(join(home, "thread_history_1.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT);
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,rollout_ordinal INTEGER,item_json TEXT);
    CREATE TABLE thread_history_projection_state(thread_id TEXT PRIMARY KEY,next_rollout_byte_offset INTEGER,next_rollout_ordinal INTEGER);
    INSERT INTO thread_history_projection_state VALUES('thread',3,1);
    INSERT INTO thread_turns VALUES('thread','turn'); BEGIN`);
  const put = db.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?)");
  const payload = large ? '图😀\\\"'.repeat(1024 * 1024) : "a".repeat(Math.floor(2.7 * 1024 * 1024));
  let total = 0;
  for (let n = 0; n < count; n++) {
    const item =
      options.item?.(n) ??
      (n < (large ? 1 : 47)
        ? { id: `image-${n}`, type: "imageGeneration", status: "completed", result: payload }
        : { id: `answer-${n}`, type: "agentMessage", text: `Answer ${n}` });
    const json = JSON.stringify(item);
    total += Buffer.byteLength(json);
    put.run("thread", "turn", item.id, item.type, n, json);
  }
  db.exec("COMMIT");
  db.close();
  let calls = 0, headers = 0;
  let status = options.status ?? "completed";
  const create = () =>
    new CodexTranscriptHistory(
      root,
      () => home,
      async (method, params) => {
        calls++;
        if (method === "thread/read") {
          assert.notEqual(params.includeTurns, true);
          return { thread: { id: "thread", path, historyMode: "paginated" } };
        }
        assert.equal(method, "thread/turns/list", "large bodies are read locally, never sent as a native RPC frame");
        assert.equal(params.itemsView, "notLoaded");
        headers++;
        return {
          data: [{ id: "turn", status, items: [], itemsView: "notLoaded" }],
          nextCursor: null,
        };
      },
    );
  let history = create();
  t.after(async () => {
    await history.close();
    await rm(root, { recursive: true, force: true });
  });
  const read = async (params: Record<string, unknown> = {}) => {
    const result = (await history.request("thread/turns/list", {
      threadId: "thread",
      limit: 1,
      itemsView: "presentation",
      ...params,
    })) as any;
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < HISTORY_PAGE_BYTE_BUDGET);
    return result;
  };
  return {
    root,
    home,
    payload,
    total,
    setTurnStatus(next: string) { status = next; },
    get headers() { return headers; },
    async advanceProjection() {
      const db = new DatabaseSync(join(home, "thread_history_1.sqlite"));
      db.prepare("UPDATE thread_history_projection_state SET next_rollout_byte_offset=? WHERE thread_id='thread'").run(
        (await stat(path)).size,
      );
      db.close();
    },
    read,
    get history() {
      return history;
    },
    get calls() {
      return calls;
    },
    async restart() {
      await history.close();
      history = create();
    },
  };
}

test("125MiB completed Turn with 252 Items opens, pages Items by bytes and restores each 2.7MiB image", async (t) => {
  const f = await fixture(t, 252, false);
  assert.ok(f.total >= 125 * 1024 * 1024);
  const page = await f.read();
  assert.equal(page.data[0].items.length, 252);
  assert.ok(page.data[0].items[0].historyDetail);
  const detail = await f.read({
    cursor: page.data[0].items[0].historyDetail.cursor,
    detailItemId: "image-0",
    itemsView: "full",
  });
  assert.equal(detail.data[0].items[0].result, f.payload);
  assert.equal(detail.data[0].items.length, 1);
  const warmBytes = (await stat(join(f.history.cache.directory, "thread.turns.jsonl"))).size;
  let cursor = null,
    found = 0,
    pages = 0;
  do {
    const items = (await f.history.request("thread/items/list", {
      threadId: "thread",
      turnId: "turn",
      limit: 100,
      cursor,
      sortDirection: "asc",
    })) as any;
    assert.ok(Buffer.byteLength(JSON.stringify(items)) < HISTORY_PAGE_BYTE_BUDGET);
    found += items.data.length;
    pages++;
    cursor = items.nextCursor;
  } while (cursor !== null);
  assert.equal(found, 252);
  assert.ok(pages > 20, "byte budget splits pages before the requested count");
  assert.equal(
    (await stat(join(f.history.cache.directory, "thread.turns.jsonl"))).size,
    warmBytes,
    "warm Item pages never reimport the Turn",
  );
  await assert.rejects(f.history.request("thread/read", { threadId: "thread", includeTurns: true }), { code: -32072 });
  for (const name of await readdir(f.history.cache.directory))
    if (name.endsWith(".items"))
      assert.equal(
        (await readdir(join(f.history.cache.directory, name))).filter((name) => name.endsWith(".detail")).length,
        0,
        "page-level deferral does not copy individually readable bodies",
      );
  await f.restart();
  assert.equal((await f.read()).data[0].items.length, 252);
  for (const name of await readdir(f.history.cache.directory))
    if (name.endsWith(".items")) await rm(join(f.history.cache.directory, name), { recursive: true });
  assert.equal(
    (await f.read()).data[0].items.length,
    252,
    "old schema-2 projection rebuilds its disposable Item offsets",
  );
  await rm(f.history.cache.directory, { recursive: true });
  assert.equal((await f.read()).data[0].items.length, 252, "missing cache rebuilds through bounded local hydration");
});

test("an active 125MiB Turn uses persisted bounded Items without a Native body frame", async (t) => {
  const f = await fixture(t, 252, false, { status: "inProgress" });
  const page = await f.read();
  assert.equal(page.data[0].status, "inProgress");
  assert.equal(page.data[0].items.length, 252);
  const detail = await f.read({ detailTurnId: "turn", detailItemId: "image-46", itemsView: "full" });
  assert.equal(detail.data[0].items[0].result, f.payload);
});

test("page reserves sibling metadata before retaining a nearly full-budget body", async (t) => {
  const f = await fixture(t, 253, false, {
    item: (n) => ({
      id: `text-${n}`,
      type: "agentMessage",
      text: n === 0 ? "a".repeat(HISTORY_PAGE_BYTE_BUDGET - 4096) : "short",
    }),
  });
  const page = await f.read({ itemsView: "full" });
  assert.equal(page.data[0].items.length, 253);
  assert.ok(page.data[0].items[0].historyDetail);
  assert.equal(page.data[0].items[252].text, "short");
});

test("single-item disclosure near the frame limit provides readable byte ranges", async (t) => {
  const text = "x".repeat(HISTORY_PAGE_BYTE_BUDGET - 1500);
  const f = await fixture(t, 1, false, { item: () => ({ id: "near-limit", type: "agentMessage", text }) });
  const preview = await f.read();
  const detail = await f.read({ detailTurnId: "turn", detailItemId: "near-limit", itemsView: "full" });
  assert.ok(detail.data[0].items[0].historyDetail.byteLength > 0);
  let offset = 0;
  const parts: Buffer[] = [];
  do {
    const page = await f.read({
      detailTurnId: "turn",
      detailItemId: "near-limit",
      cursor: preview.data[0].items[0].historyDetail.cursor,
      detailItemRange: { offset, maxBytes: HISTORY_ITEM_CHUNK_BYTES },
      itemsView: "full",
    });
    const chunk = page.data[0].items[0].historyContentChunk;
    parts.push(Buffer.from(chunk.data, "base64"));
    offset = chunk.nextOffset;
  } while (offset !== null);
  assert.equal(JSON.parse(Buffer.concat(parts).toString()).text, text);
});

test("one full history request observes the completed turn after the native projection catches up", async t => {
  const f = await fixture(t, 1, false, { status: "inProgress",
    item: () => ({ id: "input", type: "userMessage", content: [{ type: "text", text: "warm input" }] }) });
  assert.equal((await f.read()).data[0].status, "inProgress");
  await appendFile(join(f.home, "rollout.jsonl"),
    '{"type":"event_msg","payload":{"type":"task_complete","turn_id":"turn"}}\n');
  const headers = f.headers;
  const checkProgress = TranscriptCacheWorker.prototype.assertNativeProgress;
  let caughtUp = false;
  t.mock.method(TranscriptCacheWorker.prototype, "assertNativeProgress", async function (
    this: TranscriptCacheWorker, ...args: Parameters<typeof checkProgress>
  ) {
    try {
      return await checkProgress.apply(this, args);
    } catch (error) {
      assert.equal((error as { code?: number }).code, -32073);
      assert.equal(f.headers, headers, "no header was acquired while the projection lagged");
      assert.equal(caughtUp, false);
      const db = new DatabaseSync(join(f.home, "thread_history_1.sqlite"));
      db.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?)").run("thread", "turn", "answer", "agentMessage", 1,
        JSON.stringify({ id: "answer", type: "agentMessage", text: "warm reply" }));
      db.close();
      f.setTurnStatus("completed");
      await f.advanceProjection();
      caughtUp = true;
      throw error;
    }
  });
  const result = await f.read({ itemsView: "full" });
  assert.equal(caughtUp, true);
  assert.equal(result.data[0].status, "completed");
  assert.equal(result.data[0].items.at(-1).text, "warm reply");
});

test("opening a legacy SQLite-backed projection refreshes stale headers without a rollout append", async (t) => {
  const f = await fixture(t, 0, false, { status: "inProgress" });
  assert.equal((await f.read()).data[0].status, "inProgress");
  await f.history.close();
  const db = new DatabaseSync(join(f.root, "cache/transcript-index.sqlite"));
  db.exec("UPDATE opencraft_cache_meta SET projection_schema_version=2");
  db.close();
  f.setTurnStatus("completed");
  await f.restart();
  assert.equal((await f.read()).data[0].status, "completed");
});

test("JSONL ahead of the Native WAL cannot permanently seal a stale cached Turn", async (t) => {
  const f = await fixture(t, 1, false);
  await f.read();
  const index = () => {
    const db = new DatabaseSync(join(f.root, "cache/transcript-index.sqlite"), { readOnly: true });
    try {
      return db.prepare("SELECT epoch,source_cursor FROM opencraft_cache_meta WHERE thread_id='thread'").get()!;
    } finally {
      db.close();
    }
  };
  const before = index();
  const headers = f.headers;
  await appendFile(
    join(f.home, "rollout.jsonl"),
    '{"type":"event_msg","payload":{"type":"agent_message","turn_id":"turn","message":"fresh"}}\n',
  );
  await assert.rejects(f.read(), {
    code: -32073,
    data: { code: "HISTORY_READ_UNAVAILABLE", retryable: true },
  });
  assert.equal(f.headers, headers, "headers must be acquired only after SQLite covers the cut");
  assert.equal(index().source_cursor, before.source_cursor, "lagging SQLite cannot advance the accepted log boundary");
  const db = new DatabaseSync(join(f.home, "thread_history_1.sqlite"));
  db.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?)").run(
    "thread",
    "turn",
    "fresh",
    "agentMessage",
    1,
    JSON.stringify({ id: "fresh", type: "agentMessage", text: "fresh" }),
  );
  db.close();
  await f.advanceProjection();
  const recovered = await f.read();
  assert.equal(recovered.data[0].items.at(-1).text, "fresh");
  assert.equal(index().epoch, before.epoch, "catching up retains existing reader cursors");
});

test("Item reads repair a missing blob, stale details recover by Turn ID, and descending cursors survive append", async (t) => {
  const f = await fixture(t, 3, false);
  const page = await f.read();
  for (const name of await readdir(f.history.cache.directory))
    if (name.endsWith(".blobs")) await rm(join(f.history.cache.directory, name), { recursive: true });
  const items = (await f.history.request("thread/items/list", {
    threadId: "thread",
    turnId: "turn",
    limit: 1,
    sortDirection: "desc",
  })) as any;
  assert.equal(items.data[0].item.result, f.payload, "actual Item restore participates in corruption recovery");
  const next = items.nextCursor;
  const db = new DatabaseSync(join(f.home, "thread_history_1.sqlite"));
  db.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?)").run(
    "thread",
    "turn",
    "new",
    "agentMessage",
    3,
    JSON.stringify({ id: "new", type: "agentMessage", text: "appended" }),
  );
  db.close();
  await appendFile(
    join(f.home, "rollout.jsonl"),
    JSON.stringify({ type: "turn_context", payload: { turn_id: "turn" } }) + "\n",
  );
  await f.advanceProjection();
  const older = (await f.history.request("thread/items/list", {
    threadId: "thread",
    turnId: "turn",
    cursor: next,
    limit: 1,
    sortDirection: "desc",
  })) as any;
  assert.equal(older.data[0].item.id, "image-1", "new newest Item cannot shift an existing descending boundary");
  await f.history.cache.invalidate("thread");
  const detail = await f.read({
    cursor: page.data[0].items[0].historyDetail.cursor,
    detailTurnId: "turn",
    detailItemId: "image-0",
    itemsView: "full",
  });
  assert.equal(detail.data[0].items[0].result, f.payload);
  await assert.rejects(
    f.history.request("thread/items/list", {
      threadId: "thread",
      turnId: "turn",
      cursor: next,
      limit: 1,
      sortDirection: "desc",
    }),
    (error: any) => error.code === -32602 && error.data.code === "HISTORY_PREVIEW_CURSOR_EXPIRED",
  );
});

test("warm cache crosses a complete 65MiB appended record and retains a partial trailing line", async (t) => {
  const f = await fixture(t, 2, false);
  const first = await f.read(),
    oldCursor = first.data[0].items[0].historyDetail.cursor;
  const path = join(f.home, "rollout.jsonl");
  await appendFile(path, '{"type":"response_item","payload":{"padding":"');
  for (let n = 0; n < 65; n++) await appendFile(path, "x".repeat(1024 * 1024));
  await appendFile(path, '"}}\n{"type":"turn_context","payload":');
  await f.advanceProjection();
  assert.equal((await f.read()).data[0].items.length, 2);
  assert.equal(
    (await f.read()).data[0].items[0].historyDetail.cursor,
    oldCursor,
    "large ordinary append keeps the epoch",
  );
  await appendFile(path, '{"turn_id":"turn"}}\n');
  await f.advanceProjection();
  assert.equal((await f.read()).data[0].items.length, 2);
  const detail = await f.read({ cursor: oldCursor, detailItemId: "image-0", itemsView: "full" });
  assert.equal(detail.data[0].items[0].result, f.payload);
});

test("a missing Native SQLite uses an isolated disk spool for one oversized Item", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "native-legacy-spool-")),
    home = join(root, "native");
  await mkdir(home);
  const path = join(home, "rollout.jsonl"),
    socket = join(root, "native.sock");
  await writeFile(path, "{}\n");
  const nativeItem = {
    id: "large",
    type: "agentMessage",
    clientId: "verified-message",
    text: "x".repeat(10 * 1024 * 1024),
    startedAtMs: 12,
    completedAtMs: 34,
  };
  const server = createServer(),
    ws = new WebSocketServer({ server });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  ws.on("connection", (connection) =>
    connection.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.method === "initialize") connection.send(JSON.stringify({ id: m.id, result: {} }));
      if (m.method === "thread/turns/list")
        connection.send(
          JSON.stringify({
            id: m.id,
            result: {
              data: [
                {
                  id: "turn",
                  status: "inProgress",
                  items: [nativeItem, { id: "small", type: "agentMessage", text: "ack" }],
                },
              ],
              nextCursor: null,
            },
          }),
        );
    }),
  );
  const history = new CodexTranscriptHistory(
    root,
    () => home,
    async (method, params) => {
      if (method === "thread/read") return { thread: { id: "thread", path } };
      assert.equal(params.itemsView, "notLoaded");
      return { data: [{ id: "turn", status: "inProgress", items: [], itemsView: "notLoaded" }], nextCursor: null };
    },
    undefined,
    socket,
  );
  t.after(async () => {
    await history.close();
    for (const c of ws.clients) c.terminate();
    ws.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });
  const page = (await history.request("thread/turns/list", {
    threadId: "thread",
    limit: 1,
    itemsView: "presentation",
  })) as any;
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < HISTORY_PAGE_BYTE_BUDGET);
  assert.equal(page.data[0].items[0].clientId, "verified-message");
  assert.equal(page.data[0].items[0].startedAtMs, 12);
  assert.equal(page.data[0].items[0].completedAtMs, 34);
  assert.equal(page.data[0].items[1].text, "ack");
  const range = (await history.request("thread/turns/list", {
    threadId: "thread",
    detailTurnId: "turn",
    detailItemId: "large",
    limit: 1,
    itemsView: "full",
    detailItemRange: { offset: 0, maxBytes: HISTORY_ITEM_CHUNK_BYTES },
  })) as any;
  assert.equal(Buffer.from(range.data[0].items[0].historyContentChunk.data, "base64").length, HISTORY_ITEM_CHUNK_BYTES);
  assert.equal((await readdir(history.cache.directory)).filter((name) => name.endsWith(".tmp")).length, 0);
});

test("Fork lineage applies the parent cutoff, includes local continuation, and preserves Native Item clocks", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "native-fork-projection-")),
    home = join(root, "native"),
    sessions = join(home, "sessions");
  await mkdir(sessions, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  const parent = "11111111-1111-1111-1111-111111111111",
    child = "22222222-2222-2222-2222-222222222222";
  const parentPath = join(sessions, `rollout-${parent}.jsonl`),
    childPath = join(sessions, `rollout-${child}.jsonl`);
  const parentMeta = JSON.stringify({ type: "session_meta", payload: { id: parent } }) + "\n";
  await writeFile(parentPath, parentMeta);
  await writeFile(
    childPath,
    JSON.stringify({
      type: "session_meta",
      payload: {
        id: child,
        history_base: { thread_id: parent, end_byte_offset: Buffer.byteLength(parentMeta), end_ordinal_exclusive: 4 },
      },
    }) + "\n",
  );
  const db = new DatabaseSync(join(home, "thread_history_1.sqlite"));
  db.exec(
    "CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT); CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,rollout_ordinal INTEGER,item_json TEXT,started_at_ms INTEGER,completed_at_ms INTEGER); CREATE TABLE thread_history_projection_state(thread_id TEXT PRIMARY KEY,next_rollout_byte_offset INTEGER,next_rollout_ordinal INTEGER)",
  );
  db.prepare("INSERT INTO thread_turns VALUES(?,?)").run(child, "shared-turn");
  db.prepare("INSERT INTO thread_history_projection_state VALUES(?,?,1)").run(parent, Buffer.byteLength(parentMeta));
  db.prepare("INSERT INTO thread_history_projection_state VALUES(?,?,1)").run(child, (await stat(childPath)).size);
  const put = db.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?,?,?)");
  for (const [sid, id, ordinal] of [
    [parent, "inherited", 1],
    [parent, "after-cutoff", 5],
    [child, "continuation", 5],
  ] as const)
    put.run(
      sid,
      "shared-turn",
      id,
      "agentMessage",
      ordinal,
      JSON.stringify({ id, type: "agentMessage", text: id }),
      12,
      34,
    );
  db.close();
  const result = materializeNativeTurn(
    home,
    root,
    child,
    { id: "shared-turn", status: "completed", items: [] },
    (item) => ({ item, blobs: [] }),
    childPath,
    join(root, "blobs"),
  )!;
  const projected = JSON.parse(await readFile(result.path, "utf8"));
  assert.deepEqual(
    projected.items.map((item: any) => item.id),
    ["inherited", "continuation"],
  );
  for (const item of projected.items) {
    assert.equal(item.startedAtMs, 12);
    assert.equal(item.completedAtMs, 34);
  }
  assert.deepEqual(
    result.items.map((item) => [item.startedAtMs, item.completedAtMs]),
    [
      [12, 34],
      [12, 34],
    ],
  );
});

test("single oversized Unicode Item remains readable through bounded byte ranges across restart", async (t) => {
  const f = await fixture(t, 2, true),
    page = await f.read();
  assert.ok(f.total > HISTORY_PAGE_BYTE_BUDGET);
  const item = page.data[0].items[0],
    detail = item.historyDetail;
  assert.equal(item.id, "image-0");
  assert.ok(detail.byteLength > HISTORY_PAGE_BYTE_BUDGET);
  assert.equal(page.data[0].items[1].text, "Answer 1", "oversized sibling does not fail the page");
  await f.restart();
  for (const name of await readdir(f.history.cache.directory))
    if (name.endsWith(".items")) await rm(join(f.history.cache.directory, name), { recursive: true });
  assert.equal(
    (await f.read()).data[0].items[0].historyDetail.sha256,
    detail.sha256,
    "existing oversized schema-2 record is indexed without loading its body",
  );
  const buffers: Buffer[] = [];
  let offset = 0;
  do {
    const result = await f.read({
      cursor: detail.cursor,
      detailItemId: item.id,
      detailItemRange: { offset, maxBytes: HISTORY_ITEM_CHUNK_BYTES },
      itemsView: "full",
    });
    const chunk = result.data[0].items[0].historyContentChunk;
    assert.equal(chunk.offset, offset);
    assert.equal(chunk.sha256, detail.sha256);
    const bytes = Buffer.from(chunk.data, "base64");
    assert.ok(bytes.length <= HISTORY_ITEM_CHUNK_BYTES);
    buffers.push(bytes);
    offset = chunk.nextOffset;
  } while (offset !== null);
  const body = Buffer.concat(buffers);
  assert.equal(body.length, detail.byteLength);
  assert.equal(createHash("sha256").update(body).digest("hex"), detail.sha256);
  assert.deepEqual(JSON.parse(body.toString("utf8")), {
    id: "image-0",
    type: "imageGeneration",
    status: "completed",
    result: f.payload,
  });
  await assert.rejects(f.read({ detailItemId: "image-0", detailItemRange: { offset: -1, maxBytes: 1 } }), {
    code: -32602,
  });
});

test("materializeNativeTurn opens native SQLite read-only via file URI when HOME contains URI-reserved characters", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "history-uri-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "native #?% home");
  const out = join(root, "out");
  const blobs = join(root, "blobs");
  await mkdir(home, { recursive: true });
  await mkdir(out, { recursive: true });
  const rollout = join(home, "rollout.jsonl");
  await writeFile(rollout, "{}\n");
  const db = new DatabaseSync(join(home, "thread_history_1.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT);
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,rollout_ordinal INTEGER,item_json TEXT);
    CREATE TABLE thread_history_projection_state(thread_id TEXT PRIMARY KEY,next_rollout_byte_offset INTEGER,next_rollout_ordinal INTEGER);
    INSERT INTO thread_history_projection_state VALUES('thread',3,1);
    INSERT INTO thread_turns VALUES('thread','turn-1');
    INSERT INTO thread_items VALUES('thread','turn-1','item-1','agentMessage',0,'{"id":"item-1","type":"agentMessage","text":"uri-ok"}');`);
  db.close();

  const projection = materializeNativeTurn(
    home,
    out,
    "thread",
    { id: "turn-1", status: "completed", items: [] },
    (item) => ({ item, blobs: [] }),
    rollout,
    blobs,
    undefined,
    3,
  );
  assert.ok(projection, "exporter should materialize turn from URI-encoded native SQLite path");
  assert.equal(projection.items.length, 1);
  assert.equal(projection.items[0]!.id, "item-1");
  const content = JSON.parse(await readFile(projection.path, "utf8"));
  assert.equal(content.items[0].text, "uri-ok");
});

test("NATIVE_HISTORY_EXPORTER builds SQLite-accepted read-only URIs for Windows drive, UNC, and extended paths", () => {
  const match = /def sqlite_ro_uri\(p\):[\s\S]*?\n(?=def )/.exec(NATIVE_HISTORY_EXPORTER);
  assert.ok(match, "exporter must define sqlite_ro_uri helper");
  const probe = `
import json, pathlib, sqlite3, urllib.parse
${match[0]}
cases = {
  "drive": sqlite_ro_uri(pathlib.PureWindowsPath(r"D:\\a\\opencraft\\native #?%\\thread_history_1.sqlite")),
  "unc": sqlite_ro_uri(pathlib.PureWindowsPath(r"\\\\server\\share\\codex #?%\\thread_history_1.sqlite")),
  "extended": sqlite_ro_uri(pathlib.PureWindowsPath(r"\\\\?\\D:\\a\\b #?%\\thread_history_1.sqlite")),
}
errors = {}
for name, uri in cases.items():
  try:
    sqlite3.connect(uri, uri=True)
  except sqlite3.OperationalError as exc:
    errors[name] = str(exc)
print(json.dumps({"cases": cases, "errors": errors}))
`;
  const child = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", probe], { encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  const { cases, errors } = JSON.parse(child.stdout) as {
    cases: Record<string, string>;
    errors: Record<string, string>;
  };
  assert.equal(cases.drive, "file:///D:/a/opencraft/native%20%23%3F%25/thread_history_1.sqlite?mode=ro");
  assert.equal(cases.unc, "file:\\\\server\\share\\codex%20%23%3F%25\\thread_history_1.sqlite?mode=ro");
  assert.equal(cases.extended, "file:\\\\%3F\\D:\\a\\b%20%23%3F%25\\thread_history_1.sqlite?mode=ro");
  for (const [name, message] of Object.entries(errors)) {
    assert.doesNotMatch(message, /invalid uri authority/i, `${name} URI must not fail SQLite authority validation`);
  }
});
