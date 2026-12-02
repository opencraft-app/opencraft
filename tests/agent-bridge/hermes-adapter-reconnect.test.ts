import assert from "node:assert/strict";
import test from "node:test";

import { HermesAppServerAdapter } from "../../apps/bridges/hermes/src/adapter";

test("Hermes adapter preserves clientUserMessageId across startTurn, queued drain, and reconnect loadThread", async () => {
  let eventHandler: ((event: Record<string, unknown>) => void) | null = null;
  let historyMessages: Array<Record<string, unknown>> = [
    { role: "user", text: "same text", row_id: 1 },
    { role: "assistant", text: "older reply", row_id: 2 },
  ];
  const gateway = {
    onEvent(listener: (event: Record<string, unknown>) => void) {
      eventHandler = listener;
      return () => {
        eventHandler = null;
      };
    },
    async call(method: string) {
      if (method === "session.resume") {
        return {
          session_id: "live-1",
          stored_session_id: "stored-1",
          message_count: historyMessages.length,
          messages: [],
        };
      }
      if (method === "session.history") {
        return { count: historyMessages.length, messages: historyMessages };
      }
      if (method === "session.list") {
        return {
          sessions: [
            {
              id: "stored-1",
              title: "Session",
              preview: "",
              started_at: 1_000,
              message_count: historyMessages.length,
              source: "desktop",
            },
          ],
        };
      }
      if (method === "prompt.submit") return { status: "streaming" };
      throw new Error(`unexpected ${method}`);
    },
  };
  const adapter = new HermesAppServerAdapter(gateway as never, "/workspace");

  const directTurn = await adapter.startTurn("stored-1", [{ type: "text", text: "same text" }], "client-direct-1");
  assert.equal(directTurn.items[0]?.clientId, "client-direct-1");

  eventHandler?.({ type: "message.start", session_id: "live-1", payload: {} });
  eventHandler?.({ type: "message.delta", session_id: "live-1", payload: { text: "partial..." } });

  // Client reconnects mid-stream before session.history has persisted the assistant message.
  historyMessages = [...historyMessages, { role: "user", text: "same text", row_id: 3 }];
  const midStreamReload = await adapter.loadThread("stored-1", true);
  assert.equal(midStreamReload.status.type, "active");
  assert.equal(midStreamReload.turns.length, 2);
  assert.equal(midStreamReload.turns[0]?.items[0]?.clientId, null, "historical identical message keeps null clientId");
  assert.equal(midStreamReload.turns[1]?.id, directTurn.id, "mid-stream reload preserves active turn id");
  assert.equal(midStreamReload.turns[1]?.status, "inProgress");
  assert.equal(midStreamReload.turns[1]?.items[0]?.clientId, "client-direct-1");
  assert.equal(midStreamReload.turns[1]?.items.at(-1)?.text, "partial...");

  // Finish direct turn, then verify startQueuedSubmission forwards clientUserMessageId.
  eventHandler?.({
    type: "message.complete",
    session_id: "live-1",
    payload: { text: "partial...done", status: "complete" },
  });
  historyMessages = [...historyMessages, { role: "assistant", text: "partial...done", row_id: 4 }];

  const queued = adapter.addQueuedSubmission("stored-1", [{ type: "text", text: "queued text" }], "client-queued-2");
  const startedFromQueue = await adapter.startQueuedSubmission("stored-1", queued.id);
  assert.equal(startedFromQueue.items[0]?.clientId, "client-queued-2");
});

test("Hermes adapter seeds active turn state when attaching to an already-running gateway session", async () => {
  let eventHandler: ((event: Record<string, unknown>) => void) | null = null;
  const historyMessages: Array<Record<string, unknown>> = [{ role: "user", text: "continue work", row_id: 10 }];
  const gateway = {
    onEvent(listener: (event: Record<string, unknown>) => void) {
      eventHandler = listener;
      return () => {
        eventHandler = null;
      };
    },
    async call(method: string) {
      if (method === "session.resume") {
        return {
          session_id: "live-running",
          stored_session_id: "stored-running",
          running: true,
          message_count: 1,
          messages: [],
        };
      }
      if (method === "session.history") {
        return { count: historyMessages.length, messages: historyMessages };
      }
      if (method === "session.list") {
        return {
          sessions: [
            {
              id: "stored-running",
              title: "Running",
              preview: "continue work",
              started_at: 1_000,
              message_count: 1,
              source: "desktop",
            },
          ],
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const adapter = new HermesAppServerAdapter(gateway as never, "/workspace");
  const notifications: Array<{ method: string; params: Record<string, unknown> }> = [];
  adapter.subscribeNotification((method, params) =>
    notifications.push({ method, params: params as Record<string, unknown> }),
  );

  const loaded = await adapter.loadThread("stored-running", true);
  assert.equal(loaded.status.type, "active");
  assert.equal(loaded.turns.length, 1);
  assert.equal(loaded.turns[0]?.status, "inProgress");
  const resumedTurnId = loaded.turns[0]!.id;

  eventHandler?.({ type: "message.delta", session_id: "live-running", payload: { text: "resumed chunk" } });
  eventHandler?.({
    type: "message.complete",
    session_id: "live-running",
    payload: { text: "resumed chunk final", status: "complete" },
  });

  assert.deepEqual(
    notifications.map((entry) => entry.method),
    ["item/started", "item/agentMessage/delta", "item/completed", "turn/completed"],
  );
  assert.equal(notifications[1]?.params.turnId, resumedTurnId);
  assert.equal((notifications[3]?.params.turn as { id: string; status: string }).id, resumedTurnId);
  assert.equal((notifications[3]?.params.turn as { id: string; status: string }).status, "completed");

  historyMessages.push({ role: "assistant", text: "resumed chunk final", row_id: 11 });
  const afterComplete = await adapter.loadThread("stored-running", true);
  assert.equal(afterComplete.status.type, "idle");
  assert.equal(afterComplete.turns[0]?.status, "completed");
});
