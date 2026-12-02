import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";
import { codexContinuationService } from "../../apps/opencraft-daemon/src/codex-continuation-service.js";

/** A routing stand-in: one idle Thread whose latest turn is whatever the test says. */
function routing(latest: () => Record<string, unknown>) {
  const sent: [string, Record<string, unknown>, TransportSubmissionContext?][] = [];
  const broadcasts: [string, Record<string, unknown>][] = [];
  let goal: Record<string, unknown> | null = null;
  return {
    sent,
    broadcasts,
    setGoal: (value: Record<string, unknown> | null) => (goal = value),
    clients: {
      broadcast: (method: string, params: Record<string, unknown>) => void broadcasts.push([method, params]),
      request: async (method: string, params: Record<string, unknown>, _timeout?: number, context?: TransportSubmissionContext) => {
        sent.push([method, params, context]);
        switch (method) {
          case "thread/read":
            return { thread: { id: params.threadId, status: { type: "idle" } } };
          case "thread/queue/list":
            return { data: [], steering: [] };
          case "thread/goal/get":
            return { goal };
          case "thread/turns/list":
            return { data: [latest()], nextCursor: null };
          case "turn/start":
            return { turn: { id: "continued" } };
          default:
            return {};
        }
      },
    },
  };
}
async function until(check: () => boolean, label: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await delay(25);
  }
  throw new Error(`Timed out: ${label}`);
}

test("a turn lost to a restart is continued once with an empty start; a stop someone asked for is not", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oc-continuation-"));
  const route = routing(() => ({ id: "t1", status: "interrupted" }));
  const service = codexContinuationService({ directory, clients: route.clients, admissionOpen: () => true });
  try {
    service.notification!("turn/started", { threadId: "th", turn: { id: "t1" } });
    service.notification!("turn/completed", { threadId: "th", turn: { id: "t1", status: "interrupted" } });
    await until(() => route.sent.some(([method]) => method === "turn/start"), "continuation");
    const starts = route.sent.filter(([method]) => method === "turn/start");
    assert.equal(starts.length, 1);
    assert.deepEqual(starts[0]![1].input, []);
    assert.match(String(starts[0]![1].clientUserMessageId), /^restart-recovery:/);
    assert.ok(route.broadcasts.some(([method]) => method === "opencraft/turn-recovery/updated"));

    // A stop asked for by a client is the user's decision, not a lost execution.
    service.notification!("turn/started", { threadId: "other", turn: { id: "o1" } });
    service.beforeRoute!("turn/interrupt", { threadId: "other" });
    service.notification!("turn/completed", { threadId: "other", turn: { id: "o1", status: "interrupted" } });
    await delay(800);
    assert.equal(
      route.sent.filter(([method, params]) => method === "turn/start" && params.threadId === "other").length,
      0,
    );
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("a provider-capacity failure is scheduled for retry and an active goal resumes after a clean turn", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oc-continuation-"));
  const route = routing(() => ({ id: "f1", status: "failed" }));
  const service = codexContinuationService({ directory, clients: route.clients, admissionOpen: () => true });
  try {
    service.notification!("turn/started", { threadId: "th", turn: { id: "f1" } });
    service.notification!("turn/completed", {
      threadId: "th",
      turn: { id: "f1", status: "failed", error: { message: "busy", codexErrorInfo: "serverOverloaded" } },
    });
    await until(
      () => (service.request("opencraft/turn-recovery/read", { threadId: "th" }, {} as never) as any).recovery !== null,
      "retry",
    );
    const notice = (service.request("opencraft/turn-recovery/read", { threadId: "th" }, {} as never) as any).recovery;
    assert.equal(notice.state, "scheduled");
    assert.equal(notice.reason, "provider-failure");
    assert.ok(notice.retryAt > Date.now(), "a retry waits for capacity");
    assert.equal(service.counts().capacityRetries, 1);

    route.setGoal({ status: "active" });
    service.notification!("thread/goal/updated", { threadId: "goal", goal: { status: "active" } });
    service.notification!("turn/completed", { threadId: "goal", turn: { id: "g1", status: "completed" } });
    await until(
      () => route.sent.some(([method, params]) => method === "thread/goal/set" && params.threadId === "goal"),
      "goal",
    );
    assert.deepEqual(route.sent.find(([method]) => method === "thread/goal/set")![1], {
      threadId: "goal",
      status: "active",
    });
    assert.equal(service.counts().activeGoals, 1);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("continuation and goal turns carry the initiator's permission selection", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oc-continuation-permission-"));
  const route = routing(() => ({ id: "t1", status: "interrupted" }));
  const initiator = {
    sender: null,
    executionPrincipal: { provider: "local", subject: "alice", permissionSelection: "alice-sandbox" },
    validUntil: Date.now() + 60_000,
  } satisfies TransportSubmissionContext;
  const service = codexContinuationService({
    directory, clients: route.clients, admissionOpen: () => true,
    executionContext: { forTurn: async () => initiator },
  });
  try {
    service.notification!("turn/started", { threadId: "th", turn: { id: "t1" } });
    service.notification!("turn/completed", { threadId: "th", turn: { id: "t1", status: "interrupted" } });
    await until(() => route.sent.some(([method]) => method === "turn/start"), "selected continuation");
    assert.equal(route.sent.find(([method]) => method === "turn/start")![1].permissions, "alice-sandbox");
    assert.equal(route.sent.find(([method]) => method === "turn/start")![1].approvalPolicy, undefined);
    route.setGoal({ status: "active" });
    route.sent.length = 0;
    service.notification!("thread/goal/updated", { threadId: "goal", goal: { status: "active" } });
    service.notification!("turn/completed", { threadId: "goal", turn: { id: "g1", status: "completed" } });
    await until(() => route.sent.some(([method]) => method === "turn/start"), "selected goal");
    assert.equal(route.sent.find(([method]) => method === "turn/start")![1].permissions, "alice-sandbox");
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("environment delivery carries the interrupted turn's initiator or refuses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oc-continuation-"));
  const route = routing(() => ({ id: "t1", status: "interrupted" }));
  const initiator = {
    sender: null,
    executionPrincipal: { provider: "local", subject: "alice", loginName: "alice" },
    validUntil: Date.now() + 60_000,
  } satisfies TransportSubmissionContext;
  const carried = codexContinuationService({
    directory,
    clients: route.clients,
    admissionOpen: () => true,
    executionContext: { forTurn: async () => initiator },
  });
  try {
    carried.notification!("turn/started", { threadId: "th", turn: { id: "t1" } });
    carried.notification!("turn/completed", { threadId: "th", turn: { id: "t1", status: "interrupted" } });
    await until(() => route.sent.some(([method]) => method === "turn/start"), "carried continuation");
    const start = route.sent.find(([method]) => method === "turn/start")!;
    assert.equal(start[2], initiator);
    assert.equal(start[1].permissions, null);
    assert.equal(start[1].approvalPolicy, "on-request");
    route.setGoal({ status: "active" });
    route.sent.length = 0;
    carried.notification!("thread/goal/updated", { threadId: "goal", goal: { status: "active" } });
    carried.notification!("turn/completed", { threadId: "goal", turn: { id: "g1", status: "completed" } });
    await until(() => route.sent.some(([method]) => method === "turn/start"), "carried goal");
    assert.equal(route.sent.some(([method]) => method === "thread/goal/set"), false);
    const goalStart = route.sent.find(([method]) => method === "turn/start")!;
    assert.equal(goalStart[2], initiator);
    assert.equal(goalStart[1].permissions, null);
    assert.equal(goalStart[1].approvalPolicy, "on-request");
  } finally {
    await carried.close();
  }

  route.sent.length = 0;
  const refused = codexContinuationService({
    directory,
    clients: route.clients,
    admissionOpen: () => true,
    executionContext: {
      forTurn: async () => {
        throw Object.assign(Error("environment_launch_unavailable"), { permanent: true });
      },
    },
  });
  try {
    refused.notification!("turn/started", { threadId: "lost", turn: { id: "t9" } });
    refused.notification!("turn/completed", { threadId: "lost", turn: { id: "t9", status: "interrupted" } });
    await delay(600);
    assert.equal(route.sent.filter(([method, params]) => method === "turn/start" && params.threadId === "lost").length, 0);
    assert.equal(
      (refused.request("opencraft/turn-recovery/read", { threadId: "lost" }, {} as never) as { recovery: unknown }).recovery,
      null,
    );
  } finally {
    await refused.close();
  }

  const missingRoute = routing(() => ({ id: "n1", status: "interrupted" }));
  const missing = codexContinuationService({
    directory,
    clients: missingRoute.clients,
    admissionOpen: () => true,
    executionContext: { forTurn: async () => null },
  });
  try {
    missing.notification!("turn/started", { threadId: "none", turn: { id: "n1" } });
    missing.notification!("turn/completed", { threadId: "none", turn: { id: "n1", status: "interrupted" } });
    await until(() => missing.snapshot("none")?.state === "handled", "missing initiator is refused");
    missingRoute.setGoal({ status: "active" });
    missing.notification!("thread/goal/updated", { threadId: "goal-none", goal: { status: "active" } });
    missing.notification!("turn/started", { threadId: "goal-none", turn: { id: "g0" } });
    missing.notification!("turn/completed", { threadId: "goal-none", turn: { id: "g0", status: "completed" } });
    await until(() => missing.counts().activeGoals === 0, "goal without an initiator is not resumed");
    assert.equal(missingRoute.sent.filter(([method, params]) =>
      (params.threadId === "none" || params.threadId === "goal-none") && (method === "turn/start" || method === "thread/goal/set")).length, 0);
  } finally {
    await missing.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("startup discovers persisted active goals, pausing cancels pending goal timers, and completed turns with error do not resume goals", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oc-continuation-"));
  const route = routing(() => ({ id: "err-turn", status: "failed", error: { message: "busy", codexErrorInfo: "serverOverloaded" } }));
  route.setGoal({ status: "active" });
  const service = codexContinuationService({
    directory,
    clients: route.clients,
    admissionOpen: () => true,
    native: {
      request: async (method) =>
        method === "thread/list" ? { data: [{ id: "native-goal" }], nextCursor: null } : {},
    },
    identities: {
      toPublic: (nativeId) => (nativeId === "native-goal" ? "bridge:codex:goal-1" : null),
    },
  });
  try {
    await until(
      () => route.sent.some(([method, params]) => method === "thread/goal/set" && params.threadId === "bridge:codex:goal-1"),
      "startup goal discovery",
    );
    assert.equal(service.counts().activeGoals, 1);

    // Pausing a goal immediately after turn completion must cancel the 150ms resume timer.
    route.sent.length = 0;
    service.notification!("turn/completed", { threadId: "bridge:codex:goal-1", turn: { id: "clean-1", status: "completed" } });
    service.beforeRoute!("thread/goal/set", { threadId: "bridge:codex:goal-1", status: "paused" });
    route.setGoal({ status: "paused" });
    await delay(250);
    assert.equal(
      route.sent.filter(([method, params]) => method === "thread/goal/set" && params.status === "active").length,
      0,
      "paused goal must not be re-activated by an in-flight resume timer",
    );

    // A turn carrying turn.error despite status === 'completed' is treated as a failure, not clean goal progress.
    route.setGoal({ status: "active" });
    service.notification!("thread/goal/updated", { threadId: "bridge:codex:goal-1", goal: { status: "active" } });
    route.sent.length = 0;
    service.notification!("turn/started", { threadId: "bridge:codex:goal-1", turn: { id: "err-turn" } });
    service.notification!("turn/completed", {
      threadId: "bridge:codex:goal-1",
      turn: { id: "err-turn", status: "completed", error: { message: "busy", codexErrorInfo: "serverOverloaded" } },
    });
    await until(() => service.counts().capacityRetries === 1, "capacity retry scheduled for completed-with-error turn");
    await delay(220);
    assert.equal(
      route.sent.filter(([method, params]) => method === "thread/goal/set" && params.status === "active").length,
      0,
    );
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
