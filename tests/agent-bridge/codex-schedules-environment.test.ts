import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationScheduleRun } from "@opencraft/appserver-protocol";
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
