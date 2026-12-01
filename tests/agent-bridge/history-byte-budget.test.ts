import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile, readdir, appendFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { HISTORY_PAGE_BYTE_BUDGET, HISTORY_ITEM_CHUNK_BYTES } from "@opencraft/appserver-protocol";
import { CodexTranscriptHistory } from "../../apps/opencraft-daemon/src/codex-transcript-history.js";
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
  let calls = 0;
  const create = () =>
    new CodexTranscriptHistory(
      root,
      () => home,
      async (method, params) => {
        calls++;
        if (method === "thread/read") {
          assert.notEqual(params.includeTurns, true);
          return { thread: { id: "thread", path } };
        }
        assert.equal(method, "thread/turns/list", "large bodies are read locally, never sent as a native RPC frame");
        assert.equal(params.itemsView, "notLoaded");
        return {
          data: [{ id: "turn", status: options.status ?? "completed", items: [], itemsView: "notLoaded" }],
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
  const full = (await f.history.request("thread/read", { threadId: "thread", includeTurns: true })) as any;
  assert.equal(full.thread.turns[0].items.length, 252);
  assert.ok(Buffer.byteLength(JSON.stringify(full)) < HISTORY_PAGE_BYTE_BUDGET);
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
  await f.read();
  const path = join(f.home, "rollout.jsonl");
  await appendFile(path, '{"type":"response_item","payload":{"padding":"');
  for (let n = 0; n < 65; n++) await appendFile(path, "x".repeat(1024 * 1024));
  await appendFile(path, '"}}\n{"type":"turn_context","payload":');
  assert.equal((await f.read()).data[0].items.length, 2);
  await appendFile(path, '{"turn_id":"turn"}}\n');
  assert.equal((await f.read()).data[0].items.length, 2);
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
    "CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT); CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,rollout_ordinal INTEGER,item_json TEXT,started_at_ms INTEGER,completed_at_ms INTEGER)",
  );
  db.prepare("INSERT INTO thread_turns VALUES(?,?)").run(child, "shared-turn");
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
