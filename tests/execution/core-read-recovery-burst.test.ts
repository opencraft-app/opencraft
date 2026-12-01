import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket, { WebSocketServer } from "ws";
import { EventEmitter, once } from "node:events";
import { createOrchestrationHistoryRelay } from "../../apps/codex-core/src/orchestration-history-relay";
import { ThreadPublication } from "../../apps/codex-core/src/thread-publication";
import { JsonRpcAppServerClient } from "@opencraft/appserver-client";
import { MemoryTransport } from "@opencraft/appserver-transport-memory";

async function relayFixture(t: import("node:test").TestContext, payloadBytes = 0) {
  const root = await mkdtemp(join(tmpdir(), "oc-history-relay-burst-"));
  const nativePath = join(root, "native.sock"), native = createServer();
  const sockets = new WebSocketServer({ server: native });
  let holding = true;
  const held: (() => void)[] = [];
  sockets.on("connection", socket => socket.on("message", raw => {
    const frame = JSON.parse(String(raw));
    if (frame.id === undefined) return;
    const reply = () => socket.send(JSON.stringify({ id: frame.id,
      result: frame.method === "initialize" ? {} : { data: [], nextCursor: null, threadId: frame.params.threadId,
        ...(payloadBytes ? { payload: "x".repeat(payloadBytes) } : {}) } }));
    if (frame.method === "initialize" || !holding) reply();
    else held.push(reply);
  }));
  await new Promise<void>(resolve => native.listen(nativePath, resolve));
  const relay = createOrchestrationHistoryRelay(nativePath, new ThreadPublication(), {});
  const gateway = createServer(), clients = new WebSocketServer({ server: gateway });
  clients.on("connection", socket => socket.on("message", raw => {
    void relay.forward(socket, JSON.parse(String(raw)));
  }));
  await new Promise<void>(resolve => gateway.listen(0, "127.0.0.1", resolve));
  const port = (gateway.address() as { port: number }).port;
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(client, "open");
  const pending = new Map<string, { resolve(reply: any): void }>();
  client.on("message", raw => {
    const frame = JSON.parse(String(raw));
    pending.get(frame.id)?.resolve(frame);
    pending.delete(frame.id);
  });
  t.after(async () => {
    client.terminate();
    await relay.close();
    for (const socket of [...clients.clients, ...sockets.clients]) socket.terminate();
    await Promise.all([new Promise<void>(resolve => clients.close(() => resolve())),
      new Promise<void>(resolve => sockets.close(() => resolve()))]);
    await Promise.all([new Promise<void>(resolve => gateway.close(() => resolve())),
      new Promise<void>(resolve => native.close(() => resolve()))]);
    await rm(root, { recursive: true, force: true });
  });
  return {
    relay,
    request(id: string) {
      return new Promise<any>(resolve => {
        pending.set(id, { resolve });
        client.send(JSON.stringify({ id, method: "thread/turns/list", params: { threadId: id, itemsView: "notLoaded" } }));
      });
    },
    release() { holding = false; for (const reply of held.splice(0)) reply(); },
    async ready() {
      const deadline = Date.now() + 2000;
      while (held.length < 4) {
        assert.ok(Date.now() < deadline, "native history readers start");
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    },
  };
}

test("Brain queues a 140-read first-screen burst instead of rejecting the fifth read", async t => {
  const f = await relayFixture(t);
  const burst = Promise.all(Array.from({ length: 140 }, (_, id) => f.request(String(id))));
  await f.ready();
  f.release();
  const replies = await burst;
  assert.equal(replies.filter(reply => reply.error).length, 0);
  assert.equal(new Set(replies.map(reply => reply.result.threadId)).size, 140);
});

test("closing Brain settles sends held by a slow multiplexed history consumer", async t => {
  const f = await relayFixture(t);
  let sending = 0;
  const slow = Object.assign(new EventEmitter(), { readyState: WebSocket.OPEN,
    send() { sending++; } }) as unknown as WebSocket;
  const reads = Array.from({ length: 12 }, (_, id) => f.relay.forward(slow,
    { id: String(id), method: "thread/turns/list", params: { threadId: "slow", itemsView: "notLoaded" } }));
  await f.ready();
  f.release();
  const deadline = Date.now() + 2000;
  while (sending < 12) {
    assert.ok(Date.now() < deadline);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  await f.relay.close();
  await Promise.all(reads);
  assert.equal(sending, 12, "shutdown does not append an error to unfinished sends");
});

test("Brain bounds waiting history reads and overflow can succeed on a later read", async t => {
  const f = await relayFixture(t);
  const admitted = Array.from({ length: 204 }, (_, id) => f.request(String(id)));
  await f.ready();
  const overflow = await f.request("overflow");
  assert.equal(overflow.error.code, -32073);
  assert.equal(overflow.error.data.code, "HISTORY_READ_UNAVAILABLE");
  assert.equal(overflow.error.data.retryable, true);
  f.release();
  const replies = await Promise.all(admitted);
  assert.equal(replies.filter(reply => reply.error).length, 0);
  assert.equal((await f.request("retry")).result.threadId, "retry");
});

test("a cancelled overflow response never escapes to the shared execution lane", async t => {
  const f = await relayFixture(t);
  const admitted = Array.from({ length: 204 }, (_, id) => f.request(String(id)));
  await f.ready();
  const cancelled = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => cancelled.signal);
  let sending = false;
  const slow = Object.assign(new EventEmitter(), { readyState: WebSocket.OPEN,
    send() { sending = true; } }) as unknown as WebSocket;
  const overflow = f.relay.forward(slow, { id: "overflow", method: "thread/read" });
  while (!sending) await new Promise(resolve => setImmediate(resolve));
  cancelled.abort();
  await assert.doesNotReject(overflow);
  assert.equal(slow.readyState, WebSocket.OPEN);
  t.mock.restoreAll();
  f.release();
  assert.equal((await Promise.all(admitted)).filter(reply => reply.error).length, 0);
});

test("large history replies reserve a bounded share of a multiplexed execution socket", async t => {
  const f = await relayFixture(t, 7 * 1024 * 1024);
  let queuedBytes = 0, sends = 0;
  const slow = Object.assign(new EventEmitter(), { readyState: WebSocket.OPEN, bufferedAmount: 0,
    send(wire: string) { queuedBytes += Buffer.byteLength(wire); sends++; } }) as unknown as WebSocket;
  const reads = Array.from({ length: 10 }, (_, id) => f.relay.forward(slow,
    { id: String(id), method: "thread/turns/list", params: { threadId: "slow", itemsView: "notLoaded" } }));
  await f.ready(); f.release();
  const deadline = Date.now() + 4000;
  while (!sends) { assert.ok(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.equal((await f.request("healthy")).result.threadId, "healthy");
  assert.ok(queuedBytes <= 8 * 1024 * 1024, "history leaves room for execution receipts and callbacks");
  await f.relay.close();
  await Promise.all(reads);
  assert.equal(sends, 1, "aborted queued sends never append more bytes");
});

test("a client automatically retries Brain queue overflow after capacity becomes available", async t => {
  const f = await relayFixture(t);
  const admitted = Array.from({ length: 204 }, (_, id) => f.request(String(id)));
  await f.ready();
  let overflow = 0;
  const client = new JsonRpcAppServerClient({ hostId: "relay-overflow", transport: new MemoryTransport({ server: {
    async receive(raw, peer) {
      const frame = JSON.parse(raw);
      if (frame.id === undefined) return;
      if (frame.method === "initialize") { peer.send(JSON.stringify({ id: frame.id, result: {} })); return; }
      const reply = await f.request(String(frame.id));
      if (reply.error) { overflow++; setTimeout(() => f.release(), 25); }
      peer.send(JSON.stringify(reply));
    },
  } }) });
  try {
    await client.connect({ clientInfo: { name: "test", version: "1" } });
    assert.ok(await client.requestRaw("thread/turns/list", { threadId: "thread" }));
    assert.equal(overflow, 1);
    assert.equal((await Promise.all(admitted)).filter(reply => reply.error).length, 0);
  } finally { f.release(); await client.close(); }
});
import { CodexCoreControlClient } from "@opencraft/account-pool-host";
import { CodexCoreReadIsolation } from "@opencraft/account-pool-host/codex-core-read-isolation";

test("simultaneous history recovery survives one slow native-health probe without losing read RPCs", async () => {
  const root = await mkdtemp(join(tmpdir(), "oc-history-recovery-burst-"));
  const nativePath = join(root, "native.sock"), controlPath = join(root, "control.sock");
  const native = createServer(), sockets = new WebSocketServer({ server: native });
  sockets.on("connection", socket => socket.on("message", raw => {
    const frame = JSON.parse(String(raw));
    if (frame.id === undefined) return;
    assert.ok(["initialize", "thread/read"].includes(frame.method));
    socket.send(JSON.stringify({ id: frame.id, result: frame.method === "initialize" ? {}
      : { thread: { id: frame.params.threadId, turns: [], status: "idle" } } }));
  }));
  await new Promise<void>(resolve => native.listen(nativePath, resolve));
  let queue = Promise.resolve(), closing = false;
  const timers = new Map<ReturnType<typeof setTimeout>, () => void>();
  const control = createServer((request, response) => {
    assert.equal(request.url, "/health");
    queue = queue.then(async () => {
      if (closing) return;
      // A cold owner has one native-health operation in progress.
      // Duplicating it must not consume every history reader's deadline.
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => { timers.delete(timer); resolve(); }, 500);
        timers.set(timer, resolve);
      });
      if (!closing && !response.destroyed) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ protocolVersion: 1, pid: process.ppid,
          codexPid: process.pid, nativeSocket: nativePath }));
      }
    });
  });
  await new Promise<void>(resolve => control.listen(controlPath, resolve));
  const client = new CodexCoreControlClient(controlPath, "synthetic-service-token");
  const reader = new CodexCoreReadIsolation(signal => client.health(signal), {
    maxPayload: 4096, concurrency: 4, queue: 16, timeoutMs: 1_200,
  });
  try {
    const replies = await Promise.all(Array.from({ length: 4 }, (_, id) => reader.read({
      id, method: "thread/read", params: { threadId: `retained-${id}`, includeTurns: false },
    }).then(raw => JSON.parse(raw))));
    assert.deepEqual(replies.map(reply => reply.error?.data?.code ?? reply.result.thread.id),
      ["retained-0", "retained-1", "retained-2", "retained-3"],
      "all current history readers settle before their own deadline, without replay or a subscription reset");
  } finally {
    closing = true;
    reader.close();
    for (const [timer, resolve] of timers) { clearTimeout(timer); resolve(); }
    timers.clear();
    control.closeAllConnections();
    await new Promise<void>(resolve => control.close(() => resolve()));
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>(resolve => sockets.close(() => resolve()));
    await new Promise<void>(resolve => native.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

test("one cancelled health consumer cannot cancel a peer, and the next health read observes a new owner", async () => {
  const root = await mkdtemp(join(tmpdir(), "oc-history-health-cancel-"));
  const path = join(root, "control.sock");
  let release!: () => void, arrived!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const accepted = new Promise<void>(resolve => { arrived = resolve; });
  let owner = "before", holding = true, routed = false;
  const server = createServer((request, response) => { void (async () => {
    response.setHeader("content-type", "application/json");
    assert.equal(request.url, "/health");
    arrived();
    if (holding) await gate;
    response.end(JSON.stringify({ protocolVersion: 1, pid: process.ppid, codexPid: process.pid,
      nativeSocket: join(root, "native.sock"), callbackIncarnation: owner, ...(routed ? { routingEpoch: "router" } : {}) }));
  })(); });
  await new Promise<void>(resolve => server.listen(path, resolve));
  const client = new CodexCoreControlClient(path, "synthetic-service-token");
  const cancelled = new AbortController();
  const first = client.health(cancelled.signal);
  const firstRejected = assert.rejects(first, /cancelled consumer/);
  const peer = client.health();
  const observer = client.health();
  try {
    await accepted;
    cancelled.abort(new Error("cancelled consumer"));
    release();
    await firstRejected;
    const own = await peer;
    assert.equal(own.callbackIncarnation, "before");
    (own as { callbackIncarnation: string }).callbackIncarnation = "consumer-local-change";
    assert.equal((await observer).callbackIncarnation, "before", "consumers retain independently mutable response objects");
    holding = false;
    owner = "after";
    assert.equal((await client.health()).callbackIncarnation, "after",
      "a completed observation is not a health cache or authority for a later read");
    routed = true;
    await assert.rejects(client.health(), /incompatible health response/,
      "a multi-generation routing owner is no longer a supported Core topology");
  } finally {
    release();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

test("retiring the last history slot cancels its shared probe so a successor can recover", async () => {
  const root = await mkdtemp(join(tmpdir(), "oc-history-health-reset-"));
  const path = join(root, "control.sock"), nativePath = join(root, "native.sock");
  let accepted!: () => void, calls = 0;
  const firstAccepted = new Promise<void>(resolve => { accepted = resolve; });
  const control = createServer((_request, response) => {
    if (++calls === 1) { accepted(); return; }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ protocolVersion: 1, pid: process.ppid, codexPid: process.pid, nativeSocket: nativePath }));
  });
  const native = createServer(), sockets = new WebSocketServer({ server: native });
  sockets.on("connection", socket => socket.on("message", raw => {
    const frame = JSON.parse(String(raw));
    if (frame.id !== undefined) socket.send(JSON.stringify({ id: frame.id, result: frame.method === "initialize" ? {}
      : { thread: { id: frame.params.threadId, turns: [] } } }));
  }));
  await new Promise<void>(resolve => control.listen(path, resolve));
  await new Promise<void>(resolve => native.listen(nativePath, resolve));
  const client = new CodexCoreControlClient(path, "synthetic-service-token");
  const reader = new CodexCoreReadIsolation(signal => client.health(signal), {
    maxPayload: 4096, concurrency: 1, queue: 4, timeoutMs: 1_000,
  });
  try {
    const old = reader.read({ id: "old", method: "thread/read", params: { threadId: "retained" } });
    await firstAccepted;
    reader.reset();
    assert.equal(JSON.parse(await old).error.data.code, "HISTORY_READ_UNAVAILABLE");
    const current = JSON.parse(await reader.read({ id: "current", method: "thread/read", params: { threadId: "retained" } }));
    assert.equal(current.result?.thread.id, "retained", "a new slot cannot join a retired health request");
  } finally {
    reader.close();
    control.closeAllConnections();
    await new Promise<void>(resolve => control.close(() => resolve()));
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>(resolve => sockets.close(() => resolve()));
    await new Promise<void>(resolve => native.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
