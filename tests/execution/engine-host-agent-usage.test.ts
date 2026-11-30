import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import type { ExecutionEngineProvider } from "@opencraft/appserver-client";
import { startEngineHost } from "../../apps/local-agent-host/src/engine-host.js";

function createFakePiProvider(
  onRequest: (method: string, params: Record<string, unknown>) => void,
): ExecutionEngineProvider {
  return {
    id: "pi",
    label: "Pi",
    threadPrefix: "pi_",
    modelPrefix: "pi:",
    ownsThread: (threadId: string) => threadId.startsWith("pi_"),
    ownsModel: (model: string) => model.startsWith("pi:"),
    subscribe: () => () => {},
    disconnect: () => {},
    close: async () => {},
    async request(method: string, params: Record<string, unknown>) {
      onRequest(method, params);
      throw new Error(`Pi does not support ${method}`);
    },
  };
}

async function rpcCall(client: WebSocket, id: string, method: string, params: Record<string, unknown>) {
  const reply = once(client, "message");
  client.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  return JSON.parse(String((await reply)[0])) as {
    id?: string;
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
}

test("startEngineHost routes opencraft/agents/usage to legacy DSH even when threadId belongs to Pi", async (t) => {
  const legacyCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const piCalls: Array<{ method: string; params: Record<string, unknown> }> = [];

  const server = createServer();
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (peer) => {
    peer.on("message", (raw) => {
      const frame = JSON.parse(String(raw)) as { id?: string; method?: string; params?: Record<string, unknown> };
      if (frame.id === undefined) return;
      if (frame.method === "initialize") {
        peer.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: frame.id,
            result: { userAgent: "fixture-dsh", platformFamily: "unix", platformOs: "linux" },
          }),
        );
        return;
      }
      if (frame.method === "opencraft/agents/usage") {
        legacyCalls.push({ method: frame.method, params: frame.params ?? {} });
        peer.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: frame.id,
            result: { providers: [], conversation: null, readAt: 1 },
          }),
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const target = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;

  const host = await startEngineHost({
    providers: [createFakePiProvider((method, params) => piCalls.push({ method, params }))],
    defaultEngine: "pi",
    legacy: {
      id: "dsh",
      label: "DSH",
      start: async () => ({ websocketUrl: target, async close() {} }),
    },
  });
  const client = new WebSocket(host.websocketUrl);
  await once(client, "open");
  t.after(async () => {
    client.terminate();
    await host.close();
    for (const peer of sockets.clients) peer.terminate();
    await new Promise<void>((resolve) => sockets.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  await rpcCall(client, "init", "initialize", { clientInfo: { name: "test", version: "1.0.0" } });

  const piThreadReply = await rpcCall(client, "u1", "opencraft/agents/usage", {
    threadId: "pi_session_123",
    force: true,
  });
  assert.equal(piThreadReply.error, undefined);
  assert.deepEqual(piThreadReply.result, { providers: [], conversation: null, readAt: 1 });
  assert.deepEqual(piCalls, []);
  assert.deepEqual(legacyCalls[0], { method: "opencraft/agents/usage", params: { force: true } });

  const codexThreadReply = await rpcCall(client, "u2", "opencraft/agents/usage", {
    threadId: "codex_session_456",
    force: false,
  });
  assert.equal(codexThreadReply.error, undefined);
  assert.deepEqual(legacyCalls[1], {
    method: "opencraft/agents/usage",
    params: { threadId: "codex_session_456", force: false },
  });
});

test("startEngineHost returns -32601 for opencraft/agents/usage when no legacy host is enabled", async (t) => {
  const host = await startEngineHost({
    providers: [createFakePiProvider(() => {})],
    defaultEngine: "pi",
  });
  const client = new WebSocket(host.websocketUrl);
  await once(client, "open");
  t.after(async () => {
    client.terminate();
    await host.close();
  });

  await rpcCall(client, "init", "initialize", { clientInfo: { name: "test", version: "1.0.0" } });
  const reply = await rpcCall(client, "u1", "opencraft/agents/usage", {});
  assert.equal(reply.error?.code, -32601);
});
