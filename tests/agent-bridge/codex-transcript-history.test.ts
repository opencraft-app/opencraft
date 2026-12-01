import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AppServerTurn } from "@opencraft/appserver-protocol";
import { CodexTranscriptHistory } from "../../apps/opencraft-daemon/src/codex-transcript-history.js";

test("cold/missing/invalidated projections rebuild through headers and bounded Items; warm reads and append preserve older pages", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-transcript-host-")),
    home = join(directory, "native");
  await mkdir(home);
  const path = join(home, "rollout.jsonl"),
    id = "old-native";
  const turns: AppServerTurn[] = Array.from({ length: 24 }, (_, n) => ({
    id: `turn-${n}`,
    status: "completed",
    items: [
      { id: `tool-${n}`, type: "commandExecution", status: "completed", aggregatedOutput: "x".repeat(64 * 1024) },
      { id: `answer-${n}`, type: "agentMessage", text: `answer ${n}` },
    ],
  }));
  const line = (turn: AppServerTurn) => JSON.stringify({ type: "turn_context", payload: { turn_id: turn.id } }) + "\n";
  await writeFile(path, turns.map(line).join(""));
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const history = new CodexTranscriptHistory(
    directory,
    () => home,
    async (method, params) => {
      calls.push({ method, params });
      if (method === "thread/read") return { thread: { id, path, turns: [] } };
      if (method === "thread/turns/list") {
        const ordered = params.sortDirection === "asc" ? turns : turns.toReversed();
        const start = Number(params.cursor ?? 0),
          end = start + Number(params.limit);
        return {
          data: structuredClone(ordered.slice(start, end)).map((turn) =>
            params.itemsView === "notLoaded" ? { ...turn, items: [], itemsView: "notLoaded" } : turn,
          ),
          nextCursor: end < turns.length ? String(end) : null,
        };
      }
      if (method === "thread/items/list") {
        if (Number(params.limit) > 1) throw Object.assign(new Error("native page budget"), { code: -32072 });
        const items = turns.find((turn) => turn.id === params.turnId)!.items;
        const start = Number(params.cursor ?? 0),
          end = start + Number(params.limit);
        return {
          data: items.slice(start, end).map((item) => ({ turnId: params.turnId, item })),
          nextCursor: end < items.length ? String(end) : null,
        };
      }
      throw new Error(method);
    },
  );
  t.after(async () => {
    await history.close();
    await rm(directory, { recursive: true, force: true });
  });
  const read = (params = {}) =>
    history.request("thread/turns/list", {
      threadId: id,
      limit: 3,
      itemsView: "presentation",
      ...params,
    }) as Promise<any>;
  const first = await read({ limit: 24 });
  assert.equal(first.data.length, 4, "cold acquisition hydrates only one batch before returning a cursor");
  assert.equal(first.totalTurnCount, 24);
  assert.ok(first.data[0].items[0].historyDetail);
  assert.equal(first.data[0].items[1].text, "answer 23");
  assert.equal(calls.filter((call) => call.method === "thread/items/list" && call.params.limit === 1).length, 8);
  calls.length = 0;
  assert.deepEqual(await read({ limit: 24 }), first);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["thread/read"],
  );
  const older = await read({ cursor: first.nextCursor });
  assert.equal(older.data[0].id, "turn-19");
  turns.push({ id: "turn-24", status: "completed", items: [{ id: "new", type: "agentMessage", text: "continued" }] });
  await appendFile(path, line(turns.at(-1)!));
  assert.equal((await read()).data[0].items[0].text, "continued");
  const afterAppend = await read({ cursor: first.nextCursor });
  assert.deepEqual(afterAppend.data, older.data);
  assert.equal(afterAppend.nextCursor, older.nextCursor);
  assert.equal(afterAppend.totalTurnCount, 25);
  await rm(join(history.cache.directory, `${id}.turns.jsonl`));
  assert.equal((await read()).data[0].id, "turn-24");
  await rm(path);
  const missing = await read({ itemsView: "full" });
  assert.equal(missing.data[0].id, "turn-24");
  await assert.rejects(read({ cursor: first.nextCursor }), /expired/);
});

test("one oversized native Item settles after finite page reduction", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codex-transcript-limit-")),
    home = join(root, "native");
  await mkdir(home);
  const path = join(home, "rollout.jsonl");
  await writeFile(path, "{}\n");
  let attempts = 0;
  const history = new CodexTranscriptHistory(
    root,
    () => home,
    async (method, params) => {
      if (method === "thread/read") return { thread: { id: "oversized", path } };
      if (method === "thread/turns/list")
        return { data: [{ id: "turn", items: [], itemsView: "notLoaded" }], nextCursor: null };
      attempts++;
      assert.ok(Number(params.limit) >= 1);
      throw Object.assign(new Error("native item too large"), { code: -32072 });
    },
  );
  t.after(async () => {
    await history.close();
    await rm(root, { recursive: true, force: true });
  });
  await assert.rejects(history.request("thread/turns/list", { threadId: "oversized", limit: 1 }), { code: -32072 });
  assert.equal(attempts, 1, "a minimal native page is attempted once before returning an explicit budget error");
});

for (const changed of [false, true])
  test(`legacy native without Item pagination reads selected Turns through opaque cursors (changed=${changed})`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "codex-transcript-legacy-")),
      home = join(root, "native");
    await mkdir(home);
    const path = join(home, "rollout.jsonl");
    await writeFile(path, "{}\n");
    const turns: AppServerTurn[] = Array.from({ length: 24 }, (_, n) => ({
      id: `turn-${n}`,
      items: [{ id: `item-${n}`, type: "agentMessage", text: `answer ${n}` }],
    })).reverse();
    const fullReads: number[] = [];
    const history = new CodexTranscriptHistory(
      root,
      () => home,
      async (method, params) => {
        if (method === "thread/read") return { thread: { id: "legacy", path } };
        if (method === "thread/items/list") throw Object.assign(new Error("method unavailable"), { code: -32601 });
        const offset = params.cursor === null ? 0 : Number(String(params.cursor).slice("opaque-".length));
        const end = offset + Number(params.limit);
        const data = structuredClone(turns.slice(offset, end));
        if (params.itemsView === "notLoaded")
          for (const turn of data) {
            turn.items = [];
            turn.itemsView = "notLoaded";
          }
        else {
          fullReads.push(Number(params.limit));
          if (changed) data[0]!.id = "another-turn";
        }
        return { data, nextCursor: end < turns.length ? `opaque-${end}` : null };
      },
    );
    t.after(async () => {
      await history.close();
      await rm(root, { recursive: true, force: true });
    });
    const pending = history.request("thread/turns/list", { threadId: "legacy", limit: 24 });
    if (changed) await assert.rejects(pending, /identity changed/);
    else {
      const first = (await pending) as { data: AppServerTurn[]; nextCursor: string };
      assert.deepEqual(
        first.data.map((turn) => turn.items[0]!.text),
        ["answer 23", "answer 22", "answer 21", "answer 20"],
      );
      assert.match(first.nextCursor, /^transcript:/);
      assert.deepEqual(fullReads, [1, 1, 1, 1]);
    }
  });

for (const oversized of [false, true])
  test(`explicit full history assembles bounded pages without a native full read (oversized=${oversized})`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "codex-transcript-full-")),
      home = join(root, "native");
    await mkdir(home);
    const path = join(home, "rollout.jsonl"),
      id = "bounded-full";
    const turns = Array.from({ length: 12 }, (_, n) => ({
      id: `turn-${n}`,
      status: "completed",
      items: [{ id: `answer-${n}`, type: "agentMessage", text: oversized ? "x".repeat(1024 * 1024) : `answer ${n}` }],
    }));
    await writeFile(
      path,
      turns.map((turn) => JSON.stringify({ type: "turn_context", payload: { turn_id: turn.id } }) + "\n").join(""),
    );
    const history = new CodexTranscriptHistory(
      root,
      () => home,
      async (method, params) => {
        if (method === "thread/read") {
          if (params.includeTurns === true)
            throw Object.assign(new Error("Brain rejects a whole native frame"), { code: -32073 });
          return { thread: { id, path, turns: [] } };
        }
        if (method === "thread/items/list")
          return {
            data: turns
              .find((turn) => turn.id === params.turnId)!
              .items.map((item) => ({ turnId: params.turnId, item })),
            nextCursor: null,
          };
        const ordered = params.sortDirection === "asc" ? turns : turns.toReversed();
        const start = Number(params.cursor ?? 0),
          end = start + Number(params.limit);
        return {
          data: ordered
            .slice(start, end)
            .map((turn) => (params.itemsView === "notLoaded" ? { ...turn, items: [], itemsView: "notLoaded" } : turn)),
          nextCursor: end < ordered.length ? String(end) : null,
        };
      },
    );
    t.after(async () => {
      await history.close();
      await rm(root, { recursive: true, force: true });
    });
    const full = history.request("thread/read", { threadId: id, includeTurns: true });
    if (oversized) await assert.rejects(full, { code: -32072 });
    else {
      const result = (await full) as any;
      assert.deepEqual(
        result.thread.turns.map((turn: any) => ({ id: turn.id, items: turn.items })),
        turns.map(({ id, items }) => ({ id, items })),
      );
      assert.equal(result.thread.historyMode, "paginated");
    }
  });
