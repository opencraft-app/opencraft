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
  const first = await read();
  assert.equal(first.totalTurnCount, 24);
  assert.ok(first.data[0].items[0].historyDetail);
  assert.equal(first.data[0].items[1].text, "answer 23");
  assert.equal(calls.filter((call) => call.method === "thread/items/list" && call.params.limit === 1).length, 6);
  calls.length = 0;
  assert.deepEqual(await read(), first);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["thread/read"],
  );
  const older = await read({ cursor: first.nextCursor });
  assert.equal(older.data[0].id, "turn-20");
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
  assert.equal(attempts, 7);
});
