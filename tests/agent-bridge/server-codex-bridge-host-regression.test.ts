import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { build } from "esbuild";
import { WebSocketServer, type WebSocket } from "ws";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import { serveFetchHttpExchange } from "@opencraft/http-exchange/fetch";
import { attachGateway, BridgeHost, codexDeclaration } from "@opencraft/agent-bridge-host";
import { InterruptedTurnRecovery } from "@opencraft/host-recovery";
import { TranscriptReadCache } from "@opencraft/native-history-node";
import { AppHostServer } from "@opencraft/app-host-server";
import { createConversationExecution } from "@opencraft/access-control/conversation-execution";
import { JsonRpcAppServerClient } from "@opencraft/appserver-client";
import { createCordisThreadSessionRuntime } from "@opencraft/appserver-session";
import { MemoryTransport } from "@opencraft/appserver-transport-memory";
import { encodeJsonRpcMessage, isJsonRpcRequest, parseJsonRpcMessage } from "@opencraft/appserver-protocol";
import { ModelPolicyStore } from "@opencraft/model-usage-policy";
import { ModelPolicyTransport, projectModelCatalog } from "@opencraft/model-usage-policy/transport";
import { createServerCodexBridgeHost } from "../../apps/opencraft-daemon/src/server-codex-bridge-host.js";
import { OpenCraftHostQueue } from "../../apps/opencraft-daemon/src/opencraft-host-queue.js";
import { OpenCraftHostStateDatabase } from "../../apps/opencraft-daemon/src/opencraft-host-state-database.js";
import { OpenCraftMessageSenders } from "../../apps/opencraft-daemon/src/opencraft-message-senders.js";
import type { CodexRuntimeEndpoints } from "../../apps/opencraft-daemon/src/codex-native-core-transport.js";
import { openPlatformMaintenance } from "../../apps/headless-server/src/platform-maintenance-routing.mjs";
import { ThreadAccessStore } from "@opencraft/access-control/thread-access";
import { createProjectAutomations } from "../../apps/headless-server/src/project-automations.mjs";
import { ActorAccess } from "../../packages/access-control/src/actor-access.js";
import { ActorStore } from "../../packages/access-control/src/actors.js";
import type { Automation, AutomationRun } from "../../packages/access-control/src/automation.js";
import type { AutomationDelivery } from "../../packages/access-control/src/automation-ledger.js";
import { Collaboration, CollaborationHttpApi } from "../../packages/access-control/src/collaboration.js";
import { OrchestrationRuntimeWorker } from "../../packages/access-control/src/orchestration-runtime-store.js";
import { ThreadOrchestrationBroker } from "../../packages/access-control/src/thread-orchestration-broker.js";
import { openServerDatabase } from "../../packages/storage-node/src/server/index.js";
import { createThreadParticipantsMetadata } from "../../plugins/thread-participants/src/server.js";
import { localTestBackend } from "./fixtures/local-backend.js";

type Frame = Record<string, any>;

let sharedBridgeArtifact: { dir: string; path: string; digest: string } | undefined;
async function ensureCodexBridgeArtifact() {
  if (sharedBridgeArtifact) return sharedBridgeArtifact;
  const dir = await mkdtemp("/tmp/ocsb-artifact-");
  const path = join(dir, "codex-main.cjs");
  await build({
    entryPoints: [resolve("apps/agent-bridge-host/src/codex-main.ts")],
    outfile: path,
    bundle: true,
    platform: "node",
    format: "cjs",
  });
  const digest = createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
  sharedBridgeArtifact = { dir, path, digest };
  return sharedBridgeArtifact;
}

test.after(async () => {
  if (sharedBridgeArtifact) {
    await rm(sharedBridgeArtifact.dir, { recursive: true, force: true });
    sharedBridgeArtifact = undefined;
  }
});

interface RegressionFixtureOptions {
  readonly separateRuntimeSocket?: boolean;
  readonly automationSmoke?: Pick<Parameters<typeof createServerCodexBridgeHost>[0], "prepareReleaseSmokeModel" | "recordAutomationSmoke">;
  readonly createThreadMetadata?: Parameters<typeof createServerCodexBridgeHost>[0]["createThreadMetadata"];
  readonly seed?: (codexDirectory: string, root: string) => void | Promise<void>;
  readonly collaborationInput?: Parameters<typeof createServerCodexBridgeHost>[0]["collaborationInput"];
  readonly holdNativeTurn?: (frame: Frame) => boolean;
  readonly extraSessions?: (root: string) => Array<[string, Frame]>;
  readonly onTurnsList?: (frame: Frame, session: Frame) => Frame | undefined | Promise<Frame | undefined>;
  readonly onItemsList?: (frame: Frame, session: Frame) => Frame | undefined;
}

async function createRegressionFixture(t: test.TestContext, options: RegressionFixtureOptions = {}) {
  const root = await mkdtemp("/tmp/ocsb-regression-");
  const coreSock = join(root, "core.sock");
  const runtimeControlSock = join(root, "runtime-control.sock");
  const nativeSock = join(root, "native.sock");
  const wrongNativeSock = join(root, "wrong-native.sock");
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
        { id: "large-latest-tool", type: "commandExecution", aggregatedOutput: "tool-noise" },
        { id: "large-latest-a1", type: "agentMessage", text: "first segment", phase: "commentary" },
        { id: "large-latest-a2", type: "agentMessage", text: "orchestration finished", phase: "final_answer" },
      ],
    },
  ]);

  const sessions = new Map<string, Frame>([
    [
      largeThread,
      {
        id: largeThread,
        cwd: root,
        archived: false,
        loaded: false,
        status: { type: "notLoaded" },
        model: "gpt-test",
        reasoningEffort: "high",
        turns: largeTurns,
      },
    ],
    ...(options.extraSessions?.(root) ?? []),
  ]);

  let sequence = 0;
  let fullLargeReads = 0;
  let wrongNativeConnections = 0;
  let fenceCalls = 0;
  let fenceTripped = false;
  let runtimeHealthCalls = 0;
  const sockets = new Map<WebSocket, string>();
  const hostServiceCloses: string[] = [];
  const requests: Frame[] = [];

  const healthPayload = (socketPath: string) =>
    JSON.stringify({
      protocolVersion: 1,
      pid: process.pid,
      codexPid: process.pid,
      nativeSocket: socketPath,
      executionIncarnation: "inc-1",
      accounts: [],
    });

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
    res.end(healthPayload(options.separateRuntimeSocket ? wrongNativeSock : nativeSock));
  });

  const extraServers: Server[] = [];
  let coreRuntime: CodexRuntimeEndpoints | undefined;
  let wrongNativeWs: WebSocketServer | undefined;
  if (options.separateRuntimeSocket) {
    const runtimeControlHttp = createServer((req, res) => {
      if (req.headers.authorization !== "Bearer runtime-secret") {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      runtimeHealthCalls++;
      res.setHeader("content-type", "application/json");
      // Runtime control returns the in-container path; coreRuntime.nativeSocket overrides it.
      res.end(healthPayload(wrongNativeSock));
    });
    const wrongNativeHttp = createServer();
    wrongNativeWs = new WebSocketServer({ server: wrongNativeHttp });
    wrongNativeWs.on("connection", (socket) => {
      wrongNativeConnections++;
      socket.terminate();
    });
    await Promise.all([
      new Promise<void>((resolve) => runtimeControlHttp.listen(runtimeControlSock, resolve)),
      new Promise<void>((resolve) => wrongNativeHttp.listen(wrongNativeSock, resolve)),
    ]);
    extraServers.push(runtimeControlHttp, wrongNativeHttp);
    coreRuntime = {
      endpoint: runtimeControlSock,
      token: async () => "runtime-secret",
      nativeSocket: nativeSock,
      fence: async (operation) => {
        fenceCalls++;
        if (fenceTripped) throw new Error("Workspace incarnation changed");
        return operation();
      },
    };
  }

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
          status: { type: "idle" },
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
        if (current) {
          current.loaded = false;
          current.status = { type: "notLoaded" };
        }
        send(socket, { id: frame.id, result: {} });
        return;
      }
      if (frame.method === "thread/resume") {
        const current = sessions.get(frame.params.threadId);
        if (!current) return send(socket, { id: frame.id, error: { code: -32602, message: "Thread not found" } });
        current.loaded = true;
        current.status = { type: "idle" };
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
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        send(socket, {
          id: frame.id,
          result: {
            thread: {
              id: current.id,
              cwd: current.cwd,
              path: current.path ?? join(root, `${current.id}.jsonl`),
              status: current.status ?? { type: current.loaded ? "idle" : "notLoaded" },
              model: current.model,
              reasoningEffort: current.reasoningEffort,
              ...(typeof current.archived === "boolean" ? { archived: current.archived } : {}),
              turns: frame.params.includeTurns === true ? current.turns : [],
            },
          },
        });
        return;
      }
      if (frame.method === "thread/archive" || frame.method === "thread/unarchive") {
        const current = sessions.get(frame.params.threadId);
        if (!current) return send(socket, { id: frame.id, error: { code: -32602, message: "Thread not found" } });
        current.archived = frame.method === "thread/archive";
        send(socket, { id: frame.id, result: {} });
        for (const client of nativeWs.clients)
          send(client, { method: current.archived ? "thread/archived" : "thread/unarchived", params: { threadId: current.id } });
        return;
      }
      if (frame.method === "thread/turns/list") {
        const current = sessions.get(frame.params.threadId);
        if (!current) return send(socket, { id: frame.id, error: { code: -32602, message: "Thread not found" } });
        const custom = await options.onTurnsList?.(frame, current);
        if (custom) return send(socket, { id: frame.id, ...custom });
        const ordered = frame.params.sortDirection === "desc" ? [...current.turns].reverse() : [...current.turns];
        const offset = Number(frame.params.cursor ?? 0);
        const limit = Number(frame.params.limit ?? 10);
        const end = offset + limit;
        const data = ordered.slice(offset, end).map((turn: any) => {
          // Real native summary returns partial items (not the complete final assistant answer).
          const items =
            frame.params.itemsView === "notLoaded"
              ? []
              : frame.params.itemsView === "summary"
                ? turn.items.filter((item: any) => item.type === "userMessage").slice(0, 1)
                : turn.items;
          return {
            ...turn,
            items,
            itemsView: frame.params.itemsView ?? "summary",
          };
        });
        send(socket, { id: frame.id, result: { data, nextCursor: end < ordered.length ? String(end) : null } });
        return;
      }
      if (frame.method === "thread/items/list") {
        const current = sessions.get(frame.params.threadId);
        if (!current) return send(socket, { id: frame.id, error: { code: -32602, message: "Thread not found" } });
        const custom = options.onItemsList?.(frame, current);
        if (custom) {
          send(socket, { id: frame.id, ...custom });
          return;
        }
        let entries = current.turns.flatMap((turn: any) =>
          frame.params.turnId === undefined || frame.params.turnId === turn.id
            ? turn.items.map((item: any) => ({ turnId: turn.id, item }))
            : [],
        );
        if (frame.params.sortDirection === "desc") entries = entries.reverse();
        const offset = Number(frame.params.cursor ?? 0);
        const limit = Number(frame.params.limit ?? 10);
        const end = offset + limit;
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
        const held = options.holdNativeTurn?.(frame) === true;
        current.turns.push({ id: turnId, status: held ? "inProgress" : "completed", error: null,
          items: held ? [item] : [item, answer] });
        if (current.path) await appendFile(current.path, JSON.stringify({ type: "turn_context", payload: { turn_id: turnId } }) + "\n");
        send(socket, { id: frame.id, result: { turn: { id: turnId, status: "inProgress" } } });
        queueMicrotask(() => {
          for (const client of nativeWs.clients) {
            client.send(
              JSON.stringify({ method: "turn/started", params: { threadId: current.id, turn: { id: turnId } } }),
            );
            if (held) continue;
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
      if (frame.method === "turn/interrupt" && options.holdNativeTurn) {
        const current = sessions.get(frame.params.threadId);
        const turn = current?.turns.find((candidate: Frame) => candidate.id === frame.params.turnId);
        if (turn?.status !== "inProgress")
          return send(socket, { id: frame.id, error: { code: -32600, message: "Turn is not active" } });
        turn.status = "interrupted";
        send(socket, { id: frame.id, result: {} });
        for (const client of nativeWs.clients)
          send(client, { method: "turn/completed", params: { threadId: current!.id, turn } });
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
  await writeFile(
    coreConfig,
    JSON.stringify({
      endpoint: coreSock,
      token: "core-token",
      ...(options.separateRuntimeSocket ? { nativeSocket: nativeSock } : {}),
    }),
    { mode: 0o600 },
  );
  const artifact = await ensureCodexBridgeArtifact();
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
    artifact: artifact.path,
    digest: artifact.digest,
    provider: codexDeclaration,
    launch: { command: [process.execPath, artifact.path, coreConfig], cwd: root, env: {} },
  };
  await bridgeHost.add(generation);
  await bridgeHost.activate("codex-1", "");

  const codexDirectory = join(root, "codex");
  await mkdir(codexDirectory, { recursive: true });
  await options.seed?.(codexDirectory, root);

  const host = createServerCodexBridgeHost({
    coreEndpoint: coreSock,
    coreAuthToken: "core-token",
    ...(coreRuntime ? { coreRuntime } : {}),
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
    collaborationInput: options.collaborationInput,
    ...options.automationSmoke,
    ...(options.createThreadMetadata ? { createThreadMetadata: options.createThreadMetadata } : {}),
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
    if (wrongNativeWs) {
      for (const client of wrongNativeWs.clients) client.terminate();
      wrongNativeWs.close();
    }
    await Promise.all([
      new Promise<void>((resolve) => nativeHttp.close(() => resolve())),
      new Promise<void>((resolve) => coreHttp.close(() => resolve())),
      ...extraServers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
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

  return {
    root,
    largeThread,
    host,
    sessions,
    requests,
    warnings,
    hostServiceCloses,
    transport,
    rpc,
    nativeWs,
    sockets,
    get fullLargeReads() {
      return fullLargeReads;
    },
    get wrongNativeConnections() {
      return wrongNativeConnections;
    },
    get fenceCalls() {
      return fenceCalls;
    },
    get runtimeHealthCalls() {
      return runtimeHealthCalls;
    },
    tripFence() {
      fenceTripped = true;
      for (const [ws, role] of sockets) {
        if (role === "opencraft-history-reader") ws.terminate();
      }
    },
  };
}

test("the split Codex host records native shell policy only for the exact release-smoke input", async (t) => {
  const observed: unknown[] = [];
  const f = await createRegressionFixture(t, {
    automationSmoke: {
      async prepareReleaseSmokeModel(_threadId: string, _nativeId: string, inputId: string) {
        return inputId === "fixture-input" ? { created: true, async retire() {} } : undefined;
      },
      recordAutomationSmoke(...observation: unknown[]) {
        observed.push(observation);
      },
    },
  });
  for (const inputId of ["regular-input", "fixture-input"]) {
    const { thread } = await f.rpc(inputId + "-thread", "thread/start", { cwd: f.root, model: "gpt-test" });
    const result = await f.rpc(inputId + "-turn", "turn/start", {
      threadId: thread.id,
      clientUserMessageId: inputId,
      input: [{ type: "text", text: "Inspect current workspace" }],
    });
    assert.ok(result.turn.id);
    assert.equal(Object.hasOwn(result, "opencraftShellCliSmoke"), false);
    if (inputId === "fixture-input") {
      assert.deepEqual(observed, [[thread.id, inputId, { launcher: true, connection: false, pathEntry: false }]]);
    } else {
      assert.deepEqual(observed, []);
    }
  }
});

test("historyReads obeys coreRuntime.nativeSocket and fence instead of account Core nativeSocket", async (t) => {
  const f = await createRegressionFixture(t, { separateRuntimeSocket: true });
  const operationId = "runtime-socket-op";
  const orchestrationContext = {
    sender: null,
    orchestrationOperationId: operationId,
    orchestrationCanAdmit: () => true,
  };

  const [status, inspect] = await Promise.all([
    f.rpc(
      "orch-status",
      "opencraft/orchestration/status",
      { operationId, threadId: f.largeThread },
      orchestrationContext,
    ),
    f.rpc(
      "orch-inspect",
      "opencraft/orchestration/inspect",
      { operationId, threadId: f.largeThread, limit: 1 },
      orchestrationContext,
    ),
    assert.rejects(f.rpc("legacy-full", "thread/read", { threadId: f.largeThread, includeTurns: true }), { code: -32072 }),
  ]);

  assert.equal(status.state, "completed");
  assert.equal(status.summary, "orchestration finished");
  assert.equal(inspect.entries.at(-1).text, "orchestration finished");
  assert.equal((await f.rpc("legacy-metadata", "thread/read", { threadId: f.largeThread, includeTurns: false })).thread.historyMode, "paginated");
  assert.equal(
    f.wrongNativeConnections,
    0,
    "isolated history reads must dial coreRuntime.nativeSocket, never account Core's socket",
  );
  assert.ok(f.fenceCalls >= 2, "both shared reader and isolated history reads must execute through coreRuntime.fence");
  assert.ok(f.runtimeHealthCalls >= 2);
  assert.equal(f.hostServiceCloses.length, 0);

  // When the workspace incarnation fence trips after old listener sockets close,
  // the replacement isolated slot re-checks coreRuntime.fence and fails closed without dialling.
  const fenceBefore = f.fenceCalls;
  const readsBefore = f.requests.length;
  f.tripFence();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await assert.rejects(
    f.rpc("fenced-read", "thread/read", { threadId: f.largeThread, includeTurns: false }),
    (error: any) => error.code === -32073,
  );
  assert.ok(f.fenceCalls > fenceBefore, "replacement isolated slot must re-check coreRuntime.fence");
  assert.equal(f.requests.length, readsBefore, "a tripped fence must fail before sending any native read");
  assert.equal(f.wrongNativeConnections, 0);
  assert.equal(f.hostServiceCloses.length, 0);
});

test("oversized legacy history reads stay isolated from control plane and real model policy denials remain -32043", async (t) => {
  const f = await createRegressionFixture(t);
  const started = await f.rpc("start", "thread/start", { cwd: f.root, model: "gpt-test" });
  const bridgeThread = started.thread.id;
  const operationId = "oversized-status-operation";
  const orchestrationContext = {
    sender: null,
    orchestrationOperationId: operationId,
    orchestrationCanAdmit: () => true,
  };

  const operations = await Promise.allSettled([
    f.rpc(
      "orch-status",
      "opencraft/orchestration/status",
      { operationId, threadId: f.largeThread },
      orchestrationContext,
    ),
    f.rpc(
      "orch-inspect",
      "opencraft/orchestration/inspect",
      { operationId, threadId: f.largeThread, limit: 1 },
      orchestrationContext,
    ),
    f.rpc("legacy-full-read", "thread/read", { threadId: f.largeThread, includeTurns: true }),
    f.rpc("legacy-paged-read", "thread/read", {
      threadId: f.largeThread,
      includeTurns: false,
      initialTurnsPage: { limit: 1, sortDirection: "desc", itemsView: "full" },
    }),
    f.rpc("turn", "turn/start", {
      threadId: bridgeThread,
      clientUserMessageId: "msg-policy-ok",
      input: [{ type: "text", text: "hello" }],
    }),
    f.rpc("pins", "opencraft/thread-pins/list", {}),
    f.rpc("models", "model/list", {}),
  ]);

  assert.equal(operations[2].status, "rejected");
  if (operations[2].status === "rejected") assert.equal(operations[2].reason.code, -32072);
  assert.ok(operations.every((result, index) => index === 2 || result.status === "fulfilled"),
    "the rejected unpaged response must not affect pages, execution or control RPCs");
  const [status, inspect, , pagedRead] = operations.map((result) =>
    result.status === "fulfilled" ? result.value : null,
  );
  assert.equal(status.state, "completed");
  assert.equal(status.summary, "orchestration finished");
  assert.equal(inspect.entries.at(-1).text, "orchestration finished");
  assert.equal(pagedRead.initialTurnsPage.data.length, 1);
  assert.equal(pagedRead.initialTurnsPage.data[0].id, "large-latest");
  assert.equal(
    f.fullLargeReads,
    0,
    "explicit full history must assemble bounded pages without requesting a whole native transcript",
  );
  assert.equal(
    f.requests
      .filter((request) => request.method === "thread/read" && request.params.includeTurns === true)
      .every((request) => request.socketRole === "opencraft-history-reader"),
    true,
    "legacy full transcript reads must run on the isolated history reader, never opencraft-host-services",
  );
  assert.equal(
    f.requests.some(
      (request) =>
        request.method === "thread/turns/list" &&
        request.params.threadId === f.largeThread &&
        request.params.itemsView === "summary",
    ),
    false,
    "orchestration reads must not depend on incomplete itemsView:summary",
  );
  assert.equal(f.hostServiceCloses.length, 0, "the shared host-services native connection must stay open");
  assert.equal(f.warnings.filter((line) => line.includes("thread-pins-failed")).length, 0);

  // Real model policy restrictions must continue returning -32043 without dispatching turn/start.
  const turnsBefore = f.requests.filter((request) => request.method === "turn/start").length;
  await assert.rejects(
    f.rpc("turn-denied", "turn/start", {
      threadId: bridgeThread,
      effort: "ultra",
      clientUserMessageId: "msg-policy-denied",
      input: [{ type: "text", text: "blocked" }],
    }),
    (error: any) => error.code === -32043 && error.data?.code === "model_usage_restricted",
  );
  assert.equal(
    f.requests.filter((request) => request.method === "turn/start").length,
    turnsBefore,
    "restricted turn/start must not be forwarded to native",
  );

  // Bridge-owned thread status & inspect also use bounded notLoaded + items/list path and return summary.
  const bridgeStatus = await f.rpc(
    "bridge-orch-status",
    "opencraft/orchestration/status",
    { operationId, threadId: bridgeThread },
    orchestrationContext,
  );
  const bridgeInspect = await f.rpc(
    "bridge-orch-inspect",
    "opencraft/orchestration/inspect",
    { operationId, threadId: bridgeThread, limit: 1 },
    orchestrationContext,
  );
  assert.equal(bridgeStatus.state, "completed");
  assert.equal(bridgeStatus.summary, "ack");
  assert.equal(bridgeInspect.entries.at(-1).text, "ack");
});

test("legacy collaborationReceipt returns null without row, enforces admission, and runs bounded isolated completion", async (t) => {
  const legacyUnknownRequest = "legacy-unknown-request";
  const legacyDeliveredRequest = "legacy-delivered-request";
  const legacyTooOldRequest = "legacy-too-old-request";
  const pagedTurnThread = "legacy-paged-completion-thread";
  const deepTurns = Array.from({ length: 550 }, (_, index) => ({
    id: `old-turn-${index}`,
    status: "completed",
    error: null,
    items: [],
  }));
  const multiPageItems = Array.from({ length: 105 }, (_, index) =>
    index === 0
      ? { id: "mp-a-0", type: "agentMessage", text: "page-1-answer", phase: "commentary" }
      : index === 104
        ? { id: "mp-a-104", type: "agentMessage", text: "page-2-answer", phase: "final_answer" }
        : { id: `mp-tool-${index}`, type: "commandExecution", aggregatedOutput: `step-${index}` },
  );

  const f = await createRegressionFixture(t, {
    extraSessions: (root) => [
      [
        pagedTurnThread,
        {
          id: pagedTurnThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          model: "gpt-test",
          reasoningEffort: "high",
          turns: [
            ...deepTurns,
            {
              id: "multi-page-turn",
              status: "completed",
              error: null,
              items: multiPageItems,
            },
          ],
        },
      ],
    ],
    seed: (codexDirectory) => {
      const seeded = new OpenCraftHostQueue(codexDirectory, undefined, { recoverPending: false });
      const unknownRow = seeded.add("legacy-large-thread", `actor-input:${legacyUnknownRequest}`, [
        { type: "text", text: "legacy unknown input" },
      ]);
      assert.equal(seeded.claim("legacy-large-thread", unknownRow.id, "large-latest")?.state, "dispatching");
      assert.equal(
        seeded.settle("legacy-large-thread", unknownRow.id, "unknown", "steer-delivery-unconfirmed", "large-latest"),
        true,
      );

      const deliveredRow = seeded.add(pagedTurnThread, `actor-input:${legacyDeliveredRequest}`, [
        { type: "text", text: "legacy delivered input" },
      ]);
      assert.equal(seeded.claim(pagedTurnThread, deliveredRow.id, "multi-page-turn")?.state, "dispatching");
      assert.equal(seeded.settle(pagedTurnThread, deliveredRow.id, "delivered", null, "multi-page-turn"), true);

      const tooOldRow = seeded.add(pagedTurnThread, `actor-input:${legacyTooOldRequest}`, [
        { type: "text", text: "legacy very old input" },
      ]);
      assert.equal(seeded.claim(pagedTurnThread, tooOldRow.id, "old-turn-0")?.state, "dispatching");
      assert.equal(seeded.settle(pagedTurnThread, tooOldRow.id, "delivered", null, "old-turn-0"), true);
      seeded.close();
    },
  });

  // 1. Missing host queue row on unowned legacy thread (and legacy URI threadId) returns { receipt: null }.
  const noRow = await f.rpc(
    "receipt-no-row",
    "thread/queue/collaborationReceipt",
    { threadId: f.largeThread },
    { sender: null, collaborationRequestId: "fresh-first-handoff" },
  );
  assert.deepEqual(noRow, { receipt: null });

  const oldUriNoRow = await f.rpc(
    "receipt-old-uri",
    "thread/queue/collaborationReceipt",
    { threadId: "opencraft://conversation/legacy-old-1" },
    { sender: null, collaborationRequestId: "fresh-old-uri-handoff" },
  );
  assert.deepEqual(oldUriNoRow, { receipt: null });

  // 2. Missing collaborationRequestId must be rejected (-32600), not return null.
  await assert.rejects(
    f.rpc("receipt-untrusted", "thread/queue/collaborationReceipt", { threadId: f.largeThread }, { sender: null }),
    (error: any) => error.code === -32600,
  );

  // 3. Orphaned bridge:codex:* thread must still be refused rather than returning fabricated { receipt: null }.
  await assert.rejects(
    f.rpc(
      "receipt-orphan-bridge",
      "thread/queue/collaborationReceipt",
      { threadId: "bridge:codex:does-not-exist" },
      { sender: null, collaborationRequestId: "fresh-bridge-handoff" },
    ),
    /retained owner|refused/u,
  );

  // 4. Bridge-owned thread forwards to bridge queue (returning null when absent).
  const started = await f.rpc("start-bridge", "thread/start", { cwd: f.root, model: "gpt-test" });
  const bridgeNoRow = await f.rpc(
    "receipt-bridge-no-row",
    "thread/queue/collaborationReceipt",
    { threadId: started.thread.id },
    { sender: null, collaborationRequestId: "fresh-bridge-row" },
  );
  assert.deepEqual(bridgeNoRow, { receipt: null });

  // 5. Unknown legacy row returns unknown state with pending completion.
  const unknownReceipt = await f.rpc(
    "receipt-unknown",
    "thread/queue/collaborationReceipt",
    { threadId: f.largeThread, includeCompletion: true },
    { sender: null, collaborationRequestId: legacyUnknownRequest },
  );
  assert.equal(unknownReceipt.receipt.state, "unknown");
  assert.equal(unknownReceipt.receipt.targetTurnId, "large-latest");
  assert.equal(unknownReceipt.receipt.completion.status, "unknown");
  assert.equal(unknownReceipt.receipt.completion.unavailable, undefined);

  // 6. Delivered legacy row actually executes readTurn + multi-page readItems on isolated history reader.
  const reqStart = f.requests.length;
  const deliveredReceipt = await f.rpc(
    "receipt-delivered",
    "thread/queue/collaborationReceipt",
    { threadId: pagedTurnThread, includeCompletion: true },
    { sender: null, collaborationRequestId: legacyDeliveredRequest },
  );
  const completionRequests = f.requests.slice(reqStart);
  assert.equal(deliveredReceipt.receipt.state, "delivered");
  assert.equal(deliveredReceipt.receipt.targetTurnId, "multi-page-turn");
  assert.deepEqual(deliveredReceipt.receipt.completion, {
    version: 1,
    turnId: "multi-page-turn",
    status: "completed",
    text: "page-1-answer\npage-2-answer",
    truncated: false,
  });
  const turnLists = completionRequests.filter((request) => request.method === "thread/turns/list");
  const itemLists = completionRequests.filter((request) => request.method === "thread/items/list");
  assert.equal(turnLists.length, 1);
  assert.equal(turnLists[0]!.socketRole, "opencraft-history-reader");
  assert.equal(turnLists[0]!.params.itemsView, "notLoaded");
  assert.equal(itemLists.length, 2, "must paginate across multiple thread/items/list pages");
  assert.ok(itemLists.every((request) => request.socketRole === "opencraft-history-reader"));

  // 7. Turn beyond the 5-page bounded lookup stops at 5 pages and reports unavailable without full read.
  const oldStart = f.requests.length;
  const tooOldReceipt = await f.rpc(
    "receipt-too-old",
    "thread/queue/collaborationReceipt",
    { threadId: pagedTurnThread, includeCompletion: true },
    { sender: null, collaborationRequestId: legacyTooOldRequest },
  );
  const oldRequests = f.requests.slice(oldStart);
  assert.equal(tooOldReceipt.receipt.completion.unavailable, true);
  assert.equal(tooOldReceipt.receipt.completion.status, "unknown");
  assert.equal(
    oldRequests.filter((request) => request.method === "thread/turns/list").length,
    5,
    "completion turn lookup must be bounded to 5 pages",
  );
  assert.equal(oldRequests.filter((request) => request.method === "thread/read").length, 0);
  assert.equal(f.hostServiceCloses.length, 0);
});

test("revocation after the Actor handoff claim settles the caller receipt without native delivery", async (t) => {
  let collaboration: Collaboration;
  let revoke: (inputId: string) => void;
  const f = await createRegressionFixture(t, {
    collaborationInput: {
      mode: id => { revoke(id); return collaboration.inputMode(id); },
      authorize: (thread, id, mode, turn) => collaboration.authorizeInput(thread, id, mode, turn),
    },
  });
  const host = new AppHostServer({
    physicalHostLifetime: "server", logicalClientRouting: true, createTransport: () => f.transport,
  });
  const actors = new ActorStore(join(f.root, "actors.sqlite"));
  const sender = actors.createSession("sender", "operator");
  const target = actors.createSession("target", "operator");
  const credential = actors.issueCredential(sender.id, Date.now() + 60_000, "operator");
  const context = actors.authenticateSession(credential.token)!;
  const execution = createConversationExecution(() => host, { serverId: "server:test:codex", hostId: "local-codex" });
  collaboration = new Collaboration(join(f.root, "collaboration.sqlite"), actors, execution);
  t.after(async () => { await collaboration.close(); await host.close(); actors.close(); });
  const { thread } = await f.rpc("actor-thread", "thread/start", { cwd: f.root, model: "gpt-test" });
  actors.setGrant(sender.id, target.id, "message.send", true, "operator");
  actors.setGrant(sender.id, target.id, "execution.queue", true, "operator");
  await collaboration.bind(target.id, thread.id, 0, () => {});
  const sent = collaboration.send(context, {
    targetActorId: target.id, content: "Do not deliver", idempotencyKey: "revoke-at-claim", execution: { mode: "queue" },
  });
  const requestId = sent.requestId!;
  let attempts = 0;
  revoke = inputId => {
    assert.equal(inputId, "actor-input:" + requestId);
    assert.equal(collaboration.getRequest(context, requestId).state, "transferring");
    attempts++;
    actors.setGrant(sender.id, target.id, "execution.queue", false, "operator");
  };

  await collaboration.pump();
  await collaboration.pump();
  const receipt = collaboration.getRequest(context, requestId);
  assert.equal(receipt.state, "rejected");
  assert.equal(receipt.reason, "authorization_changed_after_claim");
  assert.equal(receipt.queue_id, null);
  assert.equal(receipt.turn_id, null);
  assert.equal(attempts, 1);
  assert.deepEqual((await f.rpc("queue-after-revocation", "thread/queue/list", { threadId: thread.id })).data, []);
  assert.ok(!f.requests.some(frame => frame.method === "turn/start" || frame.method === "turn/steer"));
});

test("an injected one-off automation settles after its Codex turn is interrupted and archived", async (t) => {
  let collaboration: Collaboration;
  const f = await createRegressionFixture(t, {
    holdNativeTurn: frame => String(frame.params.clientUserMessageId).startsWith("actor-input:"),
    collaborationInput: {
      mode: id => collaboration.inputMode(id),
      authorize: (threadId, id, mode, expectedTurnId) => collaboration.authorizeInput(threadId, id, mode, expectedTurnId),
    },
  });
  const root = await mkdtemp("/tmp/ocsb-automation-");
  const owner = await openServerDatabase(root);
  const actors = new ActorStore(owner);
  const worker = new OrchestrationRuntimeWorker(join(root, "opencraft-server.sqlite"));
  await worker.start();
  const principal = { provider: "local", subject: "owner", displayName: "Owner", expiresAt: Date.now() + 60_000 };
  const access = new ActorAccess(actors, {
    authenticateHuman: request => request.headers.cookie === "human=fixture" ? principal : null,
    admitted: () => true, administrator: () => false,
  });
  const { thread } = await f.rpc("automation-thread", "thread/start", { cwd: f.root, model: "gpt-test" });
  const ref = { serverId: "server:test:codex", threadId: thread.id as string };
  let sequence = 0;
  const nativeRpc = (method: string, params: Frame, requestId?: string) => f.rpc(
    `automation-${sequence++}`, method, { threadId: ref.threadId, ...params },
    { sender: null, ...(requestId ? { collaborationRequestId: requestId } : {}) },
  );
  collaboration = new Collaboration(owner, actors, {
    serverId: ref.serverId, hostId: "local-codex",
    directory: () => ({ instanceId: "test", servers: [{ serverId: ref.serverId, label: "Codex", engine: "codex",
      connectionState: "ready", capabilities: { metadata: true, read: true, boundedRead: true, queue: true, steer: true } }] }),
    async validate() {},
    async currentTurn() { return null; },
    async metadata() { return { ref, projectId: null, cwd: f.root, runtime: "idle", currentTurnId: null,
      recovery: null, attention: null, observedAt: Date.now() }; },
    async add(_binding, requestId, input) {
      const { queuedSubmission } = await nativeRpc("thread/queue/add", {
        clientUserMessageId: `actor-input:${requestId}`, input: [{ type: "text", text: input }],
      }, requestId);
      return queuedSubmission;
    },
    async receipt(_binding, requestId, options) {
      const { receipt } = await nativeRpc("thread/queue/collaborationReceipt", options ?? {}, requestId);
      return receipt;
    },
    async steer() { assert.fail("An idle conversation queues the input"); },
    async cancel() { return false; },
  }, Date.now, () => true, worker, () => true);
  const execution = {
    async prepare() { return { permissions: ":read-only", approvalPolicy: "on-request", cwd: f.root }; },
    snapshot() {
      const operationId = `automation-status-${sequence++}`;
      return f.rpc(operationId, "opencraft/orchestration/status", { ...ref, operationId },
        { sender: null, orchestrationOperationId: operationId, orchestrationCanAdmit: () => true });
    },
  } as ConstructorParameters<typeof ThreadOrchestrationBroker>[1];
  const broker = new ThreadOrchestrationBroker(collaboration, execution, Date.now, worker);
  broker.legacySchedulesRetired = true;
  const scheduler = createProjectAutomations(worker, broker, collaboration, undefined);
  t.after(async () => {
    await scheduler.close(); await collaboration.close(); await worker.close(); actors.close(); await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  // Drive scheduler ticks explicitly so it cannot see interruption before archive commits.
  const api = new CollaborationHttpApi(collaboration, access, scheduler);
  async function command<T>(name: string, args: object, idempotencyKey?: string): Promise<T> {
    const origin = "http://automation.test";
    const request = new Request(origin + "/__opencraft_actors/collaboration/automations", {
      method: "POST", headers: { cookie: "human=fixture", origin, "content-type": "application/json" },
      body: JSON.stringify({ command: name, arguments: args, idempotencyKey }),
    });
    const response = await serveFetchHttpExchange(request, exchange => api.handle(exchange));
    assert.ok(response);
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    return response.json() as Promise<T>;
  }
  const prompt = "One scheduled input";
  const task = await command<Automation>("create", {
    serverId: ref.serverId, target: { kind: "existing-conversation", threadId: ref.threadId, prompt },
    schedule: { kind: "once", at: Date.now() + 100 },
  }, "create-once");
  type Run = AutomationRun & { result: AutomationDelivery & { reason?: string } };
  const runs = async () => (await command<{ items: Run[] }>("runs", { id: task.id })).items;
  let injected: Run | undefined;
  for (let attempt = 0; attempt < 100; attempt++) {
    await collaboration.pump();
    await scheduler.tick();
    [injected] = await runs();
    if (injected?.result?.deliveryState === "injected") break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(injected?.state, "running");
  assert.equal(injected.result.deliveryState, "injected");
  const { requestId, targetTurnId } = injected.result;
  assert.ok(targetTurnId && targetTurnId !== "unknown");

  await nativeRpc("turn/interrupt", { turnId: targetTurnId });
  await nativeRpc("thread/archive", {});
  const afterArchive = f.requests.length;
  await assert.rejects(nativeRpc("thread/items/list", { turnId: targetTurnId }), { code: -32071 });
  const { thread: archived } = await nativeRpc("thread/read", { includeTurns: true, openArchivedHistory: true });
  assert.equal(archived.archived, true);
  assert.deepEqual(archived.turns.map((turn: Frame) => [turn.id, turn.status]), [[targetTurnId, "interrupted"]]);
  assert.equal((await nativeRpc("thread/queue/collaborationReceipt", {}, requestId)).receipt.state, "delivered");

  await scheduler.tick();
  await scheduler.tick();
  const [terminal, duplicate] = await runs();
  assert.equal(terminal.state, "failed");
  assert.equal(terminal.result.reason, "interrupted");
  assert.equal(terminal.key, injected.key);
  assert.equal(terminal.occurrenceId, injected.occurrenceId);
  assert.equal(terminal.result.requestId, requestId);
  assert.equal(terminal.result.targetTurnId, targetTurnId);
  assert.equal(duplicate, undefined);
  assert.deepEqual(f.requests.filter(request => request.method === "turn/start")
    .map(request => request.params.clientUserMessageId), [`actor-input:${requestId}`]);
  assert.ok(!f.requests.slice(afterArchive).some(request => ["thread/resume", "thread/unarchive"].includes(request.method)));
});

test("orchestration status reflects legacy host queue states and active/recovering/terminal turn lifecycles", async (t) => {
  const unknownThread = "legacy-queue-unknown";
  const queuedThread = "legacy-queue-queued";
  const pausedThread = "legacy-queue-paused";
  const abandonedThread = "legacy-queue-abandoned";
  const activeThread = "legacy-turn-active";
  const recoveringThread = "legacy-turn-recovering";
  const failedThread = "legacy-turn-failed";
  const interruptedThread = "legacy-turn-interrupted";
  const oversizedItemsThread = "legacy-oversized-items-page";

  let shrunkItemCalls = 0;

  const completedTurn = (id: string, answer: string) => ({
    id,
    status: "completed",
    error: null,
    items: [
      { id: `${id}-u`, type: "userMessage", content: [{ type: "text", text: "prompt" }] },
      { id: `${id}-a`, type: "agentMessage", text: answer, phase: "final_answer" },
    ],
  });

  const f = await createRegressionFixture(t, {
    extraSessions: (root) => [
      [
        unknownThread,
        {
          id: unknownThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [completedTurn("t-unk", "done")],
        },
      ],
      [
        queuedThread,
        {
          id: queuedThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [completedTurn("t-q", "done")],
        },
      ],
      [
        pausedThread,
        {
          id: pausedThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [completedTurn("t-p", "done")],
        },
      ],
      [
        abandonedThread,
        { id: abandonedThread, cwd: root, archived: false, loaded: false, status: { type: "notLoaded" }, turns: [] },
      ],
      [
        activeThread,
        {
          id: activeThread,
          cwd: root,
          archived: false,
          loaded: true,
          status: { type: "active" },
          turns: [
            {
              id: "t-act",
              status: "inProgress",
              error: null,
              items: [{ id: "act-u", type: "userMessage", content: [{ type: "text", text: "running" }] }],
            },
          ],
        },
      ],
      [
        recoveringThread,
        {
          id: recoveringThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [{ id: "t-rec", status: "interrupted", error: null, items: [] }],
        },
      ],
      [
        failedThread,
        {
          id: failedThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [
            {
              id: "t-fail",
              status: "failed",
              error: { message: "boom" },
              items: [{ id: "fail-a", type: "agentMessage", text: "failed summary", phase: "final_answer" }],
            },
          ],
        },
      ],
      [
        interruptedThread,
        {
          id: interruptedThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [
            {
              id: "t-int",
              status: "interrupted",
              error: null,
              items: [{ id: "int-a", type: "agentMessage", text: "interrupted summary", phase: "final_answer" }],
            },
          ],
        },
      ],
      [
        oversizedItemsThread,
        {
          id: oversizedItemsThread,
          cwd: root,
          archived: false,
          loaded: false,
          status: { type: "notLoaded" },
          turns: [completedTurn("t-big-items", "recovered after page shrink")],
        },
      ],
    ],
    onItemsList: (frame) => {
      if (frame.params.threadId === oversizedItemsThread && Number(frame.params.limit) > 5) {
        shrunkItemCalls++;
        return {
          error: {
            code: -32072,
            message: "History response is too large; use a smaller history page",
            data: { code: "HISTORY_RESPONSE_TOO_LARGE", retryable: false },
          },
        };
      }
      return undefined;
    },
    seed: async (codexDirectory) => {
      const queue = new OpenCraftHostQueue(codexDirectory, undefined, { recoverPending: false });
      const unknownRow = queue.add(unknownThread, "actor-input:req-unk", [{ type: "text", text: "u" }]);
      queue.claim(unknownThread, unknownRow.id, "t-unk");
      queue.settle(unknownThread, unknownRow.id, "unknown", "steer-delivery-unconfirmed", "t-unk");

      queue.add(queuedThread, "actor-input:req-q", [{ type: "text", text: "q" }]);

      const pausedRow = queue.add(pausedThread, "actor-input:req-p", [{ type: "text", text: "p" }]);
      queue.claim(pausedThread, pausedRow.id, null);
      queue.settle(pausedThread, pausedRow.id, "queued", "model-restricted", null);

      const abandonedRow = queue.add(abandonedThread, "actor-input:req-ab", [{ type: "text", text: "ab" }]);
      queue.delete(abandonedThread, abandonedRow.id);
      queue.close();

      const recovery = new InterruptedTurnRecovery(codexDirectory, {
        serialize: (_id, work) => work(),
        inspect: async () => "unknown",
        continue: async () => null,
        changed: () => {},
      });
      recovery.started(recoveringThread, "t-rec");
      recovery.lost(recoveringThread);
      await recovery.close();
    },
  });

  const statusOf = (threadId: string) => {
    const operationId = `op-${threadId}`;
    return f.rpc(
      `status-${threadId}`,
      "opencraft/orchestration/status",
      { operationId, threadId },
      { sender: null, orchestrationOperationId: operationId, orchestrationCanAdmit: () => true },
    );
  };

  // Legacy queue states must be reflected instead of falling through -32601 to false -> completed.
  assert.equal((await statusOf(unknownThread)).state, "unconfirmed");
  assert.equal((await statusOf(queuedThread)).state, "starting");
  const pausedStatus = await statusOf(pausedThread);
  assert.equal(pausedStatus.state, "failed");
  assert.match(pausedStatus.summary, /queue is paused/u);
  const abandonedStatus = await statusOf(abandonedThread);
  assert.equal(abandonedStatus.state, "failed");
  assert.match(abandonedStatus.summary, /never started/u);

  // Active, recovering, failed, interrupted lifecycles.
  const beforeActive = f.requests.length;
  assert.equal((await statusOf(activeThread)).state, "active");
  assert.equal(
    f.requests.slice(beforeActive).filter((request) => request.method === "thread/items/list").length,
    0,
    "active status check must not fetch turn items",
  );
  assert.equal((await statusOf(recoveringThread)).state, "recovering");

  const failedStatus = await statusOf(failedThread);
  assert.equal(failedStatus.state, "failed");
  assert.equal(failedStatus.summary, "failed summary");

  const interruptedStatus = await statusOf(interruptedThread);
  assert.equal(interruptedStatus.state, "unconfirmed");
  assert.equal(interruptedStatus.summary, "interrupted summary");

  // Oversized single-turn item page retries with a smaller page limit and still extracts the summary.
  const shrunkStatus = await statusOf(oversizedItemsThread);
  assert.equal(shrunkStatus.state, "completed");
  assert.equal(shrunkStatus.summary, "recovered after page shrink");
  assert.ok(shrunkItemCalls >= 1);
  assert.equal(f.hostServiceCloses.length, 0);
});


test("single-stack Host reuses the previous transcript index before and after Bridge adoption", async t => {
  const id = "cached-legacy";
  const turns: Frame[] = Array.from({ length: 24 }, (_, n) => ({
    id: `cached-turn-${n}`, status: "completed", items: [
      { id: `cached-item-${n}`, type: "agentMessage", text: `cached answer ${n}` },
    ],
  }));
  const output = "x".repeat(3 * 1024 * 1024);
  const tools = () => Array.from({ length: 3 }, (_, n) => ({ id: `large-tool-${n}`,
    type: "commandExecution", status: "completed", command: "synthetic", aggregatedOutput: output }));
  turns.at(-1)!.items.push(...tools());
  let nativeBodyReads = 0;
  const f = await createRegressionFixture(t, {
    extraSessions: root => [[id, { id, cwd: root, model: "gpt-test", loaded: false, turns,
      path: join(root, "native-home", "cached.jsonl") }]],
    seed: async (directory, root) => {
      const home = join(root, "native-home"), path = join(home, "cached.jsonl");
      await mkdir(home, { recursive: true });
      await writeFile(path, turns.map(turn => JSON.stringify({ type: "turn_context", payload: { turn_id: turn.id } }) + "\n").join(""));
      const previous = new TranscriptReadCache(directory, {
        nativeHome: home,
        readThread: async () => ({ id, path, turns: [] }),
        listTurns: async () => ({ data: structuredClone(turns).reverse(), nextCursor: null }),
      });
      await previous.read(id);
      await previous.close();
    },
    onTurnsList: frame => {
      if (frame.params.threadId === id && frame.params.itemsView !== "notLoaded") {
        nativeBodyReads++;
        return { error: { code: -32072, message: "Native history exceeds transport budget" } };
      }
    },
  });
  const opened = await f.rpc("cache-passive", "thread/read", { threadId: id, initialTurnsPage: { limit: 3, itemsView: "presentation" } });
  assert.deepEqual(opened.initialTurnsPage.data.map((turn: Frame) => turn.id), turns.slice(-3).reverse().map(turn => turn.id));
  assert.match(opened.initialTurnsPage.nextCursor, /^transcript:/);
  const detailParams = { threadId: id, limit: 1, itemsView: "full", detailItemId: "large-tool-1",
    cursor: opened.initialTurnsPage.data[0].items[2].historyDetail.cursor };
  const passiveDetail = await f.rpc("cache-passive-detail", "thread/turns/list", detailParams);
  assert.equal(passiveDetail.data[0].items[0].aggregatedOutput, output);
  const watched = await f.rpc("cache-watch", "thread/read", { threadId: id, includeTurns: true, watch: true, initialTurnsPage: { limit: 3, itemsView: "presentation" } });
  assert.equal(watched.initialTurnsPage.data[0].items[0].text, "cached answer 23");
  assert.equal(watched.thread.historyMode, "paginated");
  assert.equal(watched.thread.historyTurnCount, 24);
  const boundDetail = await f.rpc("cache-bound-detail", "thread/turns/list", detailParams);
  assert.equal(boundDetail.data[0].items.length, 1);
  assert.equal(boundDetail.data[0].items[0].aggregatedOutput, output);
  assert.equal(f.requests.some(call => call.method === "thread/read" && call.params.threadId === id && call.params.includeTurns === true), false);
  const older = await f.rpc("cache-older", "thread/turns/list", { threadId: id, cursor: opened.initialTurnsPage.nextCursor, limit: 3, itemsView: "presentation" });
  assert.deepEqual(older.data.map((turn: Frame) => turn.id), turns.slice(-6, -3).reverse().map(turn => turn.id));
  assert.equal(nativeBodyReads, 0, "warm index must perform metadata plus indexed local reads only");
  const submitted = await f.rpc("cache-continue", "turn/start", { threadId: id, clientUserMessageId: "cache-continue", input: [{ type: "text", text: "continue" }] });
  const refreshed = await f.rpc("cache-new-tail", "thread/turns/list", { threadId: id, limit: 3, itemsView: "presentation" });
  assert.equal(refreshed.data[0].id, submitted.turn.id, "new native Turn keeps the Bridge's public identity");
  assert.equal(refreshed.data[0].items.at(-1).text, "ack");
  // New Bridge Item IDs also resolve before the storage byte budget applies.
  const continued = f.sessions.get(id)!.turns.at(-1);
  continued.items.unshift(...tools());
  await appendFile(f.sessions.get(id)!.path, JSON.stringify({ type: "turn_context", payload: { turn_id: continued.id } }) + "\n");
  const withTools = await f.rpc("cache-continued-tools", "thread/turns/list", { threadId: id, limit: 1, itemsView: "presentation" });
  assert.equal(withTools.data[0].items.at(-1).id, refreshed.data[0].items.at(-1).id);
  const detail = await f.rpc("cache-continued-detail", "thread/turns/list", { threadId: id, limit: 1, itemsView: "full", detailItemId: refreshed.data[0].items.at(-1).id });
  assert.equal(detail.data[0].items.length, 1);
  assert.equal(detail.data[0].items[0].text, "ack");
});

for (const duringRead of [false, true]) test(`adopted explicit history respects archive intent before publication, race=${duringRead}`, async t => {
  const id = "archive-body";
  const reading = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let hold = false;
  const f = await createRegressionFixture(t, {
    extraSessions: root => [[id, { id, cwd: root, archived: false, loaded: false, model: "gpt-test",
      turns: [{ id: "archive-turn", status: "completed", items: [{ id: "archive-answer", type: "agentMessage", text: "retained answer" }] }] }]],
    async onTurnsList(frame) {
      if (hold && frame.params.threadId === id && frame.params.itemsView === "full") {
        reading.resolve();
        await release.promise;
      }
    },
  });
  await f.rpc("archive-adopt", "thread/read", { threadId: id, watch: true, initialTurnsPage: { limit: 1, itemsView: "presentation" } });
  const full = { threadId: id, includeTurns: true };
  if (duringRead) {
    hold = true;
    const denied = assert.rejects(f.rpc("archive-racing-full", "thread/read", full), { code: -32071 });
    await reading.promise;
    try { await f.rpc("archive-racing", "thread/archive", { threadId: id }); }
    finally { hold = false; release.resolve(); }
    await denied;
  } else {
    await f.rpc("archive-before", "thread/archive", { threadId: id });
    const from = f.requests.length;
    await assert.rejects(f.rpc("archive-denied-full", "thread/read", full), { code: -32071 });
    assert.equal(f.requests.slice(from).some(call => call.method === "thread/read" && call.params.includeTurns === true), false);
  }
  const metadata = await f.rpc("archive-metadata", "thread/read", { threadId: id, includeTurns: false });
  assert.equal(metadata.thread.archived, true);
  assert.equal(metadata.thread.historyMode, "paginated");
  const allowed = await f.rpc("archive-allowed-full", "thread/read", { ...full, openArchivedHistory: true });
  assert.equal(allowed.thread.archived, true);
  assert.equal(allowed.thread.turns[0].items[0].text, "retained answer");
  assert.ok((await f.rpc("archive-control", "model/list", {})).data.length);
});

test("oversized first-page fallback stays paginated through the real client read coordinator", async t => {
  const id = "oversized-first-page";
  const turns = Array.from({ length: 5 }, (_, n) => ({ id: `oversized-${n}`, status: "completed",
    items: [{ id: `answer-${n}`, type: "agentMessage", text: "x".repeat(9 * 1024 * 1024) }] }));
  const f = await createRegressionFixture(t, {
    extraSessions: root => [[id, { id, cwd: root, loaded: false, model: "gpt-test", turns,
      path: join(root, "native-home", "oversized.jsonl") }]],
    seed: async (directory, root) => {
      const home = join(root, "native-home"), path = join(home, "oversized.jsonl");
      await mkdir(home, { recursive: true });
      await writeFile(path, turns.map(turn => JSON.stringify({ type: "turn_context", payload: { turn_id: turn.id } }) + "\n").join(""));
      const previous = new TranscriptReadCache(directory, { nativeHome: home,
        readThread: async () => ({ id, path, turns: [] }),
        listTurns: async () => ({ data: structuredClone(turns).reverse(), nextCursor: null }) });
      await previous.read(id);
      await previous.close();
    },
  });
  const opened = await f.rpc("oversized-passive", "thread/read", { threadId: id, initialTurnsPage: { limit: 1, itemsView: "presentation" } });
  assert.ok(opened.initialTurnsPage.data[0].items[0].historyDetail.byteLength > 8 * 1024 * 1024);
  const metadata = await f.rpc("oversized-metadata", "thread/read", { threadId: id, includeTurns: false });
  assert.equal(metadata.thread.historyMode, "paginated");
  const calls: Frame[] = [];
  const transport = new MemoryTransport({ async receive(raw, peer) {
    const frame = parseJsonRpcMessage(raw);
    if (!isJsonRpcRequest(frame)) return;
    calls.push(frame);
    try {
      const result = await f.rpc(`coordinator-${frame.id}`, frame.method, frame.params ?? {});
      peer.send(encodeJsonRpcMessage({ id: frame.id, result }));
    } catch (error) {
      const failure = error as Error & { code: number; data?: unknown };
      peer.send(encodeJsonRpcMessage({ id: frame.id, error: { code: failure.code, message: failure.message, data: failure.data } }));
    }
  } });
  const client = new JsonRpcAppServerClient({ hostId: "oversize-fixture", transport });
  await client.connect({ clientInfo: { name: "oversize-regression", version: "1" } });
  const session = await createCordisThreadSessionRuntime({ client, drainTailHistory: false });
  try {
    await session.resume.read(id);
    assert.ok(calls.some(call => call.method === "thread/read" && call.params.initialTurnsPage));
    await session.resume.loadItemDetails(id, ["answer-4"]);
    assert.equal(session.views.get(id)?.turns[0]?.items[0]?.text, turns[4]!.items[0]!.text);
    assert.ok(calls.some(call => call.method === "thread/turns/list" && call.params.detailItemRange));
    assert.equal(calls.some(call => call.params?.includeTurns === true), false);
    await assert.rejects(f.rpc("explicit-oversize", "thread/read", { threadId: id, includeTurns: true }), { code: -32072 });
    assert.ok((await f.rpc("control-after-oversize", "model/list", {})).data.length);
  } finally { await session.dispose(); await client.close(); }
});

test("ServerCodexBridgeHost advertises thread-participants capabilities, resolves bridge participants, and attributes fallback legacy history", async t => {
  const legacyId = "legacy-archived-avatar-thread";
  const legacyMsgId = "legacy-msg-1";
  const f = await createRegressionFixture(t, {
    createThreadMetadata: createThreadParticipantsMetadata(),
    extraSessions: root => [[legacyId, {
      id: legacyId,
      cwd: root,
      archived: true,
      loaded: false,
      status: { type: "notLoaded" },
      model: "gpt-test",
      reasoningEffort: "high",
      turns: [{
        id: "legacy-turn-1",
        status: "completed",
        error: null,
        items: [
          { id: "legacy-u-1", type: "userMessage", clientId: legacyMsgId, content: [{ type: "text", text: "from legacy" }] },
          { id: "legacy-a-1", type: "agentMessage", text: "legacy reply", phase: "final_answer" },
        ],
      }],
    }]],
    seed: (codexDirectory) => {
      const state = new OpenCraftHostStateDatabase(codexDirectory);
      try {
        const senders = new OpenCraftMessageSenders(state.database);
        senders.record(legacyId, legacyMsgId, { kind: "employee", loginName: "alice" });
      } finally {
        state.close();
      }
    },
  });

  const init = await f.rpc("participants-init", "initialize", {});
  const extensions = init.capabilities?.extensions ?? {};
  assert.deepEqual(extensions["opencraft/thread-participants/list"], { version: 1 });
  assert.deepEqual(extensions["opencraft/ioa/thread-participants/list"], { version: 1 });
  const provider = extensions["opencraft/execution-engines"]?.providers?.find((entry: Frame) => entry.id === "codex-bridge");
  assert.ok(provider, "codex-bridge execution engine provider present");
  assert.deepEqual(provider.extensions?.["opencraft/thread-participants/list"], { version: 1 });
  assert.deepEqual(provider.extensions?.["opencraft/ioa/thread-participants/list"], { version: 1 });

  const alice = { sender: { kind: "employee" as const, loginName: "alice" }, validUntil: Date.now() + 60_000 };
  const bob = { sender: { kind: "employee" as const, loginName: "bob" }, validUntil: Date.now() + 60_000 };
  const started = await f.rpc("participants-start", "thread/start", { cwd: "/tmp", model: "gpt-test" }, alice);
  const bridgeThreadId = String(started.thread.id);
  assert.ok(bridgeThreadId.startsWith("bridge:codex:"));
  const completed = Promise.withResolvers<string>();
  const unsubscribe = f.transport.subscribeMessage(raw => {
    const frame = JSON.parse(raw);
    if (frame.method === "turn/completed" && frame.params.threadId === bridgeThreadId) completed.resolve(frame.params.turn.id);
  });
  const timer = new AbortController();
  try {
    const { turn } = await f.rpc("participants-turn-1", "turn/start", {
      threadId: bridgeThreadId,
      clientUserMessageId: "bridge-msg-1",
      input: [{ type: "text", text: "hello from alice" }],
    }, alice);
    // The start ACK can arrive before the Bridge has released the input lease.
    assert.equal(await Promise.race([completed.promise, delay(5_000, null, { signal: timer.signal })]), turn.id);
  } finally {
    timer.abort();
    unsubscribe();
  }
  await f.rpc("participants-turn-2", "turn/start", {
    threadId: bridgeThreadId,
    clientUserMessageId: "bridge-msg-2",
    input: [{ type: "text", text: "hello from bob" }],
  }, bob);

  let bridgeParticipants: Frame | undefined;
  for (let attempt = 0; attempt < 80; attempt++) {
    const listed = await f.rpc(`participants-list-${attempt}`, "opencraft/thread-participants/list", { threadIds: [bridgeThreadId] });
    bridgeParticipants = listed.data?.find((row: Frame) => row.threadId === bridgeThreadId);
    if (bridgeParticipants?.creator === "alice" && bridgeParticipants.participants?.includes("alice") && bridgeParticipants.participants?.includes("bob")) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(bridgeParticipants?.creator, "alice");
  assert.deepEqual(new Set(bridgeParticipants?.participants ?? []), new Set(["alice", "bob"]));

  // Legacy archived threads use CodexNativeFallback; reads must restore sender attribution and observe participants.
  const legacyRead = await f.rpc("legacy-archived-read", "thread/read", {
    threadId: legacyId,
    includeTurns: true,
    openArchivedHistory: true,
  });
  const legacyUserItem = legacyRead.thread?.turns?.[0]?.items?.find((item: Frame) => item.type === "userMessage");
  assert.deepEqual(legacyUserItem?.sender, { kind: "employee", loginName: "alice" });

  let legacyParticipants: Frame | undefined;
  for (let attempt = 0; attempt < 80; attempt++) {
    const listed = await f.rpc(`legacy-participants-${attempt}`, "opencraft/thread-participants/list", { threadIds: [legacyId] });
    legacyParticipants = listed.data?.find((row: Frame) => row.threadId === legacyId);
    if (legacyParticipants?.participants?.includes("alice")) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.deepEqual(legacyParticipants?.participants, ["alice"]);
});

test("maintenance reconciles one landed Codex continuation under the recorded Human or the configured admin", async t => {
  const fixture = await createRegressionFixture(t, {
    holdNativeTurn: frame => !String(frame.params.clientUserMessageId).startsWith("maintenance:"),
  });
  const serverId = "server:test:codex";
  const actors = new ActorStore(join(fixture.root, "maintenance-actors.sqlite"));
  const human = (name: string) => actors.resolveHuman({ provider: "local", subject: name, displayName: name,
    expiresAt: Date.now() + 60_000 })!;
  const original = human("original"), revoked = human("revoked"), operator = human("operator");
  const member = human("member"), replacement = human("replacement");
  const access = new ThreadAccessStore(join(fixture.root, "maintenance-access.sqlite"), actors);
  const targets: Array<{ ref: { serverId: string; threadId: string; turnId: string }; native: Frame }> = [];
  const audits: Array<{ action: string; threadId: string }> = [];
  const collaboration = new Collaboration(join(fixture.root, "maintenance-collaboration.sqlite"), actors, {
    hostId: "local-codex", serverId,
    async read(ref) {
      assert.deepEqual(audits.at(-1), { action: "read", threadId: ref.threadId });
      return { entries: [{ role: "user", text: "private result" }] };
    },
    async metadata(ref) {
      assert.deepEqual(audits.at(-1), { action: "metadata", threadId: ref.threadId });
      return { ref, title: "private metadata", projectId: null, cwd: null, runtime: "idle", currentTurnId: null,
        recovery: null, attention: null, observedAt: Date.now() };
    },
    async discoverMetadata() { return { conversations: targets.map(({ ref }) => ({ ref, cwd: null, updatedAt: null })), nextCursor: null }; },
    directory: () => ({ instanceId: "fixture", servers: [
      { serverId, engine: "codex", label: "Codex fixture", connectionState: "ready",
        capabilities: { metadata: true, read: true, queue: true, steer: true, discoverFilters: true } },
    ] }),
    async validate() {}, async receipt() { return null; },
    async add() { return null; }, async steer() {}, async cancel() { return false; },
  }, Date.now, () => true, undefined, (context, ref) => access.allows(ref.serverId, ref.threadId, context));
  t.after(async () => { await collaboration.close(); access.close(); actors.close(); });
  for (const author of [original, revoked, null]) {
    const index = targets.length;
    const { thread } = await fixture.rpc("new-" + index, "thread/start", { cwd: fixture.root });
    const seenInput = "initial-" + index;
    const { turn } = await fixture.rpc("start-" + index, "turn/start", {
      threadId: thread.id, input: [{ type: "text", text: "private fixture input" }], clientUserMessageId: seenInput,
    });
    access.created(serverId, thread.id, author ?? original, "private");
    if (author) {
      collaboration.authorizeExecution(author, thread.id, seenInput);
      collaboration.executionStarted(thread.id, seenInput, turn.id);
    }
    const native = [...fixture.sessions.values()].find(row => row.turns.some((item: Frame) =>
      item.items.some((item: Frame) => item.clientId === seenInput)))!;
    native.status = { type: "active" };
    targets.push({ ref: { serverId, threadId: thread.id, turnId: turn.id }, native });
  }
  const admissions: Array<{ inputId: string; actorId: string }> = [];
  const adminFor = (context: typeof operator) => ({
    context,
    assertCurrent() { assert.ok(actors.isCurrent(context)); },
    async audit(ref: { threadId: string }, action: string) { audits.push({ action, threadId: ref.threadId }); },
  });
  const admin = adminFor(operator), replacementAdmin = adminFor(replacement);
  collaboration.configurePlatformAdmin({
    allows: context => [operator.actorId, replacement.actorId].includes(context.actorId) && actors.isCurrent(context),
    audit: (_context, ref, action) => admin.audit(ref, action),
    async maintenance() { throw Error("The fixture uses the journal directly"); },
  });
  await assert.rejects(collaboration.command(member, { action: "platformMaintenance", operation: "resume" }), /platform_admin_required/u);
  for (const { ref } of targets) {
    assert.match(JSON.stringify(await collaboration.command(operator, { action: "read",
      reference: { serverId, threadId: ref.threadId } })), /private result/u);
    assert.match(JSON.stringify(await collaboration.command(operator, { action: "metadata",
      reference: { serverId, threadId: ref.threadId } })), /private metadata/u);
    await assert.rejects(collaboration.command(member, { action: "read",
      reference: { serverId, threadId: ref.threadId } }), /conversation_action_denied/u);
  }
  assert.deepEqual(audits, targets.flatMap(({ ref }) => ["read", "metadata"].map(action => ({ action, threadId: ref.threadId }))));
  assert.deepEqual(await collaboration.command(operator, { action: "discover", metadataOnly: true, serverId }),
    { conversations: [], nextCursor: null });
  let explicitlyDeferred: string | undefined, awaitingReceipt = false, failDispatchAudit = true;
  const service = () => openPlatformMaintenance({
    dataDirectory: fixture.root, instanceId: "test-instance",
    actorStore: actors, actorCollaboration: collaboration,
    async auditPlatformAdmin(_context: unknown, ref: { threadId: string }, action: string) {
      if (failDispatchAudit) { failDispatchAudit = false; throw Error("audit temporarily unavailable"); }
      await admin.audit(ref, action);
    },
    async maintenanceHost() {
      return {
        maintenanceObserve: fixture.host.maintenanceObserve,
        async maintenanceStart(threadId: string, turnId: string, inputId: string, context: Parameters<typeof fixture.host.maintenanceStart>[3]) {
          const grant = await collaboration.admittedExecution(threadId, inputId);
          if (threadId === targets[2]!.ref.threadId && !explicitlyDeferred) {
            explicitlyDeferred = inputId;
            return undefined;
          }
          assert.equal(context.actorContext?.actorId, grant.actorId);
          admissions.push({ inputId, actorId: grant.actorId });
          assert.equal(collaboration.usageSubmission(threadId, inputId)?.actorId, grant.actorId);
          const newTurnId = await fixture.host.maintenanceStart(threadId, turnId, inputId, context);
          if (grant.actorId === original.actorId) throw Error("simulated lost Gateway reply after Bridge accepted the command");
          return newTurnId;
        },
        async maintenanceReceipt(threadId: string, turnId: string, inputId: string) {
          if (threadId === targets[0]!.ref.threadId && !awaitingReceipt) {
            awaitingReceipt = true;
            return { state: "pending" };
          }
          return fixture.host.maintenanceReceipt(threadId, turnId, inputId);
        },
      };
    },
  });
  const id = "1".repeat(32);
  const abandoned = "2".repeat(32);
  const before = service();
  await before.register(abandoned, [targets[0]!.ref], admin);
  assert.ok((await before.register(id, targets.map(target => target.ref), admin)).entries.every(entry => entry.status === "registered"));
  await assert.rejects(before.resume(id, targets[0]!.ref, admin), /maintenance_restart_required/u);
  actors.setEnabled(revoked.actorId, false, "fixture");
  // Preserve the old Turn, as a hard stop does. The native connection reports
  // that it is no longer active, then the Gateway reloads the window journal.
  for (const { native } of targets) {
    native.status = { type: "idle" };
    native.turns.at(-1).status = "interrupted";
    for (const socket of fixture.nativeWs.clients)
      socket.send(JSON.stringify({ method: "turn/completed", params: { threadId: native.id, turn: native.turns.at(-1) } }));
  }
  const after = service();
  assert.deepEqual(await after.resume(abandoned, targets[0]!.ref, admin),
    { ...targets[0]!.ref, status: "failed", reason: "window_superseded" });
  await assert.rejects(after.register("3".repeat(32), [], admin), /maintenance_window_unsettled/u);
  await assert.rejects(after.resume(id, targets[0]!.ref, admin), /audit temporarily unavailable/u);
  assert.equal(admissions.length, 0);
  await assert.rejects(after.resume(id, targets[0]!.ref, admin), /maintenance_receipt_pending/u);
  assert.equal((await service().read(id, admin)).entries[0]!.status, "resumed");
  assert.equal(admissions.length, 1);
  await assert.rejects(after.resume(id, targets[2]!.ref, admin), /maintenance_receipt_pending/u);
  assert.ok(explicitlyDeferred);
  await assert.rejects(collaboration.admittedExecution(targets[2]!.ref.threadId, explicitlyDeferred), /execution_delegation_revoked/u);
  for (const [index, { ref }] of targets.entries()) {
    const [receipt, duplicate] = await Promise.all([after.resume(id, ref, index === 2 ? replacementAdmin : admin), after.resume(id, ref, admin)]);
    assert.equal(receipt.status, "resumed", JSON.stringify({ index, receipt }));
    assert.ok("newTurnId" in receipt && receipt.newTurnId !== ref.turnId);
    assert.deepEqual(receipt, duplicate);
    assert.deepEqual(receipt.executor, index === 0 ? { source: "original", actorId: original.actorId }
      : { source: "platform-admin", actorId: index === 2 ? replacement.actorId : operator.actorId });
  }
  assert.deepEqual((await service().read(id, admin)).entries.map(entry => entry.status), ["resumed", "resumed", "resumed"]);
  assert.equal(admissions.length, 3);
  assert.equal(fixture.requests.filter(frame => frame.method === "turn/start"
    && String(frame.params.clientUserMessageId).startsWith("maintenance:")).length, 3);
  assert.equal(audits.filter(event => event.action === "maintenance.resume").length, 11);
});
