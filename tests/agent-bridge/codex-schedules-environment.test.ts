import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationScheduleRun } from "@opencraft/appserver-protocol";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";
import { routedCodexScheduleExecution } from "../../apps/opencraft-daemon/src/codex-schedules-service.js";

test("a schedule without its creator's environment is refused instead of starting empty", async () => {
  const sent: string[] = [];
  const run: ConversationScheduleRun = {
    id: "schedule:plan:1",
    scheduleId: "plan",
    threadId: "thread-1",
    scheduledAt: 1,
    state: "submitting",
    turnId: null,
    updatedAt: 1,
    permissions: null,
  };
  const port = routedCodexScheduleExecution(
    async (method) => {
      sent.push(method);
      return {};
    },
    { request: async () => ({}) },
    () => true,
    undefined,
    {
      forRun: async () => {
        throw Error("environment_launch_unavailable");
      },
    },
  );
  assert.deepEqual(await port.submit(run, "do the thing", () => true, "alice"), { state: "failed" });
  assert.deepEqual(sent, []);
});

test("a schedule turn carries the creator's permission selection or clears it", async () => {
  const starts: Record<string, unknown>[] = [];
  const thread = { id: "thread-1", cwd: "/work", status: { type: "idle" } };
  const run: ConversationScheduleRun = {
    id: "schedule:plan:2",
    scheduleId: "plan",
    threadId: "thread-1",
    scheduledAt: 1,
    state: "submitting",
    turnId: null,
    updatedAt: 1,
    permissions: null,
  };
  const creator = {
    sender: null,
    executionPrincipal: { provider: "local", subject: "alice", permissionSelection: "alice-sandbox" },
    validUntil: Date.now() + 60_000,
  } satisfies TransportSubmissionContext;
  const port = routedCodexScheduleExecution(
    async (method, params) => {
      if (method === "turn/start") starts.push(params);
      if (method === "thread/read") return { thread };
      if (method === "thread/queue/list") return { data: [] };
      return {};
    },
    { request: async () => ({}) },
    () => true,
    undefined,
    { forRun: async () => creator },
  );
  assert.equal((await port.submit(run, "do the thing", () => true, "alice")).state, "running");
  assert.equal(starts[0]?.permissions, "alice-sandbox");
  starts.length = 0;
  const cleared = routedCodexScheduleExecution(
    async (method, params) => {
      if (method === "turn/start") starts.push(params);
      if (method === "thread/read") return { thread };
      if (method === "thread/queue/list") return { data: [] };
      return {};
    },
    { request: async () => ({}) },
    () => true,
    undefined,
    {
      forRun: async () => ({
        sender: null,
        executionPrincipal: { provider: "local", subject: "alice" },
        validUntil: Date.now() + 60_000,
      }),
    },
  );
  assert.equal((await cleared.submit(run, "do the thing", () => true, "alice")).state, "running");
  assert.equal(starts[0]?.permissions, null);
  assert.equal(starts[0]?.approvalPolicy, "on-request");
});
