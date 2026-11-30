import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { WebSocketServer, type WebSocket } from "ws";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import { attachGateway, BridgeHost, codexDeclaration } from "@opencraft/agent-bridge-host";
import { ModelPolicyStore } from "@opencraft/model-usage-policy";
import { ModelPolicyTransport, projectModelCatalog } from "@opencraft/model-usage-policy/transport";
import { createServerCodexBridgeHost } from "../../apps/opencraft-daemon/src/server-codex-bridge-host.js";
import { OpenCraftHostQueue } from "../../apps/opencraft-daemon/src/opencraft-host-queue.js";
import { localTestBackend } from "./fixtures/local-backend.js";

type Frame = Record<string, any>;

test("oversized orchestration history stays bounded and legacy queue receipts remain available", async (t) => {
  const root = await mkdtemp("/tmp/ocsb-regression-");
  const coreSock = join(root, "core.sock");
  const nativeSock = join(root, "native.sock");
  const bridgeToken = "private-bridge-token-00000000000000000000";
  const largeThread = "legacy-large-thread";
  const largeText = "x".repeat(256 * 1024);
  const largeTurns = Array.from({ length: 80 }, (_, index) => ({
    id: `large-old-${index}`,
    status: "completed",
    error: null,
    items: [
      {
        id: `large-u-${index}`,
        type: "userMessage",
        clientId: `large-${index}`,
        content: [{ type: "text", text: "old" }],
      },
      { id: `large-a-${index}`, type: "agentMessage", text: largeText, phase: "final_answer" },
    ],
  })).concat([
    {
      id: "large-latest",
      status: "completed",
      error: null,
      items: [
        { id: "large-latest-u", type: "userMessage", clientId: "latest", content: [{ type: "text", text: "finish" }] },
        { id: "large-latest-a", type: "agentMessage", text: "orchestration finished", phase: "final_answer" },
      ],
    },
  ]);
  const sessions = new Map<string, any>([
    [
      largeThread,
      {
        id: largeThread,
        cwd: root,
        archived: false,
        loaded: false,
        model: "gpt-test",
        reasoningEffort: "high",
        turns: largeTurns,
      },
    ],
  ]);
  let sequence = 0;
  let fullLargeReads = 0;
  const sockets = new Map<WebSocket, string>();
  const hostServiceCloses: string[] = [];
  const requests: Frame[] = [];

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
    if (req.url === "/accounts") {
      res.end(JSON.stringify({ accounts: [] }));
      return;
    }
    res.end(
      JSON.stringify({
        protocolVersion: 1,
        pid: process.pid,
        codexPid: process.pid,
        nativeSocket: nativeSock,
        executionIncarnation: "inc-1",
        accounts: [],
      }),
    );
  });

  const nativeHttp = createServer();
  const nativeWs = new WebSocketServer({ server: nativeHttp });
  const send = (socket: WebSocket, frame: Frame) => socket.send(JSON.stringify(frame));
  nativeWs.on("connection", (socket) => {
    sockets.set(socket, "connecting");
    socket.on("close", () => {
      if (sockets.get(socket) === "opencraft-host-services") hostServiceCloses.push("closed");
      sockets.delete(socket);
    });
    socket.on("message", async (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.method)
        requests.push({ method: frame.method, params: frame.params ?? {}, socketRole: sockets.get(socket) });
      if (frame.method === "initialize") {
        const name = String(frame.params?.clientInfo?.name ?? "unknown");
        sockets.set(socket, name);
        send(socket, {
          id: frame.id,
          result: {
            userAgent: "codex/0.167.2",
            codexHome: join(root, "native-home"),
            capabilities: { extensions: {} },
          },
        });
        return;
      }
      if (frame.method === "initialized") return;
      if (frame.method === "thread/start") {
        const id = `native-created-${++sequence}`;
        sessions.set(id, {
          id,
          cwd: String(frame.params?.cwd ?? root),
          archived: false,
          loaded: true,
          model: frame.params?.model ?? "gpt-test",
          reasoningEffort: "high",
          turns: [],
        });
        send(socket, {
          id: frame.id,
          result: {
            thread: { id, cwd: String(frame.params?.cwd ?? root), status: { type: "idle" }, turns: [] },
            cwd: String(frame.params?.cwd ?? root),
            model: "gpt-test",
            approvalPolicy: "never",
            sandbox: { type: "dangerFullAccess" },
          },
        });
        return;
      }
      if (frame.method === "thread/unsubscribe") {
        const current = sessions.get(frame.params.threadId);
        if (current) current.loaded = false;
        send(socket, { id: frame.id, result: {} });
        return;
      }
      if (frame.method === "thread/resume") {
        const current = sessions.get(frame.params.threadId);
        if (!current) return send(socket, { id: frame.id, error: { code: -32602, message: "Thread not found" } });
        current.loaded = true;
        send(socket, {
          id: frame.id,
          result: {
            thread: {
              ...current,
              status: { type: "idle" },
              turns: frame.params.excludeTurns === true ? [] : current.turns,
            },
            model: current.model,
            approvalPolicy: "never",
            sandbox: { type: "dangerFullAccess" },
          },
        });
        return;
      }
      if (frame.method === "thread/read") {
        const current = sessions.get(frame.params.threadId);
        if (!current) return send(socket, { id: frame.id, error: { code: -32602, message: "Thread not found" } });
        if (frame.params.includeTurns === true && frame.params.threadId === largeThread) {
          fullLargeReads++;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        send(socket, {
          id: frame.id,
          result: {
            thread: {
              id: current.id,
              cwd: current.cwd,
              path: join(root, `${current.id}.jsonl`),
              status: { type: current.loaded ? "idle" : "notLoaded" },
              model: current.model,
              reasoningEffort: current.reasoningEffort,
              turns: frame.params.includeTurns === true ? current.turns : [],
            },
          },
        });
        return;
      }
      if (frame.method === "thread/turns/list") {
        const current = sessions.get(frame.params.threadId);
        const ordered = frame.params.sortDirection === "desc" ? [...current.turns].reverse() : [...current.turns];
        const data = ordered.slice(0, frame.params.limit ?? 10).map((turn: any) => ({
          ...turn,
          items: frame.params.itemsView === "notLoaded" ? [] : turn.items,
          itemsView: frame.params.itemsView ?? "summary",
        }));
        send(socket, { id: frame.id, result: { data, nextCursor: null } });
        return;
      }
      if (frame.method === "thread/items/list") {
        const current = sessions.get(frame.params.threadId);
        let entries = current.turns.flatMap((turn: any) =>
          frame.params.turnId === undefined || frame.params.turnId === turn.id
            ? turn.items.map((item: any) => ({ turnId: turn.id, item }))
            : [],
        );
        if (frame.params.sortDirection === "desc") entries = entries.reverse();
        const offset = Number(frame.params.cursor ?? 0);
        const end = offset + Number(frame.params.limit ?? 10);
        send(socket, {
          id: frame.id,
          result: { data: entries.slice(offset, end), nextCursor: end < entries.length ? String(end) : null },
        });
        return;
      }
      if (frame.method === "turn/start") {
        const current = sessions.get(frame.params.threadId);
        if (!current?.loaded)
          return send(socket, { id: frame.id, error: { code: -32600, message: "Thread is not loaded" } });
        const turnId = `turn-created-${++sequence}`;
        const item = {
          id: `u-${sequence}`,
          type: "userMessage",
          clientId: frame.params.clientUserMessageId ?? null,
          content: frame.params.input ?? [],
        };
        const answer = { id: `a-${sequence}`, type: "agentMessage", text: "ack", phase: "final_answer" };
        current.turns.push({ id: turnId, status: "completed", error: null, items: [item, answer] });
        send(socket, { id: frame.id, result: { turn: { id: turnId, status: "inProgress" } } });
        queueMicrotask(() => {
          for (const client of nativeWs.clients) {
            client.send(
              JSON.stringify({ method: "turn/started", params: { threadId: current.id, turn: { id: turnId } } }),
            );
            client.send(
              JSON.stringify({
                method: "turn/completed",
                params: { threadId: current.id, turn: { id: turnId, status: "completed", error: null } },
              }),
            );
          }
        });
        return;
      }
      if (frame.method === "model/list") {
        send(socket, {
          id: frame.id,
          result: {
            data: [
              {
                id: "gpt-test",
                model: "gpt-test",
                isDefault: true,
                defaultReasoningEffort: "high",
                supportedReasoningEfforts: [{ reasoningEffort: "high" }, { reasoningEffort: "ultra" }],
              },
            ],
            nextCursor: null,
          },
        });
        return;
      }
      if (frame.method === "threadSection/list")
        return send(socket, { id: frame.id, result: { data: [], nextCursor: null } });
      if (frame.method === "thread/list") return send(socket, { id: frame.id, result: { data: [], nextCursor: null } });
      if (frame.method === "config/read") return send(socket, { id: frame.id, result: { config: {} } });
      send(socket, { id: frame.id, result: {} });
    });
  });

  await Promise.all([
    new Promise<void>((resolve) => coreHttp.listen(coreSock, resolve)),
    new Promise<void>((resolve) => nativeHttp.listen(nativeSock, resolve)),
  ]);

  const coreConfig = join(root, "core.json");
  await writeFile(coreConfig, JSON.stringify({ endpoint: coreSock, token: "core-token" }), { mode: 0o600 });
  const artifact = join(root, "codex-main.cjs");
  await build({
    entryPoints: [resolve("apps/agent-bridge-host/src/codex-main.ts")],
    outfile: artifact,
    bundle: true,
    platform: "node",
    format: "cjs",
  });
  const bridgeHost = await BridgeHost.open({
    path: join(root, "engine-host.sqlite"),
    policy: { id: "server-single-stack-regression", capacity: { cpuMillis: 16000, memoryBytes: 32 * 1024 ** 3 } },
    backend: localTestBackend(),
    executionCli: {
      async issue() {
        return { environment: { OPENCRAFT_THREAD_CLI: "fixture" }, async revoke() {} };
      },
    },
  });
  const attachment = await attachGateway(bridgeHost, bridgeToken);
  const generation = {
    id: "codex-1",
    artifact,
    digest: createHash("sha256")
      .update(await readFile(artifact))
      .digest("hex"),
    provider: codexDeclaration,
    launch: { command: [process.execPath, artifact, coreConfig], cwd: root, env: {} },
  };
  await bridgeHost.add(generation);
  await bridgeHost.activate("codex-1", "");

  const codexDirectory = join(root, "codex");
  const legacyRequest = "legacy-collaboration-request";
  const seeded = new OpenCraftHostQueue(codexDirectory, undefined, { recoverPending: false });
  const seededRow = seeded.add(largeThread, `actor-input:${legacyRequest}`, [
    { type: "text", text: "legacy actor input" },
  ]);
  assert.equal(seeded.claim(largeThread, seededRow.id, "large-latest")?.state, "dispatching");
  assert.equal(seeded.settle(largeThread, seededRow.id, "unknown", "steer-delivery-unconfirmed", "large-latest"), true);
  seeded.close();

  const host = createServerCodexBridgeHost({
    coreEndpoint: coreSock,
    coreAuthToken: "core-token",
    bridge: {
      url: attachment.url,
      token: bridgeToken,
      serverId: "server:test:codex",
      inboxPath: join(root, "gateway-inbox.sqlite"),
    },
    admission: {
      admit: async (threadId, inputId) => ({
        serverId: "server:test:codex",
        threadId,
        execution: { inputId, executionId: `exec:${inputId}` },
      }),
      sign: (value) => JSON.stringify(value),
      started: () => {},
    },
    codexDataDirectory: codexDirectory,
    artifactDirectory: join(root, "artifacts"),
  });
  const policyPath = join(root, "model-usage-policy.sqlite");
  const policy = new ModelPolicyStore(policyPath);
  policy.write(0, [{ engine: "codex", effort: "ultra" }], "test-admin");
  policy.close();
  const transport = new ModelPolicyTransport(host, policyPath, "codex", async (...args) =>
    projectModelCatalog(...args),
  );

  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
    originalWarn(...args);
  };
  t.after(async () => {
    console.warn = originalWarn;
    await transport.close();
    if (attachment.server.listening) await attachment.close();
    await bridgeHost.close();
    for (const client of nativeWs.clients) client.terminate();
    nativeWs.close();
    await Promise.all([
      new Promise<void>((resolve) => nativeHttp.close(() => resolve())),
      new Promise<void>((resolve) => coreHttp.close(() => resolve())),
    ]);
    await rm(root, { recursive: true, force: true });
  });

  await transport.connect();
  const replies = new Map<string, Frame>();
  transport.subscribeMessage((raw) => {
    const frame = JSON.parse(raw);
    if (frame.id !== undefined && frame.method === undefined) replies.set(String(frame.id), frame);
  });
  const rpc = async (id: string, method: string, params: Frame, context: any = { sender: null }) => {
    await transport.sendWithContext(
      JSON.stringify({ jsonrpc: "2.0", id, method, params, [LOGICAL_CLIENT_FIELD]: "web-1" }),
      context,
    );
    for (let attempt = 0; attempt < 400; attempt++) {
      const reply = replies.get(id);
      if (reply) {
        replies.delete(id);
        if (reply.error) throw Object.assign(new Error(reply.error.message), reply.error);
        return reply.result;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timeout waiting for ${method}`);
  };

  await rpc("initialize", "initialize", { clientInfo: { name: "regression", version: "1" }, capabilities: {} });
  const started = await rpc("start", "thread/start", { cwd: root, model: "gpt-test" });
  const bridgeThread = started.thread.id;

  const operationId = "oversized-status-operation";
  const orchestrationContext = {
    sender: null,
    orchestrationOperationId: operationId,
    orchestrationCanAdmit: () => true,
  };
  const operations = await Promise.allSettled([
    rpc("orch-status", "opencraft/orchestration/status", { operationId, threadId: largeThread }, orchestrationContext),
    rpc("turn", "turn/start", {
      threadId: bridgeThread,
      clientUserMessageId: "msg-policy",
      input: [{ type: "text", text: "hello" }],
    }),
    rpc("pins", "opencraft/thread-pins/list", {}),
    rpc("models", "model/list", {}),
    rpc(
      "legacy-receipt",
      "thread/queue/collaborationReceipt",
      { threadId: largeThread, includeCompletion: true },
      {
        sender: null,
        collaborationRequestId: legacyRequest,
      },
    ),
  ]);

  const failures = operations.filter((result) => result.status === "rejected");
  assert.deepEqual(
    failures,
    [],
    operations.map((result) => (result.status === "rejected" ? result.reason : "fulfilled")).join("\n"),
  );
  const [status, , , , receipt] = operations.map((result) => (result.status === "fulfilled" ? result.value : null));
  assert.equal(status.state, "completed");
  assert.equal(status.summary, "orchestration finished");
  assert.equal(receipt.receipt.state, "unknown");
  assert.equal(receipt.receipt.targetTurnId, "large-latest");

  assert.equal(fullLargeReads, 0, "orchestration status must not pull the complete oversized transcript");
  assert.equal(hostServiceCloses.length, 0, "the shared host-services native connection must stay open");
  assert.equal(warnings.filter((line) => line.includes("thread-pins-failed")).length, 0);
  assert.equal(
    operations.filter((result) => result.status === "rejected" && result.reason?.code === -32043).length,
    0,
    "no policy probe may report a transport failure as model_usage_restricted",
  );
  assert.equal(
    requests
      .filter((request) => request.method === "thread/read" && request.params.threadId === largeThread)
      .every((request) => request.params.includeTurns === false),
    true,
  );
});
