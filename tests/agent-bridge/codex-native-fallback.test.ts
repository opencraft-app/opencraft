import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { WebSocketServer } from "ws";
import { CodexCoreReadIsolation } from "@opencraft/account-pool-host/codex-core-read-isolation";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import { CodexNativeFallback } from "../../apps/opencraft-daemon/src/codex-native-fallback.js";
import { CodexNativeReader } from "../../apps/opencraft-daemon/src/codex-native-reader.js";

function fallback() {
  const requests: [string, unknown][] = [];
  let notify: (method: string, params: Record<string, unknown>) => void = () => {};
  const native = new CodexNativeFallback({
    initializeResult: async () => ({
      userAgent: "codex/test",
      capabilities: { extensions: { "opencraft/desktop": { version: 1 }, "native/feature": { version: 1 } } },
    }),
    request: async (method, params) => {
      requests.push([method, params]);
      return method === "thread/list" ? { data: [{ id: "native-1" }], nextCursor: null } : { ok: method };
    },
    subscribeNotification: (listener) => {
      notify = listener;
      return () => {};
    },
  });
  const frames: any[] = [];
  native.subscribeMessage((raw) => frames.push(JSON.parse(raw)));
  const send = async (client: string, id: number, method: string, params: unknown = {}) => {
    await native.send(JSON.stringify({ id, method, params, [LOGICAL_CLIENT_FIELD]: client }));
    return frames.find((frame) => frame.id === id && frame[LOGICAL_CLIENT_FIELD] === client);
  };
  return {
    native,
    frames,
    requests,
    send,
    notify: (method: string, params: Record<string, unknown>) => notify(method, params),
  };
}

test("the native fallback answers initialize, the catalog and reads, and refuses everything that executes", async () => {
  const { native, send, requests, frames, notify } = fallback();
  await native.connect();
  assert.equal(native.status.state, "open");
  assert.equal((await send("a", 1, "thread/list")).error.message, "Client is not initialized");
  const init = await send("a", 2, "initialize", { clientInfo: { name: "t" } });
  const extensions = init.result.capabilities.extensions;
  assert.equal(extensions["opencraft/desktop"], undefined, "machine-owned extensions are not native's to claim");
  assert.deepEqual(extensions["native/feature"], { version: 1 });
  assert.equal(init.result.userAgent, "codex/test");

  assert.deepEqual((await send("a", 3, "thread/list", { limit: 5 })).result.data, [{ id: "native-1" }]);
  assert.deepEqual((await send("a", 4, "thread/read", { threadId: "t1" })).result, { ok: "thread/read" });
  assert.deepEqual((await send("a", 5, "thread/archive", { threadId: "t1" })).result, { ok: "thread/archive" });
  for (const [id, method] of [
    [6, "turn/start"],
    [7, "thread/start"],
    [8, "command/exec"],
    [9, "turn/steer"],
  ] as const)
    assert.equal((await send("a", id, method, { threadId: "t1" })).error.code, -32601, method);
  assert.deepEqual(
    requests.map(([method]) => method),
    ["thread/list", "thread/read", "thread/archive"],
  );
  assert.deepEqual((await send("a", 10, "thread/unsubscribe", { threadId: "t1" })).result, {});

  // Catalog changes and Thread-independent notifications reach clients; private Threads never do.
  frames.length = 0;
  notify("thread/archived", { threadId: "t1" });
  notify("account/rateLimits/updated", { rateLimits: {} });
  notify("thread/started", { thread: { id: "title-thread", ephemeral: true } });
  notify("item/agentMessage/delta", { threadId: "title-thread", delta: "x" });
  assert.deepEqual(
    frames.map((frame) => frame.method),
    ["thread/archived", "account/rateLimits/updated"],
  );

  await native.send(JSON.stringify({ method: "runtime/client/disconnect", params: {}, [LOGICAL_CLIENT_FIELD]: "a" }));
  assert.equal((await send("a", 11, "thread/list")).error.message, "Client is not initialized");
  await native.close();
});

test("legacy history reads isolate oversized payloads and support bounded initialTurnsPage without breaking control plane", async (t) => {
  const root = await mkdtemp("/tmp/oc-fallback-iso-");
  const coreSock = join(root, "core.sock");
  const nativeSock = join(root, "native.sock");
  const coreHttp = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/launch") {
      res.end(
        JSON.stringify({
          dataDirectory: root,
          launch: {
            args: [],
            env: { OPENCRAFT_CODEX_POOL_AUTH_TOKEN: "tok" },
            auth: { type: "chatgptAuthTokens", accessToken: "tok", chatgptAccountId: "opencraft-account-pool" },
          },
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        protocolVersion: 1,
        pid: process.pid,
        codexPid: process.pid,
        nativeSocket: nativeSock,
        accounts: [],
      }),
    );
  });
  const nativeHttp = createServer();
  const nativeWs = new WebSocketServer({ server: nativeHttp });
  const roles = new Map<any, string>();
  let hostServiceCloses = 0;
  const seenReads: Array<{ method: string; params: Record<string, unknown>; role: string }> = [];
  nativeWs.on("connection", (socket) => {
    socket.on("close", () => {
      if (roles.get(socket) === "opencraft-host-services") hostServiceCloses++;
    });
    socket.on("message", (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.method === "initialize") {
        roles.set(socket, String(frame.params?.clientInfo?.name ?? "unknown"));
        socket.send(JSON.stringify({ id: frame.id, result: { userAgent: "codex/test", capabilities: { extensions: {} } } }));
        return;
      }
      if (frame.method === "initialized") return;
      seenReads.push({ method: frame.method, params: frame.params ?? {}, role: roles.get(socket) ?? "unknown" });
      if (frame.method === "thread/read" && frame.params?.includeTurns === true && frame.params?.threadId === "huge") {
        socket.send(JSON.stringify({ id: frame.id, result: { thread: { id: "huge", turns: [{ id: "t1", blob: "x".repeat(128 * 1024) }] } } }));
        return;
      }
      if (frame.method === "thread/read") {
        socket.send(JSON.stringify({ id: frame.id, result: { thread: { id: frame.params?.threadId, turns: [] } } }));
        return;
      }
      if (frame.method === "thread/turns/list") {
        socket.send(JSON.stringify({ id: frame.id, result: { data: [{ id: "latest-turn", status: "completed", itemsView: frame.params?.itemsView ?? "full", items: [] }], nextCursor: null } }));
        return;
      }
      socket.send(JSON.stringify({ id: frame.id, result: { ok: frame.method } }));
    });
  });
  await Promise.all([
    new Promise<void>((resolve) => coreHttp.listen(coreSock, resolve)),
    new Promise<void>((resolve) => nativeHttp.listen(nativeSock, resolve)),
  ]);

  const reader = new CodexNativeReader(coreSock, "tok");
  const isolation = new CodexCoreReadIsolation((signal) => reader.health(signal), {
    maxPayload: 64 * 1024,
    concurrency: 2,
    queue: 8,
    timeoutMs: 5_000,
  });
  const isolatedHistory = {
    request: async (method: string, params: Record<string, unknown>) => {
      const reply = JSON.parse(await isolation.read({ id: `${method}:${Math.random()}`, method, params }));
      if (reply.error) throw Object.assign(new Error(reply.error.message), reply.error);
      return reply.result;
    },
  };
  const fallback = new CodexNativeFallback(reader, isolatedHistory);
  t.after(async () => {
    await fallback.close();
    isolation.close();
    reader.close();
    for (const client of nativeWs.clients) client.terminate();
    nativeWs.close();
    await Promise.all([
      new Promise<void>((resolve) => nativeHttp.close(() => resolve())),
      new Promise<void>((resolve) => coreHttp.close(() => resolve())),
    ]);
    await rm(root, { recursive: true, force: true });
  });

  await fallback.connect();
  const frames: any[] = [];
  fallback.subscribeMessage((raw) => frames.push(JSON.parse(raw)));
  const send = async (id: number, method: string, params: unknown = {}) => {
    await fallback.send(JSON.stringify({ id, method, params, [LOGICAL_CLIENT_FIELD]: "web-1" }));
    return frames.find((frame) => frame.id === id);
  };
  await send(1, "initialize", { clientInfo: { name: "t" } });

  const [oversized, peerHistory, controlRead, paged] = await Promise.all([
    send(2, "thread/read", { threadId: "huge", includeTurns: true }),
    send(3, "thread/read", { threadId: "small", includeTurns: false }),
    send(4, "config/read", {}),
    send(5, "thread/read", {
      threadId: "huge",
      includeTurns: false,
      watch: false,
      initialTurnsPage: { limit: 1, sortDirection: "desc", itemsView: "presentation" },
    }),
  ]);

  assert.equal(oversized.error?.code, -32072);
  assert.equal(oversized.error?.data?.code, "HISTORY_RESPONSE_TOO_LARGE");
  assert.equal(oversized.error?.data?.retryable, false);
  assert.equal(peerHistory.result?.thread?.id, "small");
  assert.equal(controlRead.result?.ok, "config/read");
  assert.equal(paged.result?.thread?.id, "huge");
  assert.equal(paged.result?.initialTurnsPage?.data?.[0]?.id, "latest-turn");
  assert.equal(paged.result?.initialTurnsPage?.data?.[0]?.itemsView, "full");
  assert.equal(hostServiceCloses, 0, "oversized legacy history read must never close the shared control-plane reader");
  assert.ok(
    seenReads
      .filter((entry) => entry.method === "thread/read" || entry.method === "thread/turns/list")
      .every((entry) => entry.role === "opencraft-history-reader"),
  );
  assert.ok(seenReads.some((entry) => entry.method === "config/read" && entry.role === "opencraft-host-services"));
});
