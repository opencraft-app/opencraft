import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { AppServerRpcError, JsonRpcAppServerClient } from "@opencraft/appserver-client";
import { WebSocketTransport } from "@opencraft/appserver-transport-websocket";
import { createOrchestrationHistoryRelay } from "../../apps/codex-core/src/orchestration-history-relay";
import { ThreadPublication } from "../../apps/codex-core/src/thread-publication";

async function fixture(
  t: import("node:test").TestContext,
  burstSize: number,
  options: { unansweredThread?: string; requestTimeoutMs?: number } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "orchestration-history-"));
  const endpoint = join(root, "native.sock");
  const native = createServer();
  const nativeSockets = new WebSocketServer({ server: native });
  const started = Promise.withResolvers<void>();
  const receivedBurst = Promise.withResolvers<void>();
  const unansweredRead = Promise.withResolvers<void>();
  const drain = Promise.withResolvers<void>();
  let received = 0;
  let reading = 0;
  let peak = 0;
  nativeSockets.on("connection", (socket) =>
    socket.on("message", async (raw) => {
      const { id, method, params } = JSON.parse(String(raw));
      if (id === undefined) return;
      if (method === "thread/turns/list") {
        if (params.threadId === options.unansweredThread) {
          unansweredRead.resolve();
          return;
        }
        peak = Math.max(peak, ++reading);
        if (reading === 4) started.resolve();
        await drain.promise;
        reading--;
      }
      socket.send(
        JSON.stringify({
          id,
          result:
            method === "initialize"
              ? {}
              : {
                  data: [{ id: params.threadId }],
                  nextCursor: null,
                },
        }),
      );
    }),
  );
  native.listen(endpoint);
  await once(native, "listening");

  const relay = createOrchestrationHistoryRelay(endpoint, new ThreadPublication(), {});
  const gateway = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  gateway.on("connection", (socket) =>
    socket.on("message", (raw) => {
      const message = JSON.parse(String(raw));
      if (message.method === "initialize") {
        socket.send(JSON.stringify({ id: message.id, result: {} }));
      } else if (message.method === "thread/turns/list") {
        void relay.forward(socket, message);
        if (++received === burstSize) receivedBurst.resolve();
      }
    }),
  );
  await once(gateway, "listening");
  const address = gateway.address();
  assert(address && typeof address !== "string");
  const client = new JsonRpcAppServerClient({
    hostId: "history-burst",
    transport: new WebSocketTransport({ url: `ws://127.0.0.1:${address.port}` }),
    requestTimeoutMs: options.requestTimeoutMs ?? 3000,
  });
  t.after(async () => {
    drain.resolve();
    await client.close();
    await relay.close();
    for (const socket of [...gateway.clients, ...nativeSockets.clients]) socket.terminate();
    await Promise.all([
      new Promise<void>((resolve) => gateway.close(() => resolve())),
      new Promise<void>((resolve) => nativeSockets.close(() => resolve())),
      new Promise<void>((resolve) => native.close(() => resolve())),
    ]);
    await rm(root, { recursive: true, force: true });
  });
  await client.connect({ clientInfo: { name: "history-test", version: "1" } });
  return {
    read: (threadId: string) => client.requestRaw("thread/turns/list", { threadId, itemsView: "notLoaded" }),
    started: started.promise,
    received: receivedBurst.promise,
    release: drain.resolve,
    closeRelay: () => relay.close(),
    unansweredRead: unansweredRead.promise,
    peak: () => peak,
  };
}

test("one gateway can load six conversation histories while four readers are busy", { timeout: 6000 }, async (t) => {
  const f = await fixture(t, 6);
  const ids = Array.from({ length: 6 }, (_, i) => `thread-${i}`);
  const replies = Promise.allSettled(ids.map(f.read));
  await Promise.all([f.started, f.received]);
  f.release();
  assert.deepEqual(
    await replies,
    ids.map((id) => ({
      status: "fulfilled",
      value: { data: [{ id }], nextCursor: null },
    })),
  );
  assert.equal(f.peak(), 4);
});

function retryableHistoryError(error: unknown) {
  if (!(error instanceof AppServerRpcError) || error.code !== -32073) return false;
  const data = error.data as { retryable?: boolean; code?: string } | undefined;
  return data?.retryable === true && data.code === "HISTORY_READ_UNAVAILABLE";
}

test("a full history queue returns a retryable error and recovers after the burst", { timeout: 6000 }, async (t) => {
  const f = await fixture(t, 37);
  const waiting = Promise.allSettled(Array.from({ length: 36 }, (_, i) => f.read(`thread-${i}`)));
  const overflow = assert.rejects(f.read("overflow"), retryableHistoryError);
  await Promise.all([f.started, f.received, overflow]);
  f.release();
  assert.equal((await waiting).filter((reply) => reply.status === "fulfilled").length, 36);
  assert.deepEqual(await f.read("overflow"), { data: [{ id: "overflow" }], nextCursor: null });
});

test(
  "closing the history relay settles running and queued reads on a still-open Gateway socket",
  { timeout: 6000 },
  async (t) => {
    const f = await fixture(t, 6);
    const replies = Promise.all(
      Array.from({ length: 6 }, (_, i) => assert.rejects(f.read(`thread-${i}`), retryableHistoryError)),
    );
    void replies.catch(() => {});
    await Promise.all([f.started, f.received]);
    await f.closeRelay();
    await replies;
  },
);

test("waiting for a reader does not restart the history RPC deadline", { timeout: 45_000 }, async (t) => {
  const f = await fixture(t, 5, { unansweredThread: "slow-queued", requestTimeoutMs: 40_000 });
  const active = Promise.all(Array.from({ length: 4 }, (_, i) => f.read(`thread-${i}`)));
  void active.catch(() => {});
  await f.started;
  const began = performance.now();
  const queued = assert.rejects(f.read("slow-queued"), retryableHistoryError);
  void queued.catch(() => {});
  await f.received;
  // Leave a measurable gap between the original deadline and one started
  // when the fifth request reaches the native reader.
  await delay(4000);
  f.release();
  await Promise.all([active, f.unansweredRead, queued]);
  assert(performance.now() - began < 32_000, "the 30 s deadline includes the 4 s queue wait");
});
