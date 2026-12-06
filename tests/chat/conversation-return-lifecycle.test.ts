import assert from "node:assert/strict";
import test from "node:test";
import {
  bindConversationReturnLifecycle,
  type ConversationLifecycleSnapshot,
} from "../../apps/workbench-web/src/runtime/conversation-return-lifecycle";

test("external lifecycle retains visibility edges, defers offline recovery and targets the current lease", async () => {
  let state: ConversationLifecycleSnapshot = { visible: true, online: true };
  let listener: (value: ConversationLifecycleSnapshot) => void = () => undefined;
  let now = 0;
  let phase = "ready";
  let restores = 0;
  let hints = 0;
  let mounted = true;
  const visibility: boolean[] = [];
  let lease = {
    setRecoveryVisibility: (value: boolean) => visibility.push(value),
    retryRestore: async () => {
      restores++;
    },
  };
  const stop = bindConversationReturnLifecycle({
    source: {
      getSnapshot: () => state,
      subscribe: (callback) => {
        listener = callback;
        return () => {
          mounted = false;
        };
      },
    },
    getRuntime: () => ({
      getSnapshot: () => ({ phase }),
      requestRecovery: () => {
        hints++;
      },
    }),
    getLease: () => lease,
    now: () => now,
  });
  const update = (visible: boolean, online = true) => {
    state = { visible, online };
    listener(state);
  };
  update(false);
  update(true);
  assert.deepEqual(visibility, [true, false, true]);
  assert.equal(restores, 0);
  update(false);
  now = 16_000;
  update(true);
  assert.equal(restores, 1);
  update(true, false);
  update(false, false);
  now = 22_000;
  update(false, true);
  assert.equal(restores, 1);
  lease = {
    setRecoveryVisibility: (value) => visibility.push(value),
    retryRestore: async () => {
      restores += 10;
    },
  };
  update(true);
  assert.equal(restores, 11, "The current lease, never a retired Thread, receives recovery");
  phase = "reconnecting";
  update(false);
  now = 40_000;
  update(true);
  assert.equal(hints, 1, "Connection hints go through the existing runtime admission gate");
  assert.equal(restores, 11);
  stop();
  update(false);
  now = 60_000;
  update(true);
  assert.equal(hints, 1);
  assert.equal(mounted, false);
});

test("reported route changes while online revalidate once after the cooldown", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let state: ConversationLifecycleSnapshot = { visible: true, online: true, networkEpoch: 2 };
  let listener: (value: ConversationLifecycleSnapshot) => void = () => undefined;
  let now = 0;
  const restored: string[] = [];
  let thread = "first";
  const stop = bindConversationReturnLifecycle({
    source: {
      getSnapshot: () => state,
      subscribe: (callback) => {
        listener = callback;
        return () => undefined;
      },
    },
    getRuntime: () => ({ getSnapshot: () => ({ phase: "ready" }) }),
    getLease: () => ({
      setRecoveryVisibility() {},
      retryRestore: async () => {
        restored.push(thread);
      },
    }),
    now: () => now,
  });
  const update = (networkEpoch: number, online = true, visible = true) => {
    state = { networkEpoch, online, visible };
    listener(state);
  };
  const advance = (interval: number) => {
    now += interval;
    t.mock.timers.tick(interval);
  };
  try {
    update(3); // A new route without an offline event.
    update(3); // A duplicate notification must not start another read.
    advance(1_000);
    update(4);
    update(5);
    advance(1_000);
    update(5, true, false);
    advance(4_000);
    assert.deepEqual(restored, ["first"], "Hidden chats postpone the trailing read");
    thread = "current";
    update(5);
    assert.deepEqual(restored, ["first", "current"]);

    advance(1_000);
    update(6, false);
    update(7);
    advance(3_999);
    assert.equal(restored.length, 2);
    advance(1);
    assert.deepEqual(restored, ["first", "current", "current"]);

    update(8);
    stop();
    advance(5_000);
    assert.equal(restored.length, 3, "Disposal cancels a trailing read");
  } finally {
    stop();
  }
});
