import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import WebSocket, { WebSocketServer } from "ws";
import { APP_HOST_PROTOCOL_VERSION } from "@opencraft/app-host-protocol/version";
import { AppHostServer } from "@opencraft/app-host-server";
import { createRoutedConversationExecution } from "@opencraft/access-control/conversation-execution";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import { ActorStore } from "@opencraft/access-control/actors";
import { Collaboration } from "@opencraft/access-control/collaboration";
import { OrchestrationRuntimeWorker } from "@opencraft/access-control/orchestration-runtime-store";
import { ThreadOrchestrationBroker } from "@opencraft/access-control/thread-orchestration-broker";
import { createThreadOrchestrationExecution } from "@opencraft/access-control/thread-orchestration-execution";
import { createWorkspaceQueueRestorer } from "../../apps/opencraft-daemon/src/workspace-queued-context.js";
import { COLLABORATION_METHOD, encodeConversationRef } from "@opencraft/appserver-protocol/collaboration";
import { OPENCRAFT_THREAD_LIFECYCLE_EXTENSION } from "@opencraft/appserver-protocol";
import { attachGateway, BridgeHost, codexDeclaration } from "@opencraft/agent-bridge-host";
import { createServerCodexBridgeHost } from "../../apps/opencraft-daemon/src/codex-bridge-host.js";
import { authorizeManagedCodexSelection } from "../../apps/headless-server/src/managed-codex-workspaces.js";
import { ExecutionLeaseStore, type ExecutionSubmission } from "../../apps/opencraft-daemon/src/execution-lease-store.js";
import { localTestBackend } from "./fixtures/local-backend.js";
import { EnvironmentLaunchIssuer } from "@opencraft/execution-environment/environment-delivery";
import { createCodexEnvironmentLaunch } from "../../apps/codex-core/src/environment-launch.js";
import { startOrchestrationCallbackRelay } from "../../apps/codex-core/src/orchestration-callback-lane.js";
import { GitExecutionAuthority } from "../../apps/headless-server/src/git-execution-authority.js";
import { codexTurnAdmission } from "../../apps/headless-server/src/environment-launch-admission.js";
import { createThreadParticipantsMetadata } from "@opencraft/plugin-thread-participants/server";
import { THREAD_PARTICIPANTS_LIST } from "@opencraft/plugin-thread-participants/contract";
import { createSshNativeRpcGateway } from "../../apps/headless-server/src/ssh-native-rpc-gateway.mjs";
import { createWorkbenchWebServer } from "../../apps/headless-server/src/serve-workbench-web.mjs";

async function until<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (ready(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail("Timed out waiting for Bridge state");
}

test("ServerCodexBridgeHost runs single-stack Codex Bridge with sender attribution, collaboration, and child orchestration without CodexEngineAdapter", async (t) => {
  const root = await mkdtemp("/tmp/ocsb-");
  const actors = new DatabaseSync(join(root, "opencraft-server.sqlite"));
  actors.exec(`CREATE TABLE actors (id TEXT PRIMARY KEY, kind TEXT NOT NULL, enabled INTEGER NOT NULL, generation INTEGER NOT NULL);
    CREATE TABLE actor_bindings (binding TEXT PRIMARY KEY, actor_id TEXT NOT NULL);
    CREATE TABLE actor_members (actor_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
    CREATE TABLE members (binding TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
    CREATE TABLE access_audit (id INTEGER, binding TEXT, action TEXT);
    CREATE TABLE actor_audit (id INTEGER, actor_id TEXT, action TEXT, resource TEXT);`);
  for (const [id, subject] of [["human://fixture/alice", "alice"], ["human://fixture/bob", "bob"]] as const) {
    const binding = JSON.stringify(["local", subject]);
    actors.prepare("INSERT INTO actors VALUES (?,?,?,?)").run(id, "human", 1, 1);
    actors.prepare("INSERT INTO actor_bindings VALUES (?,?)").run(binding, id);
    actors.prepare("INSERT INTO actor_members VALUES (?,?)").run(id, 1);
    actors.prepare("INSERT INTO members VALUES (?,?)").run(binding, 1);
  }
  actors.close();
  const turnAuthority = new GitExecutionAuthority(root, "actor");
  const coreSock = join(root, "core.sock");
  const nativeSock = join(root, "native.sock");
  const relaySock = join(root, "relay.sock");
  const bridgeToken = "private-bridge-token-00000000000000000000";
  const legacyLauncher = join(root, "missing-thread-cli");

  const nativeHome = join(root, "native-home");
  const rollout = (id: string, archived: boolean) =>
    join(nativeHome, archived ? "archived_sessions" : "sessions/2026/11/30", `rollout-${id}.jsonl`);
  await Promise.all([false, true].map(archived => mkdir(dirname(rollout("fixture", archived)), { recursive: true })));
  const sessions = new Map<string, { id: string; cwd: string; loaded: boolean; archived: boolean; name?: string; turns: any[]; env?: Record<string, string>; mcp?: { url?: string; enabled?: boolean }; permissions?: string | null; approvalPolicy?: string | null }>();
  let pauseUnarchive = async () => {};
  let pauseNativeResume: (() => Promise<void>) | undefined;
  let refuseNativeConfiguration: number | undefined;
  let staleActiveReadAfter: string | undefined;
  let staleActiveThread: string | undefined;
  let staleActiveReads = 0;
  const busyForkSources = new Set<string>();
  let pauseNativeMetadata: (() => Promise<void>) | undefined;
  const lifecycleRequests: string[] = [];
  const forkSelectors: { path: unknown; history: unknown }[] = [];
  const sideChatInstructions = "Side chat fixture";
  const sideChatSettingsRequests: { threadId: string; collaborationMode: unknown }[] = [];
  let unarchiveFault: "before" | "after" | "after-confirmed" | undefined;
  let loseArchiveReply = false;
  let seq = 0;
  let holdCompletion: { id: string; gate: Promise<void> } | undefined;
  const nativeSteers: string[] = [];
  const archiveRequests: string[] = [];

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
        nativeSocket: relaySock,
        executionIncarnation: "inc-1",
        accounts: [],
      }),
    );
  });

  const nativeHttp = createServer();
  const nativeWs = new WebSocketServer({ server: nativeHttp });
  const nativeArchiveNotification = (id: string, archived: boolean) => {
    const message = JSON.stringify({ method: archived ? "thread/archived" : "thread/unarchived", params: { threadId: id } });
    for (const socket of nativeWs.clients) socket.send(message);
  };
  nativeWs.on("connection", (socket) => {
    socket.on("message", async (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.method === "initialize") {
        socket.send(
          JSON.stringify({
            id: frame.id,
            result: {
              userAgent: "codex/0.167.2",
              codexHome: join(root, "native-home"),
              capabilities: { extensions: {} },
            },
          }),
        );
        return;
      }
      if (frame.method === "initialized") return;
      if (frame.method === "thread/start" || frame.method === "thread/fork") {
        const source = frame.method === "thread/fork" ? sessions.get(frame.params.threadId) : undefined;
        if (frame.method === "thread/fork") {
          lifecycleRequests.push(frame.method);
          forkSelectors.push({ path: frame.params.path, history: frame.params.history });
          if (!source?.loaded) {
            socket.send(JSON.stringify({ id: frame.id, error: { code: -32600, message: "Fork source is not loaded" } }));
            return;
          }
        }
        const id = `native-${++seq}`;
        const cwd = source?.cwd ?? String(frame.params?.cwd ?? root);
        const config = frame.params?.config && typeof frame.params.config === "object" ? frame.params.config : {};
        sessions.set(id, { id, cwd, loaded: true, archived: false, turns: structuredClone(source?.turns ?? []),
          env: { ...(config["shell_environment_policy.set"] ?? {}) },
          mcp: config["mcp_servers.opencraft_session"],
        });
        await writeFile(rollout(id, false), JSON.stringify({
          type: "session_meta", timestamp: "2026-11-30T00:00:00.000Z",
          payload: { id, cwd, model_provider: "fixture-provider", history_mode: "paginated" },
        }) + "\n");
        socket.send(
          JSON.stringify({
            id: frame.id,
            result: {
              thread: { id, cwd, status: { type: "idle" }, turns: [] },
              cwd,
              model: frame.params?.model ?? "gpt-test",
              approvalPolicy: frame.params?.approvalPolicy ?? "never",
              sandbox: { type: "dangerFullAccess" },
            },
          }),
        );
        return;
      }
      if (frame.method === "thread/unsubscribe") {
        const current = sessions.get(frame.params?.threadId);
        if (current) current.loaded = false;
        socket.send(JSON.stringify({ id: frame.id, result: {} }));
        return;
      }
      if (frame.method === "thread/settings/update") {
        const { threadId, collaborationMode } = frame.params;
        assert.ok(sessions.get(threadId)?.loaded);
        if (collaborationMode?.settings?.developer_instructions === sideChatInstructions) {
          sideChatSettingsRequests.push({ threadId, collaborationMode });
        }
        socket.send(JSON.stringify({ id: frame.id, result: {} }));
        return;
      }
      if (frame.method === "thread/resume") {
        if (refuseNativeConfiguration && frame.params.config) {
          const code = refuseNativeConfiguration;
          refuseNativeConfiguration = undefined;
          socket.send(JSON.stringify({ id: frame.id, error: { code, message: "Refused /private/synthetic-path" } }));
          return;
        }
        if (pauseNativeResume) {
          const pause = pauseNativeResume;
          pauseNativeResume = undefined;
          await pause();
        }
        const current = sessions.get(frame.params.threadId) ?? {
          id: frame.params.threadId,
          cwd: root,
          loaded: true,
          archived: false,
          turns: [],
        };
        lifecycleRequests.push(frame.method);
        if (current.archived) {
          socket.send(JSON.stringify({ id: frame.id, error: { code: -32600, message: `session ${current.id} is archived. Run \`codex unarchive ${current.id}\` to unarchive it first.` } }));
          return;
        }
        current.loaded = true;
        if (frame.params.config && typeof frame.params.config === "object") {
          const policy = frame.params.config["shell_environment_policy.set"];
          current.env = { ...(policy && typeof policy === "object" ? policy : {}) };
          if (frame.params.config["mcp_servers.opencraft_session"])
            current.mcp = frame.params.config["mcp_servers.opencraft_session"];
        }
        socket.send(
          JSON.stringify({
            id: frame.id,
            result: {
              thread: { id: current.id, cwd: current.cwd, status: { type: "idle" }, turns: current.turns },
              cwd: current.cwd,
              model: "gpt-test",
              approvalPolicy: "never",
              sandbox: { type: "dangerFullAccess" },
            },
          }),
        );
        return;
      }
      if (frame.method === "thread/read") {
        const current = sessions.get(frame.params.threadId);
        if (!current) {
          socket.send(JSON.stringify({ id: frame.id, error: { code: -32602, message: "Thread not found" } }));
          return;
        }
        const staleActive = frame.params.includeTurns === false && staleActiveThread === current.id;
        if (staleActive) {
          staleActiveThread = undefined;
          staleActiveReads++;
        }
        const thread = {
          id: current.id,
          cwd: current.cwd,
          name: current.name ?? null,
          path: rollout(current.id, current.archived),
          status: { type: staleActive || busyForkSources.has(current.id) ? "active" : current.loaded ? "idle" : "notLoaded" },
          turns: frame.params.includeTurns ? current.turns : [],
        };
        if (frame.params.includeTurns === false && pauseNativeMetadata) {
          const pause = pauseNativeMetadata;
          pauseNativeMetadata = undefined;
          await pause();
        }
        socket.send(JSON.stringify({ id: frame.id, result: { thread } }));
        return;
      }
      if (frame.method === "thread/archive" || frame.method === "thread/unarchive") {
        lifecycleRequests.push(frame.method);
        const current = sessions.get(frame.params.threadId)!;
        const archived = frame.method === "thread/archive";
        if (archived) archiveRequests.push(current.id);
        else await pauseUnarchive();
        if (archived === current.archived) {
          socket.send(JSON.stringify({ id: frame.id, error: { code: -32600, message: archived
            ? `no rollout found for thread id ${current.id}` : `no archived rollout found for thread id ${current.id}` } }));
          return;
        }
        const fault = archived && loseArchiveReply ? "after-confirmed" : !archived ? unarchiveFault : undefined;
        if (archived) loseArchiveReply = false;
        if (!archived) unarchiveFault = undefined;
        if (fault !== "before") {
          await rename(rollout(current.id, current.archived), rollout(current.id, archived));
          current.archived = archived;
          current.loaded = false;
        }
        if (fault === "after-confirmed") nativeArchiveNotification(current.id, archived);
        if (fault)
          socket.send(JSON.stringify({ id: frame.id, error: { code: -32603, message: "Native result unavailable" } }));
        else socket.send(JSON.stringify({ id: frame.id, result: archived ? {} : {
          thread: { id: current.id, cwd: current.cwd, path: rollout(current.id, false), status: { type: "notLoaded" }, turns: [] },
        } }));
        if (!fault) nativeArchiveNotification(current.id, archived);
        return;
      }
      if (frame.method === "thread/turns/list") {
        const current = sessions.get(frame.params.threadId)!;
        const data = frame.params.sortDirection === "desc" ? current.turns.toReversed() : current.turns;
        socket.send(JSON.stringify({ id: frame.id, result: { data: data.slice(0, frame.params.limit), nextCursor: null } }));
        return;
      }
      if (frame.method === "thread/items/list") {
        const current = sessions.get(frame.params.threadId)!;
        const items = current.turns.flatMap(turn => frame.params.turnId === undefined || frame.params.turnId === turn.id
          ? turn.items.map((item: unknown) => ({ turnId: turn.id, item })) : []);
        const ordered = frame.params.sortDirection === "desc" ? items.toReversed() : items;
        const offset = Number(frame.params.cursor ?? 0);
        const end = offset + frame.params.limit;
        socket.send(JSON.stringify({ id: frame.id, result: {
          data: ordered.slice(offset, end), nextCursor: end < ordered.length ? String(end) : null,
        } }));
        return;
      }
      if (frame.method === "thread/delete") {
        const current = sessions.get(frame.params.threadId)!;
        lifecycleRequests.push(frame.method);
        await rm(rollout(current.id, current.archived));
        sessions.delete(current.id);
        socket.send(JSON.stringify({ id: frame.id, result: {} }));
        return;
      }
      if (frame.method === "thread/name/set") {
        const current = sessions.get(frame.params.threadId);
        if (current) current.name = frame.params.name;
        socket.send(JSON.stringify({ id: frame.id, result: {} }));
        return;
      }
      if (frame.method === "thread/list") {
        socket.send(
          JSON.stringify({
            id: frame.id,
            result: {
              data: [...sessions.values()].filter((s) => s.archived === (frame.params.archived === true)).map((s) => ({
                id: s.id,
                cwd: s.cwd,
                name: s.name ?? null,
                status: { type: "idle" },
              })),
              nextCursor: null,
            },
          }),
        );
        return;
      }
      if (frame.method === "permissionProfile/list") {
        socket.send(JSON.stringify({
          id: frame.id,
          result: { data: [{ id: ":danger-full-access", allowed: true }], nextCursor: null },
        }));
        return;
      }
      if (frame.method === "turn/steer") {
        nativeSteers.push(frame.params.clientUserMessageId);
        // ACK admission, but withhold the separate native input observation.
        socket.send(JSON.stringify({ id: frame.id, result: { turnId: frame.params.expectedTurnId } }));
        return;
      }
      if (frame.method === "turn/start") {
        const current = sessions.get(frame.params.threadId)!;
        if (frame.params.clientUserMessageId === "msg-native-refused") {
          socket.send(JSON.stringify({ id: frame.id, error: { code: -32602, message: "Invalid fixture input" } }));
          return;
        }
        if (!current.loaded || current.archived) {
          socket.send(JSON.stringify({ id: frame.id, error: { code: -32600, message: "Thread is not loaded" } }));
          return;
        }
        if (Object.hasOwn(frame.params, "permissions")) current.permissions = frame.params.permissions ?? null;
        if (Object.hasOwn(frame.params, "approvalPolicy")) current.approvalPolicy = frame.params.approvalPolicy ?? null;
        const turnId = `turn-${++seq}`;
        const userItem = {
          id: `u-${seq}`,
          type: "userMessage",
          clientId: frame.params.clientUserMessageId ?? null,
          content: frame.params.input ?? [],
        };
        const agentItem = {
          id: `a-${seq}`,
          type: "agentMessage",
          text: "ack",
          phase: "final_answer",
          delivery: null,
          questions: null,
          memoryCitation: null,
        };
        current.turns.push({ id: turnId, status: "completed", error: null, items: [userItem, agentItem] });
        await appendFile(rollout(current.id, current.archived), [
          { type: "turn_context", timestamp: "2026-11-30T00:00:01.000Z", payload: { turn_id: turnId, model: "gpt-test" } },
          { type: "response_item", timestamp: "2026-11-30T00:00:02.000Z", payload: { type: "message", role: "user", content: userItem.content } },
          { type: "response_item", timestamp: "2026-11-30T00:00:03.000Z", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "ack" }] } },
        ].map(row => JSON.stringify(row)).join("\n") + "\n");
        socket.send(JSON.stringify({ id: frame.id, result: { turn: { id: turnId } } }));
        const held = holdCompletion?.id === frame.params.clientUserMessageId ? holdCompletion.gate : undefined;
        queueMicrotask(() => {
          void (async () => {
            for (const client of nativeWs.clients) {
              client.send(JSON.stringify({ method: "turn/started", params: { threadId: current.id, turn: { id: turnId } } }));
              client.send(JSON.stringify({ method: "item/started", params: { threadId: current.id, turnId, item: userItem } }));
              client.send(JSON.stringify({ method: "item/completed", params: { threadId: current.id, turnId, item: userItem } }));
              client.send(JSON.stringify({ method: "item/started", params: { threadId: current.id, turnId, item: agentItem } }));
              client.send(JSON.stringify({ method: "item/completed", params: { threadId: current.id, turnId, item: agentItem } }));
            }
            if (held) await held;
            if (frame.params.clientUserMessageId === staleActiveReadAfter && staleActiveReadAfter !== undefined) {
              staleActiveReadAfter = undefined;
              staleActiveThread = current.id;
            }
            for (const client of nativeWs.clients)
              client.send(JSON.stringify({
                method: "turn/completed",
                params: { threadId: current.id, turn: { id: turnId, status: "completed", error: null } },
              }));
          })();
        });
        return;
      }
      socket.send(JSON.stringify({ id: frame.id, result: {} }));
    });
  });

  await Promise.all([
    new Promise<void>((r) => coreHttp.listen(coreSock, r)),
    new Promise<void>((r) => nativeHttp.listen(nativeSock, r)),
  ]);

  // Production receiver and capsule path in front of the fake native server;
  // the vault side is a fixture and uses only synthetic values.
  const projectBindings = new Map<string, string | null>();
  const creationReservations = new Map<string, any>();
  const environmentIssuer = new EnvironmentLaunchIssuer();
  const environmentInstance = "server:test:codex";
  let aliceValueLength = 8;
  const admissionFor = (locator: any) => {
    if (locator.kind === "creation") {
      const reservation = creationReservations.get(locator.operationId);
      if (!reservation?.pending) throw Error("environment_launch_unavailable");
      return {
        kind: "creation", account: "actor:human://fixture/alice", actorGeneration: 1, membershipRevision: 0,
        hostId: "local-codex", operationId: locator.operationId, source: reservation.source, incarnation: "inc-1",
      };
    }
    const bob = String(locator.inputId).includes("bob");
    return {
      kind: "turn", account: `actor:human://fixture/${bob ? "bob" : "alice"}`, actorGeneration: 1, membershipRevision: 0,
      hostId: "local-codex", threadId: locator.threadId, inputId: locator.inputId,
      executionId: `exec:${locator.inputId}`, leaseGeneration: 1, turnId: null, incarnation: "inc-1",
    };
  };
  const environmentProject = (locator: any) => {
    if (locator.kind === "turn") return projectBindings.get(locator.threadId) ?? null;
    const reservation = creationReservations.get(locator.operationId);
    return reservation?.source ? projectBindings.get(reservation.source) ?? null : reservation?.projectId ?? null;
  };
  let failRecoverLaunch = false;
  const turnAdmission = (locator: { hostId: "local-codex"; threadId: string; inputId: string }) => {
    return codexTurnAdmission(turnAuthority, locator);
  };
  const environmentValues = (account: string, projectId: string | null) => ({
    SHARED_KEY: projectId === "alpha" ? "synthetic-project-value-with-more-length" : "synthetic-personal",
    OWNER_KEY: (account.endsWith("/bob") ? "b" : "a").repeat(account.endsWith("/bob") ? 15 : aliceValueLength),
    PERSONAL_ONLY: "synthetic-personal-present",
    ...(account.endsWith("/bob") ? { BOB_ONLY: "bob-only-value" } : { ALICE_ONLY: "alice-only-value" }),
  });
  const environmentPort = {
    instance: environmentInstance,
    async reserveCreation(request: any) {
      creationReservations.set(request.operationId, { ...request, pending: true });
    },
    async settleCreation(operationId: string, outcome: string) {
      const reservation = creationReservations.get(operationId);
      if (reservation) Object.assign(reservation, { pending: false, outcome });
    },
    async launch(target: any, locator: any) {
      if (locator.kind === "turn" && locator.inputId === "msg-recover" && failRecoverLaunch) {
        failRecoverLaunch = false;
        throw Error("environment_launch_unavailable");
      }
      const admission = locator.kind === "turn" ? turnAdmission(locator) : admissionFor(locator);
      if (!admission) return { context: null };
      const context = { version: 2 as const, admission };
      return {
        context,
        capsule: environmentIssuer.seal(target, context, () =>
          environmentValues(admission.account, environmentProject(locator)), () => {}),
      };
    },
  };
  const environmentReceiver = createCodexEnvironmentLaunch({
    issuer: environmentIssuer.key,
    instance: environmentInstance,
    admission: async (locator) => locator.kind === "turn" ? turnAdmission(locator) : admissionFor(locator),
    incarnation: async () => "inc-1",
  });
  const environmentRelay = await startOrchestrationCallbackRelay(relaySock, nativeSock, { environment: environmentReceiver });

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
  const openBridgeHost = (withShellCli = true) => BridgeHost.open({
    path: join(root, "engine-host.sqlite"),
    policy: { id: "server-single-stack-test", capacity: { cpuMillis: 16000, memoryBytes: 32 * 1024 ** 3 } },
    backend: localTestBackend(),
    ...(withShellCli ? { executionCli: {
      async issue(source: any) {
        assert.ok(String(source.credential).length > 0);
        return { environment: { OPENCRAFT_THREAD_CLI: legacyLauncher }, async revoke() {} };
      },
    } } : {}),
  });
  let bridgeHost = await openBridgeHost();
  let attachment = await attachGateway(bridgeHost, bridgeToken);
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

  let collabCalls = 0;
  let managedCollaboration: Collaboration | undefined;
  let managedRestore: ReturnType<typeof createWorkspaceQueueRestorer> | undefined;
  let beforeManagedRestore: ((threadId: string, inputId: string, submission: ExecutionSubmission | undefined) => void) | undefined;
  const scopedSessionInputs = new Map<string, string>();
  const retiredSessionInputs: [string, string][] = [];
  const mcpPreparedInputs = new Set<string>();
  const managedWorkspace = join(root, "new-codex-workspaces");
  const ordinaryCwd = join(managedWorkspace, "thread-" + "a".repeat(64));
  const scheduledCwd = join(managedWorkspace, "thread-" + "b".repeat(64));
  await Promise.all([mkdir(ordinaryCwd, { recursive: true }), mkdir(scheduledCwd, { recursive: true })]);
  let bridgeIdentities: ReturnType<import("../../apps/opencraft-daemon/src/codex-provider-bridge.js").CodexProviderBridge["threadIdentities"]>;
  const openGateway = () => createServerCodexBridgeHost({
    observeThreadIdentities: (identities) => { bridgeIdentities = identities; },
    allocatePrivateWorkspace: async () => ordinaryCwd,
    authorizePrivateWorkspace: (input, receipt, readRetainedCwd) => authorizeManagedCodexSelection(managedWorkspace, input, receipt, readRetainedCwd),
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
      sign: (s) => JSON.stringify(s),
      sessionMcp: async (session) => {
        const inputId = String(session.execution?.inputId ?? "");
        if (["msg-alice-1", "msg-clear-mcp", "msg-mcp-fail"].includes(inputId)) {
          const nativeId = bridgeIdentities.toNative(session.threadId);
          assert.ok(nativeId && nativeId !== session.threadId);
          const owner = turnAuthority.sessionOwner({
            hostId: "local-codex", threadId: nativeId, inputId, executionId: session.execution?.executionId,
          }, "pending");
          assert.equal(owner?.actorId, "human://fixture/alice");
          assert.equal(owner?.executionId, session.execution?.executionId);
          mcpPreparedInputs.add(inputId);
        }
        if (inputId === "msg-mcp-fail") throw Error("session_mcp_unavailable");
        if (inputId === "msg-clear-mcp" || inputId.startsWith("schedule:")) return null;
        if (inputId === "msg-full-mode" || inputId === "msg-bob-1") {
          const prior = scopedSessionInputs.get(session.threadId);
          if (prior && prior !== inputId) throw Error("Execution capability reservation is already bound");
          scopedSessionInputs.set(session.threadId, inputId);
        }
        return {
          enabled: true,
          url: inputId.includes("bob") ? "http://127.0.0.1:9/bob-session" : "http://127.0.0.1:9/alice-session",
        };
      },
      completed: (threadId: string, inputId: string) => {
        if (scopedSessionInputs.get(threadId) !== inputId) return;
        scopedSessionInputs.delete(threadId);
        retiredSessionInputs.push([threadId, inputId]);
      },
      started: (threadId, inputId, turnId) => managedCollaboration?.executionStarted(threadId, inputId, turnId),
    },
    codexDataDirectory: join(root, "codex"),
    createThreadMetadata: createThreadParticipantsMetadata(),
    artifactDirectory: join(root, "artifacts"),
    environmentLaunch: environmentPort,
    environmentMetadata: {
      project: async (_hostId, threadId) => projectBindings.get(threadId) ?? null,
      bind: async (_hostId, threadId, projectId) => { projectBindings.set(threadId, projectId); },
    },
    createExecutionGit: () => ({
      reserve: async () => ({ ready: async () => {}, overlay: () => ({}) }),
      prepare: async () => { throw Error("unused"); },
      close: async () => {},
    }),
    collaborationInput: {
      mode: id => managedCollaboration?.inputMode(id) ?? (id === 'actor-input:offline-request' ? 'queue' : null),
      authorize: (threadId, id, mode, expectedTurnId) => managedCollaboration
        ? managedCollaboration.authorizeInput(threadId, id, mode, expectedTurnId)
        : id === 'actor-input:offline-request' && mode === 'queue',
    },
    collaboration: {
      command: async (_actor, body) => {
        collabCalls++;
        return { echoedAction: body.action };
      },
      authorize: () => {},
      topology: (id) =>
        id.startsWith("bridge:codex:orch-") ? { parentThreadId: "bridge:codex:parent", visibility: "visible" } : null,
      restoreScheduledSubmission: (_thread, actorContext) => {
        assert.equal(actorContext.actorId, "human://fixture/alice");
        return { sender: null, actorContext, validUntil: actorContext.expiresAt, automatedExecution: true };
      },
      restoreWorkspaceSubmission: async (threadId: string, inputId: string, submission: ExecutionSubmission | undefined) => {
        if (managedRestore) {
          beforeManagedRestore?.(threadId, inputId, submission);
          return managedRestore(threadId, inputId, submission);
        }
        const context = submission?.human?.actorId === "human://fixture/bob" ? bobContext : aliceContext;
        return {
          ...context,
          validUntil: Date.now() + 60_000,
          actorContext: { ...context.actorContext, expiresAt: Date.now() + 60_000 },
        };
      },
    },
  });

  let host = openGateway();
  t.after(async () => {
    await host.close();
    if (attachment.server.listening) await attachment.close();
    await bridgeHost.close();
    environmentReceiver.close();
    turnAuthority.close();
    await environmentRelay.close();
    for (const client of nativeWs.clients) client.terminate();
    nativeWs.close();
    await Promise.all([
      new Promise<void>((r) => nativeHttp.close(() => r())),
      new Promise<void>((r) => coreHttp.close(() => r())),
    ]);
    await rm(root, { recursive: true, force: true });
  });

  await host.connect();
  const replies = new Map<string | number, any>();
  const bridgeFrames: string[] = [];
  const consoleLines: string[] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    consoleLines.push(args.map(String).join(" "));
    originalConsoleError(...args);
  };
  t.after(() => { console.error = originalConsoleError; });
  const collectReplies = (raw: string) => {
    bridgeFrames.push(raw);
    const frame = JSON.parse(raw);
    if (frame.id !== undefined && frame.method === undefined) replies.set(frame.id, frame);
  };
  host.subscribeMessage(collectReplies);

  const rpc = async (id: string, method: string, params: Record<string, unknown>, context: any = { sender: null }, client = "web-1") => {
    await host.sendWithContext(
      JSON.stringify({ jsonrpc: "2.0", id, method, params, [LOGICAL_CLIENT_FIELD]: client }),
      context,
    );
    for (let i = 0; i < 200; i++) {
      if (replies.has(id)) {
        const reply = replies.get(id)!;
        replies.delete(id);
        if (reply.error) throw Object.assign(new Error(reply.error.message), reply.error);
        return reply.result;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error(`Timeout waiting for ${method}`);
  };

  const aliceContext = {
    sender: { kind: "employee" as const, loginName: "alice" },
    executionPrincipal: { provider: "local", subject: "alice", loginName: "alice" },
    validUntil: Date.now() + 300_000,
    actorContext: { actorId: "human://fixture/alice", generation: 1, credentialId: null, expiresAt: Date.now() + 300_000 },
  };
  const aliceAltBindingContext = {
    sender: null,
    validUntil: Date.now() + 300_000,
    actorContext: { actorId: "human://fixture/alice", generation: 1, credentialId: null, expiresAt: Date.now() + 300_000 },
  };
  const bobContext = {
    sender: { kind: "employee" as const, loginName: "bob" },
    executionPrincipal: { provider: "local", subject: "bob", loginName: "bob" },
    validUntil: Date.now() + 300_000,
    actorContext: { actorId: "human://fixture/bob", generation: 1, credentialId: null, expiresAt: Date.now() + 300_000 },
  };
  const bobActorOnlyContext = {
    sender: null,
    validUntil: Date.now() + 300_000,
    actorContext: { actorId: "human://fixture/bob", generation: 1, credentialId: null, expiresAt: Date.now() + 300_000 },
  };

  const init = await rpc(
    "1",
    "initialize",
    { clientInfo: { name: "test", version: "1" }, capabilities: {} },
    aliceContext,
  );
  assert.ok(init.capabilities.extensions["opencraft/collaboration"]);
  assert.deepEqual(init.capabilities.extensions["opencraft/thread-orchestration-view"], { version: 1 });

  // Collaboration RPC handled without CodexEngineAdapter.
  const collabRes = await rpc("2", COLLABORATION_METHOD, { action: "ping" }, aliceContext);
  assert.equal(collabCalls, 1);
  assert.deepEqual(collabRes, { echoedAction: "ping" });

  // Create Bridge thread, run turn with verified employee sender, and verify sender attribution on read.
  const aliceActorOnly = { ...aliceContext, executionPrincipal: undefined };
  const started = await rpc("3", "thread/start", { cwd: root, model: "gpt-test", projectId: "alpha" }, aliceActorOnly);
  const parentId = started.thread.id as string;
  assert.match(parentId, /^bridge:codex:/);

  await rpc(
    "4",
    "turn/start",
    { threadId: parentId, clientUserMessageId: "msg-alice-1", permissions: "alice-sandbox", input: [{ type: "text", text: "hi" }] },
    aliceActorOnly,
  );
  await new Promise((r) => setTimeout(r, 150));
  const history = await rpc("5", "thread/read", { threadId: parentId, includeTurns: true }, aliceContext);
  const userItems = history.thread.turns.flatMap((turn: any) =>
    turn.items.filter((i: any) => i.type === "userMessage"),
  );
  assert.equal(userItems.length, 1);
  assert.deepEqual(userItems[0].sender, { kind: "employee", loginName: "alice" });

  // First-turn injection: the project-scoped synthetic value wins over the
  // personal same-name value; assertions inspect presence/length only.
  const nativeParent = [...sessions.values()][0]!;
  assert.ok(nativeParent.env?.PERSONAL_ONLY?.length);
  assert.ok(nativeParent.env?.SHARED_KEY && nativeParent.env.SHARED_KEY.length > "synthetic-personal".length);
  assert.equal(nativeParent.env?.OWNER_KEY?.length, 8);

  await t.test("the server bridge admits only allocator-owned selection of a managed workspace", async () => {
    const retained = await rpc("managed-ordinary", "thread/start", { model: "gpt-test" }, aliceActorOnly);
    const threadId = retained.thread.id;
    assert.equal(retained.thread.cwd, ordinaryCwd);
    for (const [idx, cwd] of [managedWorkspace, ordinaryCwd, scheduledCwd].entries()) {
      await assert.rejects(rpc(`managed-explicit-${idx}`, "thread/start", {
        cwd, runtimeWorkspaceRoots: [cwd], managedCodexWorkspace: cwd, managedCodexSourceThreadId: threadId,
      }, aliceActorOnly), { code: -32602 });
    }
    const scheduled = await rpc("managed-scheduled", "thread/start", {
      cwd: scheduledCwd, runtimeWorkspaceRoots: [scheduledCwd],
    }, { ...aliceActorOnly, managedCodexWorkspace: scheduledCwd });
    assert.equal(scheduled.thread.cwd, scheduledCwd);
    await assert.rejects(rpc("managed-settings-explicit", "thread/settings/update", {
      threadId, cwd: managedWorkspace,
    }, aliceActorOnly), { code: -32602 });
    const header = await rpc("managed-header", "thread/read", { threadId, includeTurns: false }, aliceActorOnly);
    assert.equal(typeof header.thread.path, "string");
    const resumed = await rpc("managed-resume", "thread/resume", {
      threadId, cwd: ordinaryCwd, path: header.thread.path, excludeTurns: true,
    }, aliceActorOnly);
    assert.equal(resumed.thread.cwd, ordinaryCwd);
    await assert.rejects(rpc("managed-fork-by-path", "thread/fork", {
      threadId, path: header.thread.path,
    }, aliceActorOnly), { code: -32602 });
    await assert.rejects(rpc("managed-fork-by-history", "thread/fork", {
      threadId, history: [],
    }, aliceActorOnly), { code: -32602 });
    await assert.rejects(rpc("managed-fork-other", "thread/fork", {
      threadId, cwd: scheduledCwd,
    }, aliceActorOnly), { code: -32602 });
    const fork = await rpc("managed-fork-own", "thread/fork", {
      threadId, cwd: ordinaryCwd, workspaceFork: { kind: "side-chat", intentId: "managed-fork" }, excludeTurns: true,
    }, aliceActorOnly);
    assert.notEqual(fork.thread.id, threadId);
    assert.equal(fork.thread.cwd, ordinaryCwd);
    const input = [{ type: "text", text: "managed retained schedule" }];
    await assert.rejects(rpc("managed-turn-other", "turn/start", { threadId, cwd: scheduledCwd,
      clientUserMessageId: "managed-foreign-input", input }, aliceActorOnly), { code: -32602 });
    const submitted = await rpc("managed-turn-own", "turn/start", { threadId, cwd: ordinaryCwd,
      clientUserMessageId: "managed-retained-input", input }, aliceActorOnly);
    assert.ok(submitted.turn.id);
  });

  await t.test("opted-in Hands preserves full-access project forks by path or history", async (rt) => {
    const metadata = await rpc("project-fork-header", "thread/read", { threadId: parentId, includeTurns: false }, aliceActorOnly);
    assert.equal(typeof metadata.thread.path, "string");
    const selectors = [{ path: metadata.thread.path }, { history: [] }];
    for (const [index, selector] of selectors.entries()) {
      const reply = await rpc(`project-fork-selector-${index}`, "thread/fork", {
        threadId: parentId, sandbox: "danger-full-access", ...selector,
      }, aliceActorOnly);
      assert.notEqual(reply.thread.id, parentId);
      assert.equal(reply.thread.cwd, root);
      assert.equal(reply.sandbox.type, "dangerFullAccess");
      assert.deepEqual(forkSelectors.at(-1), { path: undefined, history: selector.history });
    }
    await assert.rejects(rpc("project-fork-managed-destination", "thread/fork", {
      threadId: parentId, path: metadata.thread.path, cwd: ordinaryCwd,
    }, aliceActorOnly), { code: -32602 });
    const unrelatedPath = join(root, "unrelated-fixture-rollout.jsonl");
    rt.after(() => rm(unrelatedPath, { force: true }));
    await writeFile(unrelatedPath, "{}\n");
    const before = forkSelectors.length;
    await assert.rejects(rpc("project-fork-unrelated-path", "thread/fork", {
      threadId: parentId, path: unrelatedPath,
    }, aliceActorOnly), { code: -32602 });
    assert.equal(forkSelectors.length, before, "an unrelated path must not silently fork the admitted thread");
  });

  await t.test("unadopted fork sources use the server's native metadata before reaching its read-only fallback", async (rt) => {
    const seed = async (cwd: string) => {
      const id = `native-${++seq}`, path = rollout(id, false);
      sessions.set(id, { id, cwd, loaded: true, archived: false, turns: [] });
      busyForkSources.add(id); // Exclusive Bridge adoption requires an idle source.
      rt.after(async () => {
        busyForkSources.delete(id);
        sessions.delete(id);
        await rm(path, { force: true });
      });
      await writeFile(path, JSON.stringify({ type: "session_meta", timestamp: "2026-11-30T00:00:00.000Z",
        payload: { id, cwd, model_provider: "fixture-provider", history_mode: "paginated" } }) + "\n");
      return { id, path };
    };
    const ordinary = await seed(root), managed = await seed(ordinaryCwd);
    await assert.rejects(rpc("unadopted-project-fork", "thread/fork", {
      threadId: ordinary.id, path: ordinary.path,
    }, aliceActorOnly), { code: -32601, message: "This conversation is not available for that operation" });
    await assert.rejects(rpc("unadopted-project-to-managed", "thread/fork", {
      threadId: ordinary.id, cwd: ordinaryCwd, history: [],
    }, aliceActorOnly), { code: -32602 });
    await assert.rejects(rpc("unadopted-managed-fork", "thread/fork", {
      threadId: managed.id, path: managed.path,
    }, aliceActorOnly), { code: -32602 });
  });

  await t.test("recoverable side chats apply their settings and resume through a new client", async () => {
    const extensions = init.capabilities.extensions;
    const lifecycle = extensions[OPENCRAFT_THREAD_LIFECYCLE_EXTENSION];
    assert.equal(lifecycle.sideChatSettings, true);
    assert.equal(lifecycle.fork, true);
    assert.equal(lifecycle.unsubscribe, true);
    const provider = extensions["opencraft/execution-engines"].providers.find(
      (entry: { id: string }) => entry.id === "codex-bridge",
    );
    assert.deepEqual(provider?.extensions[OPENCRAFT_THREAD_LIFECYCLE_EXTENSION], lifecycle);

    const sideChat = await rpc("side-chat-fork", "thread/fork", {
      threadId: parentId, cwd: root, ephemeral: false, excludeTurns: true, deferGoalContinuation: true,
      workspaceFork: { kind: "side-chat", intentId: "fixture-side-chat" },
    }, aliceContext);
    const childId = sideChat.thread.id;
    assert.notEqual(childId, parentId);
    const collaborationMode = {
      mode: "default",
      settings: { model: sideChat.model, reasoning_effort: null, developer_instructions: sideChatInstructions },
    };
    await rpc("side-chat-attach", "thread/resume", { threadId: childId, excludeTurns: true }, aliceContext);
    await rpc("side-chat-settings", "thread/settings/update", { threadId: childId, collaborationMode }, aliceContext);
    assert.equal(sideChatSettingsRequests.length, 1);
    assert.notEqual(sideChatSettingsRequests[0]?.threadId, nativeParent.id);
    assert.deepEqual(sideChatSettingsRequests[0]?.collaborationMode, collaborationMode);
    await rpc("side-chat-detach", "thread/unsubscribe", { threadId: childId }, aliceContext);

    await rpc("side-chat-refresh-init", "initialize", {}, aliceContext, "web-refresh");
    const resumed = await rpc("side-chat-refresh-resume", "thread/resume", {
      threadId: childId, excludeTurns: true,
    }, aliceContext, "web-refresh");
    assert.equal(resumed.thread.id, childId);
    assert.equal(sideChatSettingsRequests.length, 1);
    await rpc("side-chat-refresh-detach", "thread/unsubscribe", { threadId: childId }, aliceContext, "web-refresh");
  });

  // A new turn in the existing Bridge session refreshes the current values.
  aliceValueLength = 13;
  await rpc(
    "env-refresh",
    "turn/start",
    { threadId: parentId, clientUserMessageId: "msg-alice-refresh", input: [{ type: "text", text: "again" }] },
    aliceContext,
  );
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(nativeParent.env?.OWNER_KEY?.length, 13);
  assert.equal(nativeParent.mcp?.url, "http://127.0.0.1:9/alice-session");
  assert.equal(nativeParent.permissions, "alice-sandbox");
  // A bounded scheduled Turn uses the same Human but clears the preceding
  // Turn's personal environment, even if the caller still has a login hint.
  await rpc("save-schedule", "opencraft/schedules/save", {
    threadId: parentId, expectedRevision: 0, prompt: "scheduled", nextRunAt: Date.now(),
    intervalMinutes: null, timeZone: "UTC",
  }, aliceActorOnly);
  await until(
    () => rpc("read-schedule", "opencraft/schedules/read", { threadId: parentId }, aliceActorOnly),
    (view) => view.runs.some((run: { state: string }) => run.state === "completed"),
  );
  assert.equal(nativeParent.env?.PERSONAL_ONLY, undefined);
  assert.equal(nativeParent.env?.ALICE_ONLY, undefined);

  const bobQueued = await rpc("bob-queue", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-bob-queue", permissions: "bob-sandbox",
    input: [{ type: "text", text: "bob-queued" }],
  }, bobContext);
  assert.ok(bobQueued.queuedSubmission.id);
  await until(async () => nativeParent.turns, turns =>
    turns.some(turn => turn.items.some((item: { clientId?: string }) => item.clientId === "msg-bob-queue")));
  assert.equal(nativeParent.mcp?.url, "http://127.0.0.1:9/bob-session");
  assert.equal(nativeParent.permissions, "bob-sandbox");
  assert.equal(nativeParent.env?.BOB_ONLY, "bob-only-value");
  assert.equal(nativeParent.env?.ALICE_ONLY, undefined);
  const refused = await rpc("native-refused-add", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-native-refused", input: [{ type: "text", text: "refused" }],
  }, aliceContext);
  const refusedId = refused.queuedSubmission.id;
  const refusedRow = await until(
    () => rpc("native-refused-find", "thread/queue/find", { threadId: parentId, queuedSubmissionId: refusedId }, aliceContext),
    (value) => value.queuedSubmission?.delivery.nativeAdmission === "rejected",
  );
  assert.equal(refusedRow.queuedSubmission.state, "closed");
  const refusedPage = await rpc("native-refused-list", "thread/queue/list", {
    threadId: parentId, receiptTurnIds: [],
  }, aliceContext);
  const failed = refusedPage.data.find((row: { id: string }) => row.id === refusedId);
  assert.equal(failed?.pausedReason, "delivery-rejected");
  assert.deepEqual(failed?.actions, { edit: false, delete: true, start: false, reorder: false });
  assert.equal(refusedRow.queuedSubmission.delivery.nativeAdmission, "rejected");
  assert.equal(refusedRow.queuedSubmission.targetTurnId, null);
  // Wait for the Gateway to consume the Bridge Host's definitive refusal.
  const leaseDb = new DatabaseSync(join(root, "codex", "opencraft-host-state.sqlite"), { readOnly: true });
  try {
    const query = leaseDb.prepare("SELECT state, turn_id FROM execution_leases WHERE input_id=?");
    const leases = await until(() => Promise.resolve(query.all("msg-native-refused")),
      rows => rows.length > 0 && rows.every(row => row.state !== "pending"));
    assert.deepEqual(leases.map(row => [row.state, row.turn_id]), [["rejected", null]]);
  } finally { leaseDb.close(); }
  assert.ok(!nativeParent.turns.some(turn => turn.items.some(item => item.clientId === "msg-native-refused")));
  assert.equal((await bridgeHost.maintenance()).queued, 0, "a visible failure cannot block drain");
  await rpc("native-refused-cancel", "thread/queue/delete", { threadId: parentId, queuedSubmissionId: refusedId }, aliceContext);
  await t.test("a different steer refused while a previous input awaits native evidence stops counting toward drain", async () => {
    const { thread } = await rpc("create-distinct-steer-thread", "thread/start", { cwd: root }, aliceContext);
    const threadId = thread.id as string;
    const native = [...sessions.values()].at(-1)!;
    const release = Promise.withResolvers<void>();
    const input = [{ type: "text", text: "synthetic" }];
    holdCompletion = { id: "hold-distinct-steer-turn", gate: release.promise };
    let nativeTurn: (typeof native.turns)[number] | undefined;
    try {
      const { turn } = await rpc("start-distinct-steer-turn", "turn/start", {
        threadId, clientUserMessageId: holdCompletion.id, input,
      }, aliceContext);
      nativeTurn = native.turns.at(-1);
      const add = async (clientUserMessageId: string) => (await rpc(`add-${clientUserMessageId}`, "thread/queue/add", {
        threadId, clientUserMessageId, input,
      }, aliceContext)).queuedSubmission.id as string;
      const steer = (id: string) => rpc(`steer-${id}`, "thread/queue/steer", {
        threadId, queuedSubmissionId: id, expectedTurnId: turn.id,
      }, aliceContext);
      const initial = {
        serverId: "server:test:codex", threadId, commandId: "original-steer-before-native-evidence",
        method: "turn/steer" as const, params: { inputId: "first-steer-without-evidence",
          clientRequestId: "first-steer-without-evidence", expectedTurnId: nativeTurn!.id, input },
      };
      await bridgeHost.accept(initial);
      await until(() => bridgeHost.query(initial.commandId), receipt => receipt?.state === "accepted");
      const refused = await add("second-steer-before-evidence");
      await assert.rejects(steer(refused), /Another input is pending/);
      const ids = (await rpc("list-refused-steer", "thread/queue/list", { threadId }, aliceContext));
      assert.equal(ids.data.find((row: { id: string }) => row.id === refused)?.pausedReason, "delivery-rejected");
      const found = await rpc("find-refused-steer", "thread/queue/find", {
        threadId, queuedSubmissionId: refused,
      }, aliceContext);
      assert.equal(found.queuedSubmission.state, "closed");
      assert.equal(found.queuedSubmission.delivery.nativeAdmission, "rejected");
      assert.equal((await bridgeHost.maintenance()).queued, 0);
      await assert.rejects(steer(refused), /Queued message is unavailable/);
      const duplicate = await add(initial.params.inputId);
      const priorRow = (await rpc("find-before-duplicate", "thread/queue/find", {
        threadId, queuedSubmissionId: duplicate,
      }, aliceContext)).queuedSubmission;
      await assert.rejects(steer(duplicate), { code: -32005 });
      const duplicateRow = (await rpc("find-duplicate-steer", "thread/queue/find", {
        threadId, queuedSubmissionId: duplicate,
      }, aliceContext)).queuedSubmission;
      assert.equal(duplicateRow.state, "unknown", "the original input's custody is still unconfirmed in the queue");
      const duplicateKey = createHash("sha256").update(JSON.stringify([
        JSON.stringify([initial.serverId, threadId]), initial.params.inputId, nativeTurn!.id, priorRow.delivery.revision + 1,
      ])).digest("hex");
      assert.equal((await bridgeHost.query("queue-steer:" + duplicateKey))?.state, "rejected", "the duplicate attempt did not start a new unknown command");
      assert.deepEqual(nativeSteers, ["first-steer-without-evidence"]);
      assert.equal((await rpc("dismiss-refused-steer", "thread/queue/delete", {
        threadId, queuedSubmissionId: refused,
      }, aliceContext)).deleted, true);
    } finally {
      if (nativeTurn && nativeSteers.includes("first-steer-without-evidence")) {
        const item = { id: "first-steer-item", type: "userMessage", clientId: "first-steer-without-evidence", content: input };
        nativeTurn.items.push(item);
        for (const socket of nativeWs.clients)
          socket.send(JSON.stringify({ method: "item/completed", params: { threadId: native.id, turnId: nativeTurn.id, item } }));
      }
      release.resolve();
      holdCompletion = undefined;
    }
    const next = (await rpc("add-after-duplicate", "thread/queue/add", {
      threadId, clientUserMessageId: "after-duplicate", input,
    }, aliceContext)).queuedSubmission.id;
    await until(() => rpc("find-after-duplicate", "thread/queue/find", {
      threadId, queuedSubmissionId: next,
    }, aliceContext), value => value.queuedSubmission.state === "delivered");
  });
  const fullMode = await rpc("full-mode", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-full-mode", permissions: "opencraft:permission-mode:full",
    input: [{ type: "text", text: "full-mode" }],
  }, aliceContext);
  assert.ok(fullMode.queuedSubmission.id);
  await until(async () => nativeParent.permissions, value => value === ':danger-full-access');
  assert.equal(nativeParent.permissions, ":danger-full-access");
  assert.equal(nativeParent.approvalPolicy, "never");
  const cleared = await rpc("clear-mcp", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-clear-mcp",
    input: [{ type: "text", text: "cleared-mcp" }],
  }, aliceContext);
  assert.ok(cleared.queuedSubmission.id);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(nativeParent.mcp?.enabled, false);
  assert.ok(mcpPreparedInputs.has("msg-clear-mcp"));
  assert.equal(nativeParent.permissions, null);
  assert.equal(nativeParent.approvalPolicy, "on-request");
  const mcpFailed = await rpc("mcp-fail", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-mcp-fail", permissions: "alice-sandbox",
    input: [{ type: "text", text: "mcp-failed" }],
  }, aliceContext);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(mcpPreparedInputs.has("msg-mcp-fail"));
  const mcpFailedList = await rpc("mcp-fail-list", "thread/queue/list", { threadId: parentId }, aliceContext);
  assert.equal(mcpFailedList.data?.find((row: { id: string }) => row.id === mcpFailed.queuedSubmission.id)?.pausedReason, "delivery-failed");
  await rpc("mcp-fail-delete", "thread/queue/delete", {
    threadId: parentId, queuedSubmissionId: mcpFailed.queuedSubmission.id,
  }, aliceContext);

  // In the shared session, Bob's own turn is delivered under Bob's account,
  // not the creator's account.
  assert.deepEqual(retiredSessionInputs, [[parentId, "msg-full-mode"]],
    "the settled queued turn retires its exact MCP binding before the next direct input");
  await rpc(
    "env-bob",
    "turn/start",
    { threadId: parentId, clientUserMessageId: "msg-bob-1", input: [{ type: "text", text: "bob" }] },
    bobContext,
  );
  await until(async () => retiredSessionInputs.length, count => count === 2);
  assert.deepEqual(retiredSessionInputs.at(-1), [parentId, "msg-bob-1"]);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(nativeParent.env?.OWNER_KEY?.length, 15);
  assert.equal(nativeParent.env?.BOB_ONLY, "bob-only-value");
  assert.equal(nativeParent.env?.ALICE_ONLY, undefined);
  const releaseGate = Promise.withResolvers<void>();
  holdCompletion = { id: "msg-gate", gate: releaseGate.promise };
  await rpc("gate-turn", "turn/start", {
    threadId: parentId, clientUserMessageId: "msg-gate", input: [{ type: "text", text: "gate" }],
  }, aliceContext);
  await new Promise((r) => setTimeout(r, 200));
  const recoverAdd = await rpc("recover-add", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-recover", input: [{ type: "text", text: "recover-me" }],
  }, aliceContext);
  const later = await rpc("later-add", "thread/queue/add", {
    threadId: parentId, clientUserMessageId: "msg-alice-later", permissions: "alice-sandbox",
    input: [{ type: "text", text: "alice-later" }],
  }, aliceContext);
  await new Promise((r) => setTimeout(r, 300));
  const heldList = await rpc("held-list", "thread/queue/list", { threadId: parentId }, aliceContext);
  assert.equal(heldList.data?.find((row: { id: string }) => row.id === recoverAdd.queuedSubmission.id)?.pausedReason, "server-dispatch");
  assert.equal(heldList.data?.find((row: { id: string }) => row.id === later.queuedSubmission.id)?.pausedReason, "server-dispatch");
  const heldLeaseDb = new DatabaseSync(join(root, "codex", "opencraft-host-state.sqlite"), { readOnly: true });
  try {
    assert.deepEqual(heldLeaseDb.prepare("SELECT input_id FROM execution_leases WHERE input_id IN (?, ?)")
      .all("msg-recover", "msg-alice-later"), []);
  } finally { heldLeaseDb.close(); }
  failRecoverLaunch = true;
  releaseGate.resolve();
  holdCompletion = undefined;
  await new Promise((r) => setTimeout(r, 700));
  const recoverList = await rpc("recover-list", "thread/queue/list", { threadId: parentId }, aliceContext);
  const recoverRow = recoverList.data?.find((row: { id: string }) => row.id === recoverAdd.queuedSubmission.id);
  assert.equal(recoverRow?.pausedReason, "delivery-failed");
  await assert.rejects(rpc("bob-start-alice", "thread/queue/start", {
    threadId: parentId, queuedSubmissionId: recoverAdd.queuedSubmission.id,
  }, bobContext));
  await assert.rejects(rpc("bob-actor-only-start-alice", "thread/queue/start", {
    threadId: parentId, queuedSubmissionId: recoverAdd.queuedSubmission.id,
  }, bobActorOnlyContext));
  await assert.rejects(rpc("client-fail", "thread/queue/fail", {
    threadId: parentId, queuedSubmissionId: recoverAdd.queuedSubmission.id,
  }, aliceContext));
  const laterHistory = await rpc("later-read", "thread/read", { threadId: parentId, includeTurns: true }, aliceContext);
  assert.ok(laterHistory.thread.turns.some((turn: { items: { type: string; content?: { text?: string }[] }[] }) =>
    turn.items.some((item) => item.type === "userMessage" && item.content?.some((part) => part.text === "alice-later"))));
  const stillFailed = await rpc("recover-still", "thread/queue/list", { threadId: parentId }, aliceContext);
  assert.equal(stillFailed.data?.find((row: { id: string }) => row.id === recoverAdd.queuedSubmission.id)?.pausedReason, "delivery-failed");
  const beforeResume = await rpc("recover-before", "thread/read", { threadId: parentId, includeTurns: true }, aliceContext);
  assert.ok(!beforeResume.thread.turns.some((turn: { items: { type: string; content?: { text?: string }[] }[] }) =>
    turn.items.some((item) => item.type === "userMessage" && item.content?.some((part) => part.text === "recover-me"))));
  // The same Human Actor may retry their own held row from another verified login binding.
  await rpc("recover-retry", "thread/queue/retry", {
    threadId: parentId, queuedSubmissionId: recoverAdd.queuedSubmission.id, expectedTurnId: "unknown",
  }, aliceAltBindingContext);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(nativeParent.env?.OWNER_KEY?.length, aliceValueLength);
  assert.equal(nativeParent.env?.ALICE_ONLY, "alice-only-value");
  assert.equal(nativeParent.env?.BOB_ONLY, undefined);
  const finalHistory = await rpc("env-final-history", "thread/read", { threadId: parentId, includeTurns: true }, aliceContext);
  history.thread.turns = finalHistory.thread.turns;

  // The new Bridge hop relays only opaque references. Synthetic values and
  // capsules must not appear in Host/Gateway durability, frames or diagnostics.
  const rolloutFiles = (await readdir(nativeHome, { recursive: true }).catch(() => [] as string[]))
    .filter(path => String(path).endsWith(".jsonl"))
    .map(path => join(nativeHome, String(path)));
  const persisted = Buffer.concat(await Promise.all([
    join(root, "engine-host.sqlite"),
    join(root, "gateway-inbox.sqlite"),
    ...rolloutFiles,
  ].map(async path => await readFile(path).catch(() => Buffer.alloc(0)))));
  for (const marker of ["synthetic-project-value", "synthetic-personal", "env2."]) {
    assert.equal(persisted.includes(marker), false, `persisted Bridge state contains ${marker}`);
    assert.equal(bridgeFrames.join("\n").includes(marker), false, `Bridge frame contains ${marker}`);
    assert.equal(consoleLines.join("\n").includes(marker), false, `diagnostics contain ${marker}`);
  }

  // Orchestration prepare + idempotent create spawns a deterministic Bridge child thread directly.
  const orchContext = {
    sender: null,
    threadCreator: { actorId: "human://fixture/alice", displayName: "Alice" },
    orchestrationOperationId: "spawn-op-1",
    orchestrationCanAdmit: () => true,
  };
  const prepared = await rpc(
    "6",
    "opencraft/orchestration/prepare",
    { operationId: "spawn-op-1", threadId: parentId, arguments: { title: "Child worker" } },
    orchContext,
  );
  assert.equal(prepared.cwd, root);

  const child1 = await rpc(
    "7",
    "opencraft/orchestration/create",
    { operationId: "spawn-op-1", settings: prepared },
    orchContext,
  );
  const child2 = await rpc(
    "8",
    "opencraft/orchestration/create",
    { operationId: "spawn-op-1", settings: prepared },
    orchContext,
  );
  assert.equal(child1.threadId, child2.threadId);
  assert.match(child1.threadId, /^bridge:codex:orch-[0-9a-f]{32}$/);
  const childParticipants = await rpc("child-participants", THREAD_PARTICIPANTS_LIST, { threadIds: [child1.threadId] });
  assert.deepEqual(childParticipants.data[0]?.humanCreator, orchContext.threadCreator);
  assert.equal(childParticipants.data[0]?.creator, null);

  const childRead = await rpc("9", "thread/read", { threadId: child1.threadId, includeTurns: false }, aliceContext);
  assert.equal(childRead.thread.parentThreadId, "bridge:codex:parent");

  const openAppHost = () =>
    new AppHostServer({ physicalHostLifetime: "server", logicalClientRouting: true, createTransport: () => host });
  let appHost = openAppHost();
  t.after(() => appHost.close());
  await t.test("split managed queue delivers authorized tells, rejects revoked inputs and never replays unknown handoffs", async rt => {
    const managedRoot = join(root, "managed-collaboration");
    await mkdir(managedRoot);
    const actorStore = new ActorStore(join(managedRoot, "actors.sqlite"));
    const owner = actorStore.resolveHuman({ provider: "local", subject: "managed", displayName: "Managed test", expiresAt: Date.now() + 60_000 })!;
    {
      using projection = new DatabaseSync(join(root, "opencraft-server.sqlite"));
      projection.prepare("INSERT INTO actors VALUES (?,?,?,?)").run(owner.actorId, "human", 1, owner.generation);
      projection.prepare("INSERT INTO actor_members VALUES (?,?)").run(owner.actorId, 1);
    }
    const execution = createRoutedConversationExecution(() => appHost, { machineId: "test", engines: [] });
    let offset = 0;
    const now = () => Date.now() + offset;
    const deniedThreads = new Set<string>([child1.threadId]);
    const service = managedCollaboration = new Collaboration(join(managedRoot, "collaboration.sqlite"), actorStore,
      execution, now, () => true, undefined, (_actor, ref) => !deniedThreads.has(ref.threadId));
    managedRestore = createWorkspaceQueueRestorer(service, true);
    const runtime = new OrchestrationRuntimeWorker(join(managedRoot, "collaboration.sqlite"));
    await runtime.start();
    const broker = new ThreadOrchestrationBroker(service, createThreadOrchestrationExecution(() => appHost, {
      prepared: id => service.spawnPreparation(id),
    }), now, runtime);
    rt.after(async () => {
      beforeManagedRestore = undefined;
      managedRestore = undefined;
      managedCollaboration = undefined;
      await broker.close();
      await runtime.close();
      await service.close();
      actorStore.close();
    });
    const serverId = "server:test:codex";
    const { thread: managedParent } = await rpc("create-managed-parent", "thread/start", {}, aliceContext);
    assert.equal(managedParent.cwd, ordinaryCwd);
    const managedParentId = managedParent.id as string;
    service.authorizeExecution(owner, managedParentId, "managed-parent-input");
    service.executionStarted(managedParentId, "managed-parent-input", "managed-parent-turn");
    const scope = { serverId, threadId: managedParentId, execution: { inputId: "managed-parent-input" } };
    await assert.rejects(broker.cli(scope, { command: "tell", idempotencyKey: "denied",
      arguments: { reference: encodeConversationRef({ serverId, threadId: child1.threadId }), message: "forbidden" } }),
    { code: "conversation_action_denied" });

    const child = await broker.cli(scope, { command: "spawn", idempotencyKey: "spawn-managed",
      arguments: { title: "Managed collaboration child", prompt: "managed child initial input" } }) as { threadId: string };
    const ref = { serverId, threadId: child.threadId };
    const childNative = () => sessions.get(bridgeIdentities.toNative(child.threadId) ?? "");
    assert.equal(childNative()?.cwd, ordinaryCwd);
    const hasInput = (marker: string) => childNative()?.turns.find(turn => turn.items?.some((item: any) =>
      item.type === "userMessage" && item.content?.some((part: any) => part.text.includes(marker))));
    await until(async () => hasInput("managed child initial input")?.status, status => status === "completed");
    const tell = await broker.cli(scope, { command: "tell", idempotencyKey: "managed-tell",
      arguments: { reference: encodeConversationRef(ref), message: "managed child follow-up" } }) as { operationId: string };
    const turn = await until(async () => {
      await service.pump();
      return hasInput("managed child follow-up");
    }, turn => turn?.status === "completed");
    const op = service.orchestration.operationById(tell.operationId)!;
    const inputId = op.clientMessageId!;
    await assert.rejects(service.admittedExecution(child.threadId, inputId), { code: "execution_delegation_revoked" });
    await assert.rejects(service.executionContext(child.threadId, { inputId }), { code: "execution_delegation_revoked" });
    const nativeId = bridgeIdentities.toNative(child.threadId)!;
    using leasesDb = new DatabaseSync(join(root, "codex", "opencraft-host-state.sqlite"), { readOnly: true });
    const lease = new ExecutionLeaseStore(leasesDb).getSubmission(nativeId, inputId);
    assert.equal(lease?.human?.actorId, owner.actorId);
    assert.equal(lease?.personalCredentials, false);
    assert.equal(lease?.principal, null);
    assert.equal(service.usageSubmission(child.threadId, inputId)?.sourceKind, "system");
    assert.equal(service.usageSubmission(child.threadId, inputId)?.actorId, null);
    await broker.observe({ threadId: child.threadId, turnId: turn.id, rootTurnId: turn.id, state: "completed",
      summary: "Managed child completion notice" });
    offset += 5500;
    const managedParentNative = () => sessions.get(bridgeIdentities.toNative(managedParentId) ?? "");
    const notices = () => (managedParentNative()?.turns ?? []).filter(turn => turn.items?.some((item: any) => item.type === "userMessage"
      && item.content?.some((part: any) => part.text.includes("Managed child completion notice"))));
    await until(async () => {
      await broker.reconcile();
      await service.pump();
      return notices();
    }, values => values.some(turn => turn.status === "completed"));
    await broker.reconcile();
    assert.equal(notices().length, 1);
    const revokedMarker = "managed input revoked after Host queue admission";
    let revokedInputId: string | undefined;
    let queuedRestoreAttempts = 0;
    beforeManagedRestore = (threadId, id, saved) => {
      if (threadId !== child.threadId || !saved) return;
      queuedRestoreAttempts++;
      revokedInputId ??= id;
      deniedThreads.add(threadId);
    };
    const revoked = await broker.cli(scope, { command: "tell", idempotencyKey: "managed-revoked",
      arguments: { reference: encodeConversationRef(ref), message: revokedMarker } }) as { operationId: string };
    const revokedOperation = service.orchestration.operationById(revoked.operationId)!;
    const revokedRequestId = revokedOperation.clientMessageId!.replace(/^actor-input:/, "");
    const request = await until(async () => {
      await service.pump();
      return service.getRequest(owner, revokedRequestId);
    }, row => revokedInputId !== undefined && ["rejected", "unknown"].includes(String(row.state)));
    assert.equal(revokedInputId, revokedOperation.clientMessageId);
    assert.equal(request.turn_id, null);
    assert.equal(hasInput(revokedMarker), undefined);
    assert.throws(() => service.managedOrchestrationQueueContext(child.threadId, revokedInputId!),
      { code: "execution_delegation_revoked" });
    deniedThreads.delete(child.threadId);
    const attemptsBeforeReconciliation = queuedRestoreAttempts;
    await service.pump();
    await service.pump();
    assert.equal(queuedRestoreAttempts, attemptsBeforeReconciliation);
    assert.equal(hasInput(revokedMarker), undefined);
    assert.throws(() => service.managedOrchestrationQueueContext(child.threadId, revokedInputId!),
      { code: "execution_delegation_revoked" });

    // Expire only the source delegation as the next message reaches the Host,
    // leaving the original Human, target access and exact queue request intact.
    const sourceAuthority = service.delegation(managedParentId, "managed-parent-turn");
    using collaborationDb = new DatabaseSync(join(managedRoot, "collaboration.sqlite"));
    const sourceExpiry = collaborationDb.prepare("UPDATE conversation_authorities SET expires_at=? WHERE id=?");
    let unknownInputId: string | undefined;
    let unknownRestoreAttempts = 0;
    beforeManagedRestore = (threadId, id) => {
      if (threadId !== child.threadId) return;
      unknownRestoreAttempts++;
      unknownInputId ??= id;
      sourceExpiry.run(Date.now() - 1, sourceAuthority.id);
    };
    const unknownMarker = "managed input with an expired source delegation";
    const unknown = await broker.cli(scope, { command: "tell", idempotencyKey: "managed-unknown",
      arguments: { reference: encodeConversationRef(ref), message: unknownMarker } }) as { operationId: string };
    const unknownOperation = service.orchestration.operationById(unknown.operationId)!;
    const unknownRequestId = unknownOperation.clientMessageId!.replace(/^actor-input:/, "");
    const ambiguous = await until(async () => {
      await service.pump();
      return service.getRequest(owner, unknownRequestId);
    }, row => row.state === "unknown");
    assert.equal(unknownInputId, unknownOperation.clientMessageId);
    assert.equal(ambiguous.turn_id, null);
    assert.equal(ambiguous.queue_id, null);
    assert.equal(unknownRestoreAttempts, 1);
    assert.equal(hasInput(unknownMarker), undefined);
    beforeManagedRestore = (threadId) => { if (threadId === child.threadId) unknownRestoreAttempts++; };
    sourceExpiry.run(sourceAuthority.expiresAtMs, sourceAuthority.id);
    assert.equal(service.authorizeInput(child.threadId, unknownInputId!, "queue"), true);
    assert.throws(() => service.managedOrchestrationQueueContext(child.threadId, unknownInputId!),
      { code: "execution_delegation_revoked" });
    const mismatchedInputId = "actor-input:different-request";
    service.recordInputOrigin(child.threadId, mismatchedInputId, {
      ...service.inputOrigin(child.threadId, unknownInputId!)!, clientMessageId: mismatchedInputId,
    });
    assert.equal(service.managedOrchestrationQueueContext(child.threadId, mismatchedInputId), null);
    assert.throws(() => service.managedOrchestrationQueueContext(child.threadId, inputId),
      { code: "execution_delegation_revoked" });
    await service.pump();
    assert.equal(service.getRequest(owner, unknownRequestId).state, "unknown");
    assert.equal(unknownRestoreAttempts, 1);
    assert.equal(hasInput(unknownMarker), undefined);
  });
  await t.test("heartbeat detach and a lost private start reply preserve one queued execution", async rt => {
    const { thread } = await rpc("resume-queue-thread", "thread/start", { cwd: root }, aliceContext);
    const threadId = thread.id as string, inputId = "msg-resume-queue";
    const queuedClaim = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const request = globalThis.fetch;
    const storage = (bridgeHost as any).storage;
    const call = storage.call.bind(storage);
    storage.call = async (method: string, body: any) => {
      if (method === "queue" && body.method === "claim" && JSON.parse(body.args[0])[1] === threadId) {
        queuedClaim.resolve();
        await release.promise;
      }
      return call(method, body);
    };
    let startRequests = 0, readbacks = 0;
    globalThis.fetch = async (input, init) => {
      if (input !== attachment.url + "/queue" || typeof init?.body !== "string") return request(input, init);
      const body = JSON.parse(init.body);
      if (body.threadId === threadId && body.method === "thread/queue/start-result") readbacks++;
      if (body.threadId !== threadId || body.method !== "thread/queue/start" || ++startRequests > 2)
        return request(input, init);
      // The Host still owns this request even though the Gateway lost its response.
      void request(input, init).then(response => response.body?.cancel(), () => {});
      await queuedClaim.promise;
      throw new DOMException("Synthetic private reply timeout", "TimeoutError");
    };
    const diagnostics: Array<{ event: string }> = [], peers: WebSocket[] = [];
    rt.after(() => {
      release.resolve();
      globalThis.fetch = request;
      storage.call = call;
      for (const socket of peers) socket.terminate();
    });
    const web = await createWorkbenchWebServer({
      root, appServerTarget: null, appHostResumeEnabled: true, webSocketHeartbeatIntervalMs: 100,
      onAppHostDiagnostic: (entry: { event: string }) => diagnostics.push(entry),
      appHostServer: { accept: (port: Parameters<AppHostServer["accept"]>[0], renderer: string) =>
        appHost.accept(port, renderer, aliceContext), close() {} },
    });
    rt.after(() => web.close());
    const addr = await web.listen({ host: "127.0.0.1", port: 0 }) as { port: number };
    async function connect(resume: object, autoPong: boolean) {
      const socket = new WebSocket(`ws://127.0.0.1:${addr.port}/apphost`, { autoPong });
      peers.push(socket);
      const frames: any[] = [];
      socket.on("message", raw => frames.push(JSON.parse(String(raw))));
      await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
      const send = (value: object) => socket.send(JSON.stringify(value));
      send({ type: "hello", protocolVersion: APP_HOST_PROTOCOL_VERSION, rendererId: "queue-resume", resume });
      await until(async () => frames[0], value => value !== undefined);
      return { frames, send };
    }
    const first = await connect({ v: 1 }, false);
    const grant = first.frames[0].capabilities.resume;
    first.send({ type: "host/connect", requestId: "connect", hostId: "local-codex", leaseId: "queue-resume", seq: 1 });
    const connected = await until(async () => first.frames.find(frame => frame.requestId === "connect"), Boolean);
    const sendRpc = (id: string, method: string, params: object, seq: number) => ({
      type: "host/send", requestId: id, hostId: "local-codex", leaseId: "queue-resume",
      generation: connected.result.generation, frame: JSON.stringify({ id, method, params }), seq,
    });
    first.send(sendRpc("init", "initialize", {}, 2));
    const reply = (frames: any[], id: string) => frames.filter(frame => frame.type === "host/frame")
      .map(frame => JSON.parse(frame.frame)).find(frame => frame.id === id);
    await until(async () => reply(first.frames, "init"), Boolean);
    const add = sendRpc("queued", "thread/queue/add", {
      threadId, clientUserMessageId: inputId, input: [{ type: "text", text: "queued before detach" }],
    }, 3);
    first.send(add);
    await queuedClaim.promise;
    await until(async () => diagnostics.map(entry => entry.event),
      events => events.includes("heartbeat-timeout") && events.includes("resume-detached"));
    const next = await connect({ v: grant.v, sessionId: grant.sessionId, token: grant.token, received: 0 }, true);
    assert.equal(next.frames[0].type, "connection/resumed");
    assert.equal(next.frames[0].received, 3);
    next.send(add); // Retrying a numbered frame on resume must not queue it again.
    const added = await until(async () => reply(next.frames, "queued"), Boolean);
    next.send(sendRpc("start-after-resume", "thread/queue/start", {
      threadId, queuedSubmissionId: added.result.queuedSubmission.id,
    }, 4));
    next.send(sendRpc("start-again", "thread/queue/start", {
      threadId, queuedSubmissionId: added.result.queuedSubmission.id,
    }, 5));
    await until(async () => [startRequests, readbacks], ([starts, reads]) => starts > 2 || reads > 0);
    release.resolve();

    const db = new DatabaseSync(join(root, "codex", "opencraft-host-state.sqlite"), { readOnly: true });
    try {
      const leases = db.prepare("SELECT state,turn_id FROM execution_leases WHERE input_id=? ORDER BY generation");
      const seen = await until(async () => [...sessions.values()].flatMap(s => s.turns)
        .filter(turn => turn.items.some(item => item.clientId === inputId)), turns => turns.length > 0);
      await until(async () => reply(next.frames, "start-again"), Boolean);
      const rows = await until(async () => leases.all(inputId), rows => rows.every(row => row.state !== "pending" && row.state !== "active"));
      assert.deepEqual(rows.map(row => [row.state, row.turn_id]), [["ended", seen[0]!.id]]);
      assert.equal([...sessions.values()].flatMap(s => s.turns).flatMap(turn => turn.items)
        .filter(item => item.clientId === inputId).length, 1);
      assert.equal(startRequests, 1);
    } finally { db.close(); }
  });
  await t.test("Bridge discard audit attributes Web UI, SSH CLI and whole-thread deletion", async rt => {
    const { thread } = await rpc("audit-thread", "thread/start", { cwd: root }, aliceContext);
    const ref = { serverId: "server:test:codex", threadId: thread.id as string };
    const enqueue = async (id: string) => {
      const result = await bridgeHost.queueRequest({ ...ref, method: "thread/queue/add", params: {
        clientUserMessageId: id, input: [{ type: "text", text: "held for exact target" }], ownerHoldReason: "steer-only",
      } }) as { queuedSubmission: { id: string } };
      return result.queuedSubmission.id;
    };
    const [uiRow, cliRow, bulkRow1, bulkRow2, automationRow, oldGatewayRow, unknownRow, actorRow] = await Promise.all(
      ["audit-ui", "audit-cli", "audit-bulk-1", "audit-bulk-2", "audit-automation", "audit-old-gateway", "audit-unknown", "actor-input:cancel-audit"].map(enqueue),
    );

    // An earlier send lost its receipt and history has no evidence it arrived.
    const store = (bridgeHost as any).storage;
    const route = JSON.stringify([ref.serverId, ref.threadId]);
    assert.ok(await store.call("queue", { method: "claim", args: [route, unknownRow, "unknown"] }));
    assert.ok(await store.call("queue", { method: "settle", args: [route, unknownRow, "unknown"] }));

    const web = await createWorkbenchWebServer({
      root, appServerTarget: null, appHostServer: { accept: appHost.accept.bind(appHost), close() {} },
      identityService: { admissionStatus: () => 204, connectionContext: () => bobActorOnlyContext, handle: () => false },
    });
    rt.after(() => web.close());
    const { port } = await web.listen({ host: "127.0.0.1", port: 0 }) as { port: number };
    const browser = new WebSocket(`ws://127.0.0.1:${port}/apphost`, { origin: `http://127.0.0.1:${port}` });
    const webFrames: any[] = [];
    browser.on("message", raw => webFrames.push(JSON.parse(String(raw))));
    rt.after(() => browser.terminate());
    await new Promise<void>((resolve, reject) => { browser.once("open", resolve); browser.once("error", reject); });
    const sendWeb = (message: object) => browser.send(JSON.stringify(message));
    sendWeb({ type: "hello", protocolVersion: APP_HOST_PROTOCOL_VERSION, rendererId: "audit-workbench" });
    await until(async () => webFrames.find(frame => frame.type === "ready"), Boolean);
    const hostId = "local-codex", leaseId = "audit-workbench";
    sendWeb({ type: "host/connect", hostId, leaseId, requestId: "audit-connect" });
    const connected = await until(async () => webFrames.find(frame => frame.requestId === "audit-connect"), Boolean);
    assert.equal(connected.ok, true);
    const webRpc = async (id: string, method: string, params: object) => {
      sendWeb({ type: "host/send", hostId, leaseId, generation: connected.result.generation,
        requestId: id, frame: JSON.stringify({ id, method, params }) });
      return until(async () => webFrames.filter(frame => frame.type === "host/frame")
        .map(frame => JSON.parse(frame.frame)).find(frame => frame.id === id), Boolean);
    };
    assert.ok((await webRpc("audit-init-web", "initialize", { clientInfo: { name: "opencraft-workbench", version: "1" } })).result);
    const before = Date.now();
    assert.deepEqual((await webRpc("audit-delete-web", "thread/queue/delete", {
      threadId: ref.threadId, queuedSubmissionId: uiRow,
      queueDiscardOrigin: { subjectKind: "system", source: "maintenance", requestId: "not-real" },
    })).result, { deleted: true });

    const cli = await createSshNativeRpcGateway(appHost, { submissionContext: aliceAltBindingContext });
    rt.after(() => cli.close());
    const ssh = new WebSocket(`ws://127.0.0.1:${cli.port}/rpc`, { createConnection: () => cli.connect() });
    rt.after(() => ssh.terminate());
    const cliFrames: any[] = [];
    ssh.on("message", raw => cliFrames.push(JSON.parse(String(raw))));
    await new Promise<void>((resolve, reject) => { ssh.once("open", resolve); ssh.once("error", reject); });
    const cliRpc = async (id: string, method: string, params: object) => {
      ssh.send(JSON.stringify({ id, method, params }));
      return until(async () => cliFrames.find(frame => frame.id === id), Boolean);
    };
    assert.ok((await cliRpc("audit-init-cli", "initialize", {})).result);
    assert.deepEqual((await cliRpc("audit-delete-cli", "thread/queue/delete", {
      threadId: ref.threadId, queuedSubmissionId: cliRow,
    })).result, { deleted: true });

    const acknowledge = {
      threadId: ref.threadId, queuedSubmissionId: unknownRow, acknowledgeUnknownDelivery: true, expectedTurnId: "unknown",
    };
    assert.deepEqual((await cliRpc("audit-discard-unknown", "thread/queue/delete", acknowledge)).result, { deleted: true });
    assert.ok((await cliRpc("audit-repeat-discard-unknown", "thread/queue/delete", acknowledge)).error);
    assert.deepEqual(await rpc("audit-automated-discard", "thread/queue/delete", {
      threadId: ref.threadId, queuedSubmissionId: automationRow,
    }, { ...aliceAltBindingContext, automatedExecution: true }), { deleted: true });
    const collaboration = createRoutedConversationExecution(() => appHost, { machineId: "test", engines: [] });
    assert.equal(await collaboration.cancel({ ...ref, hostId, actorId: aliceContext.actorContext.actorId, epoch: 1 },
      "cancel-audit", actorRow!, { subjectKind: "system", subjectId: null, source: "automation", requestId: "actor-relay-rpc" }), true);
    assert.deepEqual(await bridgeHost.queueRequest({ ...ref, method: "thread/queue/delete",
      params: { queuedSubmissionId: oldGatewayRow },
    }), { deleted: true });
    assert.deepEqual((await webRpc("audit-delete-again", "thread/queue/delete", {
      threadId: ref.threadId, queuedSubmissionId: uiRow,
    })).result, { deleted: false });
    assert.ok((await webRpc("audit-delete-thread", "thread/delete", { threadId: ref.threadId })).result);

    using db = new DatabaseSync(join(root, "engine-host.sqlite"), { readOnly: true });
    const query = db.prepare(`SELECT a.*,q.state FROM queue_discard_audit a
      JOIN opencraft_host_queue q ON q.id=a.queue_row_id WHERE a.queue_row_id=?`);
    for (const [id, request, operation, source, subject] of [
      [uiRow, "audit-delete-web", "delete", "web-ui", "human://fixture/bob"],
      [cliRow, "audit-delete-cli", "delete", "cli", "human://fixture/alice"],
      [unknownRow, "audit-discard-unknown", "discard-unknown", "cli", "human://fixture/alice"],
      [bulkRow1, "audit-delete-thread", "thread-delete", "web-ui", "human://fixture/bob"],
      [bulkRow2, "audit-delete-thread", "thread-delete", "web-ui", "human://fixture/bob"],
    ] as const) {
      const row = query.get(id!);
      assert.ok(row, `missing discard audit for ${id}`);
      assert.deepEqual(
        [row.queue_row_id, row.route, row.operation, row.source, row.subject_kind, row.subject_id, row.request_id, row.state],
        [id, JSON.stringify([ref.serverId, ref.threadId]), operation, source, "human", subject, request, "discarded"],
      );
      assert.ok(Number(row.occurred_at_ms) >= before && Number(row.occurred_at_ms) <= Date.now());
    }
    const automated = query.get(automationRow!);
    assert.deepEqual([automated?.subject_kind, automated?.subject_id, automated?.source, automated?.request_id],
      ["system", null, "automation", "audit-automated-discard"]);
    const relayed = query.get(actorRow!);
    assert.deepEqual([relayed?.state, relayed?.subject_kind, relayed?.subject_id, relayed?.source, relayed?.request_id],
      ["discarded", "system", null, "automation", "actor-relay-rpc"]);
    const legacy = query.get(oldGatewayRow!);
    assert.deepEqual([legacy?.subject_kind, legacy?.subject_id, legacy?.source], ["unknown", null, "api"]);
    assert.ok(legacy?.request_id);
    assert.equal(query.get(bulkRow1!)?.occurred_at_ms, query.get(bulkRow2!)?.occurred_at_ms);
    assert.equal(query.get("missing-row"), undefined);
  });
  const execution = createRoutedConversationExecution(() => appHost, { machineId: "test", engines: [] });
  let finalChecks = 0;
  for (const threadId of [parentId, "historical-thread-without-bridge-owner"]) {
    for (const revokeDuringRefresh of [true, false]) {
      await assert.rejects(execution.setArchived!({ serverId: "server:test:codex", threadId }, "archive", {
        sender: null,
        resourceOwner: {
          id: "archive-actor",
          assertCurrent() {},
          async authorizeWrite() {
            const deny = () => {
              throw Object.assign(Error("Conversation action denied"), { code: "conversation_action_denied", status: 403 });
            };
            if (revokeDuringRefresh) deny();
            return () => { finalChecks++; deny(); };
          },
        },
      }), { code: "conversation_action_denied", status: 403 });
    }
  }
  assert.equal(finalChecks, 2, "both Bridge and its native fallback checked immediately before dispatch");
  assert.deepEqual(archiveRequests, []);

  await t.test("retained archived Codex threads can be read and unarchived after a BridgeHost restart", async (rt) => {
    const ref = { serverId: "server:test:codex", threadId: parentId };
    const writeContext = { sender: null, resourceOwner: {
      id: "archive-actor", assertCurrent() {}, async authorizeWrite() { return () => {}; },
    } };
    const archive = () => execution.setArchived!(ref, "archive", writeContext);
    const unarchive = () => execution.setArchived!(ref, "unarchive", writeContext);
    const show = () => execution.metadata!(ref);
    const assertPassiveShow = async () => {
      const unexpectedResume = Promise.withResolvers<void>();
      pauseNativeResume = async () => { unexpectedResume.resolve(); };
      try {
        assert.equal((await show()).archived, false);
        await Promise.race([
          unexpectedResume.promise.then(() => assert.fail("Metadata show resumed native execution")),
          new Promise(resolve => setTimeout(resolve, 80)),
        ]);
      } finally {
        pauseNativeResume = undefined;
      }
    };
    const listed = async () => (await execution.discoverMetadata!({ serverId: ref.serverId }))
      .conversations.some(row => row.ref.threadId === parentId);
    const log = () => execution.readTail!(ref, 10);
    const restart = async (whileOffline?: () => Promise<void>) => {
      await appHost.close();
      await host.close();
      await attachment.close();
      await bridgeHost.close();
      await whileOffline?.();
      bridgeHost = await openBridgeHost();
      attachment = await attachGateway(bridgeHost, bridgeToken);
      host = openGateway();
      host.subscribeMessage(collectReplies);
      await host.connect();
      appHost = openAppHost();
      await rpc("restart-init", "initialize", {}, aliceContext);
    };
    const nativeId = "native-1";
    const prefix = (await log()).entries;
    assert.ok(prefix.length > 0);
    assert.deepEqual(await archive(), { ref, archived: true });
    await readFile(rollout(nativeId, true));
    await assert.rejects(readFile(rollout(nativeId, false)), { code: "ENOENT" });
    const childRef = { ...ref, threadId: child1.threadId };
    const childArchive = "child-archive-without-reply";
    loseArchiveReply = true;
    await bridgeHost.accept({ ...childRef, commandId: childArchive, method: "session/archive", params: {} });
    await until(() => bridgeHost.query(childArchive), receipt => receipt?.state === "unknown");
    assert.equal((await execution.metadata!(childRef)).archived, true);

    await restart();
    await bridgeHost.add({ ...generation, id: "codex-2" });
    await bridgeHost.activate("codex-2", "codex-1");
    lifecycleRequests.length = 0;
    assert.equal((await show()).archived, true);
    const upgraded = await bridgeHost.snapshot();
    const archivedRoute = JSON.stringify([ref.serverId, ref.threadId]);
    assert.equal(upgraded.routes.find((row: { route: string }) => row.route === archivedRoute)?.generation, "codex-2");
    assert.equal(upgraded.nativeSessions.find((row: { route: string }) => row.route === archivedRoute)?.generation, "codex-2");
    const archived = await rpc("archived-history", "thread/read", {
      threadId: parentId, includeTurns: true, openArchivedHistory: true,
    }, aliceContext);
    assert.deepEqual(archived.thread.turns, history.thread.turns);
    assert.equal(await listed(), false);
    await assert.rejects(rpc("archived-log", "thread/items/list", { threadId: parentId, limit: 1 }, aliceContext), {
      code: -32071,
    });
    assert.deepEqual(lifecycleRequests, [], "archive reads do not resume native execution");
    await rt.test("an archived thread can be deleted after migrating to a new generation", async () => {
      const childRoute = JSON.stringify([childRef.serverId, childRef.threadId]);
      assert.equal((await execution.metadata!(childRef)).archived, true);
      const snapshot = await bridgeHost.snapshot();
      const native = snapshot.nativeSessions.find((row: { route: string }) => row.route === childRoute);
      assert.equal(native.generation, "codex-2");
      await readFile(rollout(native.native_id, true));
      await rpc("archived-delete", "thread/delete", { threadId: childRef.threadId }, aliceContext);
      await assert.rejects(readFile(rollout(native.native_id, true)), { code: "ENOENT" });
      assert.deepEqual(lifecycleRequests.splice(0), ["thread/delete"]);
      assert.equal((await bridgeHost.query(childArchive))?.state, "unknown");
    });
    await assert.rejects(archive(), { code: "archive_state_conflict" });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    pauseUnarchive = () => { entered.resolve(); return release.promise; };
    const unarchiving = unarchive();
    try {
      await Promise.race([entered.promise, unarchiving]);
      assert.equal((await show()).archived, true);
      await assert.rejects(archive(), { code: "archive_state_conflict" });
      await assert.rejects(unarchive(), { code: "archive_state_conflict" });
      assert.deepEqual(lifecycleRequests, ["thread/archive", "thread/unarchive"]);
    } finally {
      release.resolve();
      await unarchiving;
    }
    assert.deepEqual(await unarchiving, { ref, archived: false });
    await assertPassiveShow();
    assert.deepEqual(lifecycleRequests, ["thread/archive", "thread/unarchive"]);
    await rt.test("fork waits for the source attachment immediately after unarchive", async () => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      pauseNativeResume = () => { entered.resolve(); return release.promise; };
      const pendingFork = rpc("fork-after-unarchive", "thread/fork", { threadId: parentId }, aliceContext);
      try {
        await Promise.race([entered.promise, pendingFork.then(() => assert.fail("Fork ran before source attachment"))]);
        assert.equal(sessions.get(nativeId)?.loaded, false);
        assert.deepEqual(lifecycleRequests, ["thread/archive", "thread/unarchive"]);
      } finally {
        release.resolve();
        pauseNativeResume = undefined;
      }
      const forked = await pendingFork;
      assert.match(forked.thread.id, /^bridge:codex:/u);
      assert.deepEqual(lifecycleRequests, ["thread/archive", "thread/unarchive", "thread/resume", "thread/fork"]);
    });
    assert.deepEqual((await log()).entries, prefix);
    assert.deepEqual((await execution.readBounded!(ref, null)).entries, prefix.slice(0, 1));
    assert.equal(await listed(), true);
    await assert.rejects(unarchive(), { code: "archive_state_conflict" });

    const add = await rpc("continued-turn", "thread/queue/add", {
      threadId: parentId, clientUserMessageId: "msg-alice-2", input: [{ type: "text", text: "continued" }],
    }, aliceContext);
    assert.ok(add.queuedSubmission.id);
    // Queued input is dispatched by the Server with the queuer's current values.
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(nativeParent.env?.ALICE_ONLY, "alice-only-value");
    assert.equal(nativeParent.env?.BOB_ONLY, undefined);
    const continued = { entries: (await log()).entries };
    // The transcript window retains ten Turns. A new Turn advances it one.
    assert.deepEqual(continued.entries.slice(0, -2), prefix.slice(2));
    assert.ok(continued.entries.some(item => item.role === "user" && item.text === "continued"));
    const deliveredQueue = await rpc("continued-queue-list", "thread/queue/list", { threadId: parentId }, aliceContext);
    assert.equal(deliveredQueue.data?.find((row: any) => row.id === add.queuedSubmission.id), undefined);

    await restart();
    assert.deepEqual(await archive(), { ref, archived: true });
    await restart();
    unarchiveFault = "before";
    await assert.rejects(unarchive(), { code: "archive_outcome_unknown" });
    assert.equal((await show()).archived, undefined);
    assert.deepEqual(await unarchive(), { ref, archived: false });
    assert.deepEqual(await archive(), { ref, archived: true });
    unarchiveFault = "after";
    await assert.rejects(unarchive(), { code: "archive_outcome_unknown" });
    await restart();
    await assert.rejects(unarchive(), { code: "archive_state_conflict" });
    assert.equal((await show()).archived, false);
    assert.deepEqual((await log()).entries, continued.entries);

    await restart(async () => {
      await rename(rollout(nativeId, false), rollout(nativeId, true));
      Object.assign(sessions.get(nativeId)!, { archived: true, loaded: false });
    });
    lifecycleRequests.length = 0;
    assert.equal((await show()).archived, true);
    assert.deepEqual(lifecycleRequests, []);
    assert.deepEqual(await unarchive(), { ref, archived: false });
    assert.deepEqual((await log()).entries, continued.entries);

    const route = JSON.stringify([ref.serverId, ref.threadId]);
    for (const detached of [false, true]) {
      await rt.test("a late conflict probe cannot overwrite a newer native archive notification (" + (detached ? "detached" : "bound") + ")", async () => {
        if (detached) await restart();
        const captured = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        pauseNativeMetadata = () => { captured.resolve(); return resume.promise; };
        const rejected = assert.rejects(unarchive(), { code: "archive_state_conflict" });
        try {
          await Promise.race([captured.promise, rejected]);
          await rename(rollout(nativeId, false), rollout(nativeId, true));
          Object.assign(sessions.get(nativeId)!, { archived: true, loaded: false });
          nativeArchiveNotification(nativeId, true);
          await until(() => bridgeHost.snapshot(), snapshot =>
            snapshot.routes.some((row: { route: string; archive_state: string }) =>
              row.route === route && row.archive_state === "archived"));
        } finally {
          resume.resolve();
          await rejected;
        }
        assert.equal((await show()).archived, true);
        assert.deepEqual(await unarchive(), { ref, archived: false });
      });
    }

    await rt.test("a lost reply preserves a native unarchive confirmation and permits history", async () => {
      assert.equal((await show()).archived, false);
      assert.deepEqual(await archive(), { ref, archived: true });
      unarchiveFault = "after-confirmed";
      await assert.rejects(unarchive(), { code: "archive_outcome_unknown" });
      assert.equal((await show()).archived, false);
      assert.deepEqual((await log()).entries, continued.entries);
    });

    for (const changeGeneration of [false, true]) {
      await rt.test(`native unarchive during host downtime is discoverable (new generation: ${changeGeneration})`, async () => {
        assert.deepEqual(await archive(), { ref, archived: true });
        await restart(async () => {
          await rename(rollout(nativeId, true), rollout(nativeId, false));
          Object.assign(sessions.get(nativeId)!, { archived: false, loaded: false });
        });
        if (changeGeneration) {
          await bridgeHost.add({ ...generation, id: "codex-3" });
          await bridgeHost.activate("codex-3", "codex-2");
        }
        const retained = async () => (await bridgeHost.snapshot()).routes.find((row: { route: string }) => row.route === route);
        assert.equal((await retained()).archive_state, "archived");
        await assertPassiveShow();
        assert.equal((await retained()).generation, changeGeneration ? "codex-3" : "codex-2");
        assert.equal((await retained()).archive_state, "active");
        assert.deepEqual((await log()).entries, continued.entries);
        assert.equal(await listed(), true);
      });
    }

    await rt.test("a live host reattaches after external unarchive and keeps the binding on a late notification", async () => {
      assert.deepEqual((await log()).entries, continued.entries);
      assert.deepEqual(await archive(), { ref, archived: true });
      await rename(rollout(nativeId, true), rollout(nativeId, false));
      Object.assign(sessions.get(nativeId)!, { archived: false, loaded: false });
      lifecycleRequests.length = 0;
      await assertPassiveShow();
      assert.deepEqual((await log()).entries, continued.entries);
      assert.deepEqual(lifecycleRequests, ["thread/resume"]);

      nativeArchiveNotification(nativeId, false);
      const text = "continued after external unarchive";
      const sent = await rpc("after-external-unarchive", "thread/queue/add", {
        threadId: parentId, clientUserMessageId: "msg-after-external-unarchive", input: [{ type: "text", text }],
      }, aliceContext);
      assert.ok(sent.queuedSubmission.id);
      await new Promise((r) => setTimeout(r, 400));
      assert.ok((await log()).entries.some(item => item.role === "user" && item.text === text));
      assert.equal(nativeParent.env?.ALICE_ONLY, "alice-only-value");
      const failedQueue = await rpc("after-external-unarchive-queue-list", "thread/queue/list", { threadId: parentId }, aliceContext);
      assert.equal(failedQueue.data?.find((row: any) => row.id === sent.queuedSubmission.id), undefined);
      assert.equal(lifecycleRequests[0], "thread/resume");
      assert.ok(lifecycleRequests.every((method) => method === "thread/resume"));
    });

    await rt.test("confirmed lifecycle changes replay with the Gateway offline", async () => {
      await appHost.close();
      await host.close();
      await attachment.close();
      await bridgeHost.close();
      bridgeHost = await openBridgeHost();
      const { high } = await bridgeHost.events((await bridgeHost.snapshot()).ack, 1, true);
      const notifications = async () => (await bridgeHost.events(high))
        .filter((event: { route: string }) => event.route === route)
        .map((event: { payload: { method: string } }) => event.payload.method)
        .filter((method: string) => method === "thread/archived" || method === "thread/unarchived");
      assert.deepEqual(await notifications(), []);
      for (const method of ["session/archive", "session/unarchive"]) {
        await bridgeHost.accept({ ...ref, commandId: method, method, params: {} });
        const receipt = await until(() => bridgeHost.query(method), value => value != null && ["accepted", "rejected", "unknown"].includes(value.state));
        assert.equal(receipt?.state, "accepted", method);
      }
      await bridgeHost.close();
      bridgeHost = await openBridgeHost();
      assert.deepEqual(await notifications(), ["thread/archived", "thread/unarchived"]);
    });

    await rt.test("a cold server admits queued continuation before any execution opens its stores", async () => {
      attachment = await attachGateway(bridgeHost, bridgeToken);
      host = openGateway();
      host.subscribeMessage(collectReplies);
      await host.connect();
      await rpc("cold-queue-init", "initialize", {}, aliceContext);
      const added = await rpc("cold-queue-add", "thread/queue/add", {
        threadId: parentId, clientUserMessageId: "msg-cold-queue", permissions: "bob-sandbox",
        input: [{ type: "text", text: "cold-queue-continuation" }],
      }, bobContext);
      assert.ok(added.queuedSubmission.id);
      await new Promise((r) => setTimeout(r, 700));
      const history = await rpc("cold-queue-history", "thread/read", { threadId: parentId, includeTurns: true }, aliceContext);
      assert.ok(history.thread.turns.some((turn: any) => turn.items.some((item: any) => item.type === "userMessage" && item.content?.some((part: any) => part.text === "cold-queue-continuation"))));
      assert.equal(nativeParent.permissions, "bob-sandbox");
      const offline = await rpc('offline-collaboration-add', 'thread/queue/add', {
        threadId: parentId, clientUserMessageId: 'actor-input:offline-request', permissions: 'alice-offline-sandbox',
        input: [{ type: 'text', text: 'offline-collaboration-continuation' }],
      }, { sender: null, collaborationRequestId: 'offline-request' });
      assert.ok(offline.queuedSubmission.id);
      await new Promise(r => setTimeout(r, 700));
      const restored = await rpc('offline-collaboration-history', 'thread/read', { threadId: parentId, includeTurns: true }, aliceContext);
      assert.ok(restored.thread.turns.some((turn: any) => turn.items.some((item: any) => item.content?.some((part: any) => part.text === 'offline-collaboration-continuation'))));
      assert.equal(nativeParent.env?.ALICE_ONLY, 'alice-only-value');
      assert.equal(nativeParent.permissions, 'alice-offline-sandbox');
      await assert.rejects(rpc("cold-queue-denied", "thread/queue/add", {
        threadId: parentId, clientUserMessageId: "msg-cold-denied", input: [{ type: "text", text: "denied" }],
      }, { sender: null }), (error: any) => error.code === -32006 && error.data?.submissionOutcome === "rejected");
      const denied = await rpc("cold-queue-denied-list", "thread/queue/list", { threadId: parentId }, aliceContext);
      assert.ok(!denied.data?.some((row: any) => row.clientUserMessageId === "msg-cold-denied"));
      await host.close();
      await attachment.close();
    });

    await rt.test("a held row is redispatched with the initiator's permissions after the server restarts", async (rt) => {
      attachment = await attachGateway(bridgeHost, bridgeToken);
      host = openGateway();
      host.subscribeMessage(collectReplies);
      await host.connect();
      await rpc("server-restart-init", "initialize", {}, aliceContext);
      const release = Promise.withResolvers<void>();
      holdCompletion = { id: "msg-server-restart-gate", gate: release.promise };
      await rpc("server-restart-gate", "turn/start", {
        threadId: parentId, clientUserMessageId: "msg-server-restart-gate",
        input: [{ type: "text", text: "server-restart-gate" }],
      }, aliceContext);
      await assert.rejects(rpc("queue-with-start-id", "thread/queue/add", {
        threadId: parentId, clientUserMessageId: "msg-server-restart-gate", input: [{ type: "text", text: "different intent" }],
      }, aliceContext), /environment_launch_unavailable/);
      await new Promise((r) => setTimeout(r, 250));
      const queuedInput = "msg-server-restart-bob";
      const held = await rpc("server-restart-held", "thread/queue/add", {
        threadId: parentId, clientUserMessageId: queuedInput, permissions: "bob-sandbox",
        input: [{ type: "text", text: "server-restart-bob" }],
      }, bobContext);
      await new Promise((r) => setTimeout(r, 300));
      const listed = await rpc("server-restart-list", "thread/queue/list", { threadId: parentId }, aliceContext);
      assert.equal(listed.data?.find((row: { id: string }) => row.id === held.queuedSubmission.id)?.pausedReason, "server-dispatch");
      const dbPath = join(root, "codex", "opencraft-host-state.sqlite");
      const attemptsDb = new DatabaseSync(dbPath);
      let earlier: string;
      try {
        const leases = new ExecutionLeaseStore(attemptsDb);
        assert.ok(leases.heldQueueSubmission(nativeId, queuedInput));
        // Simulate an earlier attempt whose transport died without a start reply.
        earlier = leases.begin(nativeId, queuedInput, "inc-1");
        leases.outcome(nativeId, queuedInput, false);
      } finally { attemptsDb.close(); }
      const bobCompletes = Promise.withResolvers<void>();
      rt.after(() => { release.resolve(); bobCompletes.resolve(); });
      await host.close();
      await attachment.close();
      release.resolve();
      holdCompletion = { id: queuedInput, gate: bobCompletes.promise };
      await new Promise((r) => setTimeout(r, 400));
      attachment = await attachGateway(bridgeHost, bridgeToken);
      host = openGateway();
      host.subscribeMessage(collectReplies);
      await host.connect();
      await rpc("server-restart-again", "initialize", {}, aliceContext);
      const auditDb = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const read = auditDb.prepare("SELECT execution_id, state, turn_id FROM execution_leases WHERE thread_id=? AND input_id=?");
        const rows = await until(() => Promise.resolve(read.all(nativeId, queuedInput)),
          rows => rows.some(row => row.state === "active"));
        const turn = nativeParent.turns.find(turn => turn.items.some(item => item.clientId === queuedInput));
        assert.ok(turn);
        assert.equal(rows.find(row => row.execution_id === earlier)?.state, "unknown");
        assert.equal(rows.find(row => row.state === "active")?.turn_id, turn.id);
      } finally {
        auditDb.close();
        holdCompletion = undefined;
        bobCompletes.resolve();
      }
      const history = await rpc("server-restart-read", "thread/read", { threadId: parentId, includeTurns: true }, aliceContext);
      assert.ok(history.thread.turns.some((turn: { items: { type: string; content?: { text?: string }[] }[] }) =>
        turn.items.some((item) => item.type === "userMessage" && item.content?.some((part) => part.text === "server-restart-bob"))));
      assert.equal(nativeParent.permissions, "bob-sandbox");
    });
  });

  await t.test("split Codex admits direct and automatically queued inputs after removing a missing CLI launcher", async (rt) => {
    const { thread } = await rpc("no-cli-create", "thread/start", { cwd: root }, aliceContext);
    const ref = { threadId: thread.id };
    const params = (clientUserMessageId: string) => ({ ...ref, clientUserMessageId,
      input: [{ type: "text", text: clientUserMessageId }] });
    const turnFor = (id: string) => [...sessions.values()].flatMap(native =>
      native.turns.map(turn => ({ native, turn }))).find(({ turn }) =>
      turn.items.some((item: { clientId?: string }) => item.clientId === id));
    await rpc("no-cli-seed", "turn/start", params("legacy-cli-input"), aliceContext);
    const before = await until(async () => turnFor("legacy-cli-input"), (entry) => entry?.turn.status === "completed");
    assert.equal(before?.native.env?.OPENCRAFT_THREAD_CLI, legacyLauncher);
    await assert.rejects(readFile(legacyLauncher), { code: "ENOENT" });
    await host.close();
    await attachment.close();
    await bridgeHost.close();
    bridgeHost = await openBridgeHost(false);
    attachment = await attachGateway(bridgeHost, bridgeToken);
    host = openGateway();
    host.subscribeMessage(collectReplies);
    await host.connect();
    await rpc("no-cli-init", "initialize", {}, aliceContext);

    const diagnosticLogs: unknown[] = [];
    const warn = console.warn;
    rt.mock.method(console, "warn", (...args: unknown[]) => {
      if (args[0] === "[codex-native]") diagnosticLogs.push(JSON.parse(String(args[1])));
      else warn(...args);
    });
    // Required MCP/ENV configuration still fails closed and is not a shell CLI error.
    for (const [nativeCode, message, category] of [
      [-32600, "Execution configuration unavailable", "rpc-rejected"],
      [-32084, "Execution environment unavailable", "environment-rejected"],
    ] as const) {
      refuseNativeConfiguration = nativeCode;
      const input = `config-refused-input-${nativeCode}`;
      await assert.rejects(rpc(input, "turn/start", params(input), aliceContext),
        (error: any) => error.message === message && (nativeCode !== -32084 || error.code === -32084) &&
          error.data?.submissionOutcome === "rejected" && error.data?.cliStage === undefined);
      const commandId = "bridge-mutation:" + createHash("sha256")
        .update(JSON.stringify([thread.id, "turn/start", input])).digest("hex");
      const receipt = await bridgeHost.query(commandId);
      assert.equal(receipt?.state, "rejected");
      assert.deepEqual(receipt?.response && "error" in receipt.response && receipt.response.error.data, {
        nativeConfiguration: { stage: "apply-tools", nativeStatus: "notLoaded", category },
      });
      assert.equal(turnFor(input), undefined);
    }

    assert.deepEqual(diagnosticLogs, [
      { event: "turn-configuration-rejected", stage: "apply-tools", nativeStatus: "notLoaded", category: "rpc-rejected" },
      { event: "turn-configuration-rejected", stage: "apply-tools", nativeStatus: "notLoaded", category: "environment-rejected" },
    ]);

    const completeDirect = Promise.withResolvers<void>();
    rt.after(() => { completeDirect.resolve(); holdCompletion = undefined; });
    holdCompletion = { id: "no-cli-direct-input", gate: completeDirect.promise };
    const { turn } = await rpc("no-cli-direct", "turn/start", params("no-cli-direct-input"), aliceContext);
    assert.ok(turn.id);
    const queued = await rpc("no-cli-queue", "thread/queue/add", params("no-cli-queued-input"), bobContext);
    assert.ok(queued.queuedSubmission.id);
    const queueState = await rpc("no-cli-held", "thread/queue/list", ref, aliceContext);
    assert.equal(queueState.data.find((row: { id: string }) => row.id === queued.queuedSubmission.id).pausedReason, "server-dispatch");
    assert.equal(turnFor("no-cli-queued-input"), undefined);
    staleActiveReadAfter = "no-cli-direct-input";
    completeDirect.resolve();
    const arrived = await until(async () => turnFor("no-cli-queued-input"), (entry) => entry?.turn.status === "completed");
    assert.equal(staleActiveReads, 1);
    assert.equal(turnFor("no-cli-direct-input")?.turn.status, "completed");
    assert.notEqual(arrived?.turn.id, turnFor("no-cli-direct-input")?.turn.id);
    assert.equal(arrived?.native.env?.OPENCRAFT_THREAD_CLI, undefined);
    assert.equal(arrived?.native.env?.OPENCRAFT_THREAD_CLI_CONNECTION, undefined);
    assert.equal(arrived?.native.env?.BOB_ONLY, "bob-only-value", "queued input keeps required, acknowledged ENV");
  });
});
