import { ServerSpacesRuntime } from "@opencraft/access-control/server-spaces";
import {
  SERVER_SPACES_METHOD,
  SERVER_SPACES_CHANGED,
  type ServerSpaceCommand,
} from "@opencraft/appserver-protocol/server-spaces";
import {
  MACHINE_SELF_UPDATE_METHOD,
  PERSONAL_MACHINES_METHOD,
  type PersonalMachineCommand,
} from "@opencraft/appserver-protocol/personal-machines";
import { PersonalMachines, type PersonalMachinesOptions } from "./personal-machines.js";
import {
  OPENCRAFT_TERMINAL_RESTORE_EXTENSION,
  OPENCRAFT_STEER_EVIDENCE_EXTENSION,
  SHARED_INTERACTIONS_EXTENSION,
  SHARED_INTERACTIONS_CHANGED,
  SHARED_INTERACTIONS_READ,
  SHARED_INTERACTIONS_RESPOND,
} from "@opencraft/appserver-protocol";
import { InteractionFault } from "@opencraft/app-host-server/interactions";
import { nodeObserver } from "@opencraft/observability-contract/node";
import { dshHostInputs } from "./dsh-host-inputs.js";
import { fenceMaintenanceHostInputs } from "@opencraft/host-recovery/maintenance-inputs";
import { handleHostInput } from "./host-input-http.js";
import type { DshExecutionOwner } from "./dsh-execution-authority.js";
import { serializeHistoryReply } from "@opencraft/appserver-client";
import { observeNativeTranscriptFiles } from "@opencraft/native-history-node";
import { fileRequest } from "./host-resources.js";
import { ConversationSchedules, ScheduleFault } from "@opencraft/host-schedules";
import { CONVERSATION_SCHEDULES_EXTENSION, CONVERSATION_SCHEDULES_UNSUPPORTED } from "@opencraft/appserver-protocol";
import { dshScheduleExecutionPort } from "./dsh-schedules.js";
import { dshInterruptedTurns } from "./dsh-interrupted-turns.js";
import { TURN_RECOVERY_EXTENSION } from "@opencraft/appserver-protocol";
import { readHostMachineIdentity } from "./machine-identity.js";
import { parseRuntimeMachineIdentity, type RuntimeMachineIdentity } from "@opencraft/appserver-protocol";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir, stat, lstat, writeFile, mkdtemp, rm, access, chmod } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { resolve, dirname, join, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

import { WebSocket, WebSocketServer } from "ws";

import { DshAppServerAdapter, decodeModel } from "./dsh-appserver-adapter.js";
import { DshClient, DshClientError } from "./dsh-client.js";
import { DshSupervisor } from "./dsh-supervisor.js";
import { DshRestartBudget } from "./dsh-restart-budget.js";
import { openLocalAgentStorageWithWorker, type LocalAgentStorage } from "./storage/local-agent-storage.js";
import { DshCapabilityBroker, normalizeCapabilities } from "./dsh-capability-broker.js";
import { HostDocumentService, HostDocumentFault } from "./storage/host-document-service.js";
import { startTasksAgent } from "@opencraft/plugin-tasks/agent";
import { TasksService, TasksFault } from "@opencraft/plugin-tasks/server";
import { HOST_STORAGE } from "@opencraft/appserver-protocol/host-storage";
import {
  DshCapabilityLink,
  verifyDshCapabilityRegistration,
  prepareDshExecutionCapabilities,
} from "./dsh-capability-link.js";
import { requestLoopback } from "./loopback-http.js";
import { DshRoutedClient } from "./dsh-routed-client.js";
import { AbsentDshClient } from "./dsh-absent-client.js";
import { DurableHostProcessService } from "./durable-process-service.js";
import { ProjectRepository } from "./project-repository.js";
import { memoryStateDocumentStore } from "@opencraft/document-storage/state";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";
import { ThreadCatalogPublisher } from "@opencraft/app-host-server/thread-catalog";
import { ThreadLifecycle } from "./thread-lifecycle.js";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ProfileSkillsMethod } from "@opencraft/appserver-protocol";
import { DshProfileSkillsHandler } from "./dsh-profile-skills.js";
import { SkillCatalogRefresh } from "./skills/catalog-refresh.js";
import { OPENCRAFT_ATTACHMENT_STAGING_EXTENSION } from "@opencraft/appserver-protocol";
import {
  observeNativeExecutionProcess,
  type ExecutionProcessIdentity,
} from "@opencraft/execution-environment/native-execution-origin";
import { AgentOnboardingService, createOnboardingDeps } from "./agent-onboarding.js";
import { ConnectedAgentHost } from "./connected-agents.js";
import { BridgeEngineProvider, type BridgeEngineProviderOptions } from "./bridge-engine-provider.js";
import { LocalAttachmentStagingService } from "./attachments/local-attachment-staging.js";
import { HostArtifactCapture, generatedFileRootsFromEnvironment } from "./artifacts/host-capture.js";
import { LocalWorkspaceResolver } from "./projectless-workspace.js";

export { acquireLocalAgentStorageOwner } from "./storage/daemon-storage-owner.js";
export { openLocalAgentStorage, openLocalAgentStorageWithWorker } from "./storage/local-agent-storage.js";

type JsonRpcMessage = Record<string, unknown>;
const PROFILE_SKILLS_METHODS = new Set<ProfileSkillsMethod>([
  "skills/installed/list",
  "skills/installed/content/read",
  "skills/enabled/set",
  "skills/catalog/sources/list",
  "skills/catalog/official/list",
  "skills/catalog/search",
  "skills/catalog/preview",
  "skills/catalog/scan",
  "skills/install",
  "skills/uninstall",
  "skills/update",
  "skills/action/read",
]);
const replyClient = new AsyncLocalStorage<string>();
type OwnerReply = (
  packet: Record<string, unknown>,
) => { id: string; receipt: string } | Promise<{ id: string; receipt: string }>;
const ownerReply = new AsyncLocalStorage<OwnerReply>();
interface LogicalClient {
  readonly key: string;
  readonly clientId: string;
  readonly owner: import("./dsh-execution-authority.js").DshExecutionOwner;
  readonly offered: Map<string, string>;
  readonly openedThreads: Set<string>;
  selectedSpaceId?: string;
  initialized?: boolean;
  sharedInteractions?: boolean;
  unsubscribeInteractions?: () => void;
}

function rpcError(error: unknown): { code: number; message: string; data?: unknown } {
  if (error instanceof HostDocumentFault) return { code: error.code, message: error.message };
  if (error instanceof ScheduleFault) return { code: error.code, message: error.message };
  if (error instanceof TasksFault) return { code: error.code, message: error.message };
  if (error instanceof DshClientError)
    return { code: -32001, message: error.message, data: { code: error.code, retryable: error.retryable } };
  if (typeof error === "object" && error !== null) {
    const candidate = error as { rpcCode?: unknown; domainData?: unknown; message?: unknown };
    if (typeof candidate.rpcCode === "number") {
      return {
        code: candidate.rpcCode,
        message: typeof candidate.message === "string" ? candidate.message : "AppServer request failed",
        ...(candidate.domainData === undefined ? {} : { data: candidate.domainData }),
      };
    }
  }
  return { code: -32603, message: error instanceof Error ? error.message : String(error) };
}

function send(socket: WebSocket, value: unknown, method = ""): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  let packet = value as Record<string, unknown>;
  const client = replyClient.getStore(),
    finish = ownerReply.getStore();
  const deliver = (reply: Record<string, unknown>) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      serializeHistoryReply(
        client && reply && "id" in reply && !(LOGICAL_CLIENT_FIELD in reply)
          ? { ...reply, [LOGICAL_CLIENT_FIELD]: client }
          : reply,
        method,
      ),
    );
  };
  if (packet && "id" in packet && !("method" in packet) && finish) {
    // A response never overtakes its committed custody record. Losing the
    // connection preserves that record for the existing reconciliation lane.
    void Promise.resolve(finish(packet))
      .then((receipt) => deliver({ ...packet, opencraftDshReceipt: receipt }))
      .catch(() => socket.close(1011, "DSH receipt persistence unavailable"));
  } else deliver(packet);
}
function sendClient(socket: WebSocket, clientId: string, packet: Record<string, unknown>): void {
  send(socket, { ...packet, [LOGICAL_CLIENT_FIELD]: clientId || undefined });
}

export async function startLocalAgentHost(
  options: {
    readonly legacyConversationSchedules?: false;
    readonly ownerHandoff?: {
      open(): boolean;
      nativeLost(): Promise<void>;
      recoverNative(restart: () => Promise<void>): Promise<void>;
      beginReceipt(request: unknown): OwnerReply | Promise<OwnerReply>;
      acknowledgeReceipt(input: unknown): void | Promise<void>;
      run<T>(operation: () => Promise<T>, reconciliation?: boolean): Promise<T>;
      control(action: string, input: any): Promise<unknown>;
    };
    readonly host?: string;
    readonly port?: number;
    /** Listen on this private Unix socket instead of TCP (workspace endpoint mode). */
    readonly socketPath?: string;
    readonly token?: string;
    readonly dshUrl?: string;
    readonly executionCli?: import("@opencraft/session-capabilities/execution-cli").ScopedExecutionCliPort;
    readonly sessionCapabilities?: import("@opencraft/session-capabilities").SessionCapabilityPort;
    readonly maintenanceDirectory?: string;
    readonly authorizeHostInput?: (threadId: string, inputId: string) => boolean | Promise<boolean>;
    readonly dshExecutable?: string;
    readonly dshRepository?: string;
    /** Stable operational cwd for packaged Daemon/DSH processes; never a Thread workspace. */
    readonly runtimeDirectory?: string;
    /** Explicit development/package path; the Agent Host never infers Electron's cwd. */
    readonly dshCapabilityPlugin?: string;
    readonly releaseSmokeModel?: { dataDirectory: string; serverId: string; proxyOrigin: string };
    readonly modelPolicyPath?: string;
    readonly dataDirectory?: string;
    readonly artifactDirectory?: string;
    readonly prepareArtifact?: (
      artifact: import("./artifacts/catalog.js").Artifact,
      owner: string,
      signal?: AbortSignal,
    ) => Promise<import("./artifacts/catalog.js").Artifact>;
    readonly environmentDataDirectory?: string;
    readonly executionContext?: "assets" | "legacy";
    readonly gitExecution?: {
      readonly directory: string;
      readonly workerFile: string;
      readonly machineId: string;
      /** Pinned issuer key of the sole ENV vault owner; enables opaque ENV delivery. */
      readonly environmentIssuer?: string;
      /** Worker that reads this owner's durable admission; required with `environmentIssuer`. */
      readonly admissionWorkerFile?: string;
    };
    readonly storage?: LocalAgentStorage;
    readonly machineIdentity?: RuntimeMachineIdentity;
    readonly modelStorageDirectory?: string;
    /** Application speech service is installed by Headless; not inferred for desktop/remote engines. */
    readonly speechModelManagement?: boolean;
    readonly projectStorageDirectory?: string;
    /** Host-owned root for Projectless Threads; defaults to ~/OpenCraft. */
    readonly projectlessWorkspaceDirectory?: string;
    /** Test/embedding override; desktop defaults to ~/.opencraft/skills. */
    readonly skillsDirectory?: string;
    readonly taskSkillDirectories?: readonly string[];
    readonly taskServerId?: string;
    readonly taskConversationCatalog?: (
      serverId: string,
      search: string,
      limit: number,
      cursor?: string | null,
    ) => Promise<unknown>;
    /** Per-engine new-Thread bridge routing. Absent keeps every legacy owner. */
    readonly bridge?: { readonly claudeCode?: BridgeEngineProviderOptions };
    /** Explicit Pi Engine composition owns its own model authority. */
    readonly nativePi?: boolean;
    readonly personalMachines?: Omit<PersonalMachinesOptions, "directory" | "ownerActorId" | "ownerToken">;
    readonly selfUpdate?: () => Promise<{ readonly started: boolean }>;
  } = {},
) {
  nodeObserver("dsh");
  const storage = options.storage ?? (await openLocalAgentStorageWithWorker({ dataDirectory: options.dataDirectory }));
  const cleanup: (() => void | Promise<void>)[] = [() => storage.close()];
  let stopAccepting: (() => Promise<void>) | undefined;
  let drainThreads: (() => Promise<void>) | undefined;
  const dispose = async () => {
    let failure: unknown;
    const releaseAll = [stopAccepting, drainThreads, ...[...cleanup].reverse()];
    for (const release of releaseAll) {
      try {
        await release?.();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;
  };
  try {
    const spaces = new ServerSpacesRuntime({
      directory: resolve(options.dataDirectory ?? join(homedir(), ".opencraft"), "collaboration"),
    });
    cleanup.push(() => spaces.close());
    await spaces.ready;
    const productDataRoot = resolve(options.dataDirectory ?? join(homedir(), ".opencraft"));
    const onboardingDeps = createOnboardingDeps(process.env, productDataRoot);
    const agentOnboarding = new AgentOnboardingService(onboardingDeps, (id) => {
      void connectedAgents?.resetEngine(id).catch(() => undefined);
    });
    cleanup.push(() => agentOnboarding.close());
    let closing = false;
    let onEngineExit: ((error: Error) => void) | undefined;
    let engineStatus: "ready" | "restarting" | "failed" = "ready";
    const bridgeToken = randomBytes(32).toString("hex");
    const persistentSkillsRoot = resolve(options.skillsDirectory ?? join(homedir(), ".opencraft", "skills"));
    const machineIdentity = options.machineIdentity
      ? parseRuntimeMachineIdentity(options.machineIdentity)
      : await readHostMachineIdentity(productDataRoot);
    const attachmentStaging = new LocalAttachmentStagingService(
      join(productDataRoot, "attachments"),
      options.artifactDirectory,
    );
    cleanup.push(() => attachmentStaging.close());
    let bridgeUrl: string | undefined;
    let capabilityLink: DshCapabilityLink | undefined;
    const managedConnectors = storage.connectors;
    const connectorListeners = new Set<(id: string) => void>();
    managedConnectors.subscribe((id) => {
      for (const listener of connectorListeners) listener(id);
    });
    const connectors = () => managedConnectors;
    let bridgeDirectory: string | undefined;
    cleanup.push(async () => {
      if (bridgeDirectory) await rm(bridgeDirectory, { recursive: true, force: true });
    });
    const patches: string[] = [];
    // OpenCraft does not distribute DSH. Without an installed runtime the host
    // still serves its other engines; DSH threads report that it is missing.
    const dshInstalled =
      Boolean(options.dshUrl) ||
      (await new DshSupervisor({
        executable: options.dshExecutable,
        repository: options.dshRepository,
        runtimeDirectory: options.runtimeDirectory,
      }).available());
    if (dshInstalled && !options.dshUrl && !process.env.OPENCRAFT_DSH_URL?.trim()) {
      const executable = resolve(
        options.dshExecutable ??
          process.env.OPENCRAFT_DSH_EXECUTABLE ??
          "runtime/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js",
      );
      const bundled = resolve(dirname(executable), "../../../../opencraft-capability-plugin.mjs");
      let plugin = resolve(options.dshCapabilityPlugin ?? bundled);
      try {
        await access(plugin);
      } catch {
        if (options.dshCapabilityPlugin !== undefined)
          throw new Error(`DSH capability plugin is unavailable at ${plugin}`);
        plugin = resolve("apps/local-agent-host/src/dsh-capability-plugin.mjs");
        await access(plugin);
      }
      bridgeDirectory = await mkdtemp(join(tmpdir(), "opencraft-engine-plugin-"));
      const patch = join(bridgeDirectory, "patch.json");
      let nativePlugin = plugin;
      // Source previews run DSH without the parent's TS loader. Packaged plugins
      // are already bundled; only source composition needs this build step.
      try {
        await access(resolve(dirname(plugin), "../../../packages/execution-environment/src/execution-environment.ts"));
        const { build } = await import("esbuild");
        nativePlugin = join(bridgeDirectory, "dsh-capability-plugin.mjs");
        // Bundled CommonJS dependencies need `require` in ESM,
        // the same banner the packaged DSH routing runtime uses.
        await build({
          entryPoints: [plugin],
          outfile: nativePlugin,
          bundle: true,
          platform: "node",
          format: "esm",
          target: "node24",
          logLevel: "silent",
          banner: {
            js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
          },
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const engineModule = (name: string) =>
        pathToFileURL(resolve(dirname(executable), `../../${name}/lib/index.js`)).href;
      await writeFile(
        patch,
        JSON.stringify([
          {
            id: "session-persistence-jsonl",
            name: resolve(dirname(plugin), "dsh-thread-persistence-plugin.mjs"),
            config: { moduleUrl: engineModule("dsh-session-persistence-jsonl") },
          },
          {
            id: "session-projection-cache",
            name: resolve(dirname(plugin), "dsh-thread-projection-plugin.mjs"),
            config: { moduleUrl: engineModule("dsh-session-projection-cache") },
          },
          {
            insert: [
              {
                id: "opencraft-capability",
                name: nativePlugin,
                config: {
                  modelPolicyPath: options.modelPolicyPath,
                  environmentDataDirectory: options.environmentDataDirectory,
                  executionContext: options.executionContext,
                  gitExecution: options.gitExecution,
                  token: bridgeToken,
                  ownerRequired: !!options.ownerHandoff,
                  releaseSmokeModel: options.releaseSmokeModel,
                  skillsRoot: join(bridgeDirectory, "skills"),
                  persistentSkillsRoot,
                  taskSkillsRoot: join(productDataRoot, "task-agent"),
                  checkpointRoot: resolve(options.dataDirectory ?? bridgeDirectory, "surface-checkpoints"),
                  toolsModuleUrl: pathToFileURL(resolve(dirname(executable), "../../dsh-tools/lib/index.js")).href,
                },
              },
            ],
          },
        ]),
        { mode: 0o600 },
      );
      patches.push(patch);
    }
    // Only the owned, patched engine has a refresh port. An external engine's
    // absence of support is permanent, not a failed refresh to retry on send.
    const skillRefresh = new SkillCatalogRefresh(
      patches.length
        ? async () => {
            if (!capabilityLink) throw new Error("The engine Skill catalog refresh bridge is not ready");
            await capabilityLink.invalidateSkills();
          }
        : null,
    );
    const profileSkills = new DshProfileSkillsHandler(persistentSkillsRoot, () => skillRefresh.changed());
    const supervisor = new DshSupervisor({
      ownerRequired: !!options.ownerHandoff,
      executable: options.dshExecutable,
      repository: options.dshRepository,
      runtimeDirectory: options.runtimeDirectory,
      dataDirectory: options.dataDirectory,
      onUnexpectedExit: (error) => onEngineExit?.(error),
      patches,
      onCapabilityBridge: (url) => {
        bridgeUrl = url;
        capabilityLink?.attach(url);
      },
    });
    cleanup.push(() => supervisor.stop());
    const dshUrl = options.dshUrl ?? (dshInstalled ? await supervisor.start() : null);
    const routing = storage.routing;
    const client =
      dshUrl === null
        ? new AbsentDshClient(routing)
        : new DshRoutedClient(dshUrl, routing, options.ownerHandoff ? bridgeToken : undefined);
    const socketClients = new Map<WebSocket, Map<string, LogicalClient>>();
    const catalogChanges = new ThreadCatalogPublisher((method, params) => {
      for (const [socket, clients] of socketClients)
        for (const state of clients.values()) {
          if (state.initialized) sendClient(socket, state.clientId, { jsonrpc: "2.0", method, params });
        }
    });
    cleanup.push(() => catalogChanges.clear());
    const lifecycle = new ThreadLifecycle(
      storage.threads,
      async (id) => {
        if (!capabilityLink) return { released: false };
        const result = await capabilityLink.thread("release", { sessionId: routing.native(id) });
        if (result.released && lifecycle.catalog.get(id)?.ephemeral) client.forgetVolatile(id);
        return result;
      },
      (method, params) => {
        catalogChanges.observeNotification(method, params);
        for (const [socket, clients] of socketClients)
          for (const state of clients.values()) {
            const id = params.threadId ?? params.thread?.id;
            const global = ["thread/name/updated", "thread/archived", "thread/unarchived", "thread/closed"].includes(
              method,
            );
            if (global || !id || lifecycle.attachments.has(state.key, id))
              sendClient(socket, state.clientId, { jsonrpc: "2.0", method, params });
          }
      },
    );
    drainThreads = () => lifecycle.close();
    let modelConfiguration: import("./model-config/dsh-adapter.js").DshModelConfigurationBridge | undefined;
    // Model configuration is owned by the model storage, not by DSH: Pi and Codex resolve the same models.json, so the
    // settings surface is mounted whenever storage exists. Only the DSH projection and legacy import depend on DSH.
    if (options.modelStorageDirectory) {
      const { ModelConfigurationRepository } = await import("./model-config/repository.js");
      const { ModelConfigurationService } = await import("./model-config/service.js");
      const { engineModelCredentials } = await import("./model-config/engine-credentials.js");
      const { DshModelEngineAdapter, DshModelConfigurationBridge, ProductModelEngine } =
        await import("./model-config/dsh-adapter.js");
      // Proxy mode (OPENCRAFT_PROXY_CALLER_FILE): no SecretStore over credentials.json is constructed here.
      const repository = new ModelConfigurationRepository(fileStateDocumentStore(options.modelStorageDirectory)),
        { credentials, caller } = await engineModelCredentials(options.modelStorageDirectory);
      if (dshInstalled && options.dataDirectory) {
        const { migrateDshModels } = await import("./model-config/migrate-dsh.js");
        await migrateDshModels(
          repository,
          credentials,
          options.dataDirectory,
          options.modelStorageDirectory,
          await client.call("settings.describe"),
        );
      }
      modelConfiguration = new DshModelConfigurationBridge(
        client,
        new ModelConfigurationService(
          repository,
          credentials,
          dshInstalled ? new DshModelEngineAdapter(client) : new ProductModelEngine(),
          caller,
        ),
        dshInstalled,
      );
      await modelConfiguration.initialize();
    }
    const authority = storage.executions;
    const adapter = new DshAppServerAdapter(
      client,
      modelConfiguration,
      authority,
      patches.length > 0,
      patches.length
        ? {
            read: async (threadId) => {
              if (!capabilityLink) throw new Error("DSH permission service is not ready");
              return capabilityLink.permissions(threadId);
            },
            set: async (threadId, preset) => {
              if (!capabilityLink) throw new Error("DSH permission service is not ready");
              return capabilityLink.permissions(threadId, preset);
            },
          }
        : undefined,
      options.speechModelManagement === true,
    );
    adapter.setAttachmentInputPreparer((threadId, input) =>
      attachmentStaging.prepareInput(input, threadId, options.prepareArtifact),
    );
    const projectlessWorkspaceRoot =
      (options.projectlessWorkspaceDirectory ?? process.env.OPENCRAFT_PROJECTLESS_WORKSPACE_DIRECTORY)?.trim() ||
      undefined;
    const workspaceResolver = new LocalWorkspaceResolver({ projectlessRoot: projectlessWorkspaceRoot });
    adapter.setWorkspaceResolver(workspaceResolver);
    const claudeBridge =
      options.bridge?.claudeCode === undefined
        ? undefined
        : new BridgeEngineProvider({
            ...options.bridge.claudeCode,
            engine: "claude-code",
            defaultCwd: options.bridge.claudeCode.defaultCwd ?? projectlessWorkspaceRoot ?? homedir(),
          });
    const connectedAgents = new ConnectedAgentHost(
      agentOnboarding,
      join(productDataRoot, "connected-agents"),
      projectlessWorkspaceRoot ?? homedir(),
      createOnboardingDeps(),
      claudeBridge === undefined ? undefined : { provider: claudeBridge, engines: ["claude-code"] },
      {
        nativePi: options.nativePi,
        modelPolicyPath: options.modelPolicyPath,
        executionCli: options.executionCli,
        resolveStagedAttachment: async (name, path) => {
          const ref = await attachmentStaging.referenceForHostPath(name, path);
          return ref?.location.kind === "host-file" ? { name: ref.name, path: ref.location.path } : null;
        },
      },
    );
    await connectedAgents.start();
    cleanup.push(() => connectedAgents.close());
    cleanup.push(
      connectedAgents.subscribe((method, params) => {
        if (
          method !== "thread/name/updated" ||
          typeof params.threadId !== "string" ||
          typeof params.threadName !== "string"
        )
          return;
        const projected = { ...params, threadName: storage.threads.manualTitle(params.threadId) ?? params.threadName };
        catalogChanges.observeNotification(method, projected);
        for (const [socket, clients] of socketClients)
          for (const state of clients.values()) {
            if (state.initialized) sendClient(socket, state.clientId, { jsonrpc: "2.0", method, params: projected });
          }
      }),
    );
    cleanup.push(() => adapter.close());
    // Every engine in this host delivers tool outputs through one capture, independent of viewers.
    const artifactCapture = new HostArtifactCapture(() => attachmentStaging.catalog, {
      roots: () => [
        ...(projectlessWorkspaceRoot ? [projectlessWorkspaceRoot] : []),
        ...generatedFileRootsFromEnvironment(),
      ],
      diagnostic: (entry) => console.warn("[local-agent-host]", JSON.stringify(entry)),
    })
      .observe((listener) => adapter.subscribe(listener))
      .observe((listener) => connectedAgents.subscribe(listener));
    cleanup.push(() => artifactCapture.close());
    cleanup.push(
      adapter.subscribe((method, params) => {
        const value = params as { threadId?: string };
        // Creation belongs to the committed lifecycle transaction, including ephemeral policy.
        if (method !== "thread/started" && value.threadId && lifecycle.catalog.get(value.threadId)?.ephemeral === false)
          catalogChanges.observeNotification(method, params);
      }),
    );
    const capabilities = new DshCapabilityBroker(undefined, options.sessionCapabilities);
    cleanup.push(() => capabilities.close());
    cleanup.push(() => capabilityLink?.close());
    if (patches.length) {
      capabilityLink = new DshCapabilityLink(bridgeToken, capabilities, authority, routing, () => {
        for (const [socket, clients] of socketClients)
          for (const state of clients.values()) {
            sendClient(socket, state.clientId, { jsonrpc: "2.0", method: "skills/changed", params: {} });
          }
      });
      if (bridgeUrl) capabilityLink.attach(bridgeUrl);
      for (const pending of routing.pending())
        await routing.reconcile(pending.logicalId, await capabilityLink.resolveGeneration(pending.logicalId));
    }
    if (capabilityLink)
      adapter.setBackgroundProofReader((threadId, messageId) => capabilityLink!.backgroundProof(threadId, messageId));
    if (options.releaseSmokeModel) {
      if (!capabilityLink) throw new Error("Release smoke model requires the owned DSH capability plugin");
      adapter.setReleaseSmokeInput((threadId, rpcId, inputId) => capabilityLink!.registerReleaseSmokeInput(threadId, rpcId, inputId));
    }
    if (capabilityLink) adapter.setModelInfoReader((provider, model) => capabilityLink!.modelInfo(provider, model));
    if (capabilityLink)
      adapter.setSkillInvocationValidator((threadId, skills) =>
        capabilityLink!.validateSkillInvocations(threadId, skills),
      );
    if (capabilityLink && options.dataDirectory) {
      const nativeHome = resolve(options.dataDirectory);
      const locations = new Map<string, { generation: number; path: string | null }>();
      adapter.setTranscriptCache(nativeHome, async (threadId) => {
        const generation = capabilityLink!.sourceGeneration,
          routes = routing.generations(threadId);
        const key = JSON.stringify(["dsh", generation, routes]);
        const paths: string[] = [];
        for (const route of routes) {
          let binding = locations.get(route.nativeId);
          if (!binding || binding.generation !== generation) {
            const source = await capabilityLink!.thread("historySource", { sessionId: route.nativeId });
            if (source.sessionId !== route.nativeId || generation !== capabilityLink!.sourceGeneration)
              throw new Error("DSH history source generation changed");
            const path = source.location?.path;
            if (path != null && typeof path !== "string") throw new Error("Invalid DSH history source location");
            binding = { generation, path: path ?? null };
            locations.set(route.nativeId, binding);
          }
          // Non-file/volatile backends retain their native read-only projection.
          if (binding.path === null) return null;
          await access(binding.path);
          paths.push(binding.path);
        }
        const source = await observeNativeTranscriptFiles(nativeHome, paths, key);
        return {
          ...source,
          async validate() {
            if (
              generation !== capabilityLink!.sourceGeneration ||
              JSON.stringify(["dsh", generation, routing.generations(threadId)]) !== key
            )
              throw new Error("DSH history source generation changed");
            for (const path of paths) await access(path);
            await source.validate();
          },
        };
      });
    }
    if (capabilityLink)
      adapter.setThreadEngine({
        goal: (params) =>
          capabilityLink!.thread("goal", { ...params, sessionId: routing.native(String(params.sessionId)) }),
        describe: async (params) => {
          const generation = routing.current(String(params.sessionId));
          const description = await capabilityLink!.thread("describe", { ...params, sessionId: generation.nativeId });
          return { ...description, historyHead: routing.resolveHistoryHead(generation, description.historyHead) };
        },
        create: async (params) => {
          const { dynamicTools, ...creation } = params;
          const sessionId = randomUUID();
          let created;
          try {
            created = await capabilityLink!.thread("create", {
              ...creation,
              sessionId,
              ...(dynamicTools === undefined ? {} : { capabilities: normalizeCapabilities(dynamicTools) }),
            });
          } catch (error) {
            await capabilityLink!.thread("release", { sessionId }).catch(() => undefined);
            throw error;
          }
          if (created.ephemeral) client.markVolatile(created.sessionId);
          return created;
        },
        resume: async (params) => {
          const id = String(params.sessionId);
          const configuration = lifecycle.catalog.configuration(id);
          const {
            developerInstructions: legacyDeveloperInstructions,
            baseInstructions: legacyBaseInstructions,
            ...runtimeConfiguration
          } = configuration;
          const agentPreset = lifecycle.catalog.get(id)?.extra?.dsh?.agentPreset;
          const selection = decodeModel(configuration.model);
          const resumed = await capabilityLink!.thread("resume", {
            ...runtimeConfiguration,
            ...params,
            ...selection,
            agentPreset,
            legacyInstructions: {
              baseInstructions: legacyBaseInstructions,
              developerInstructions: legacyDeveloperInstructions,
            },
            sessionId: routing.native(id),
          });
          // The native Web API's picker is process-local for a never-run session.
          // Restore its product-owned binding before resume/fork reads that picker.
          if (selection) {
            const models = await client.call<{ current?: { provider: string; model: string } }>("session.models", {
              sessionId: id,
            });
            if (models.current?.provider !== selection.provider || models.current?.model !== selection.model)
              await client.call("session.selectModel", { sessionId: id, ...selection });
          }
          if (capabilities.list(id).length) await capabilityLink!.register(id);
          return resumed;
        },
        fork: async (params) => {
          const source = String(params.sourceSessionId);
          const coordinates = routing.forkCoordinates(
            source,
            params.lastTurn as number | undefined,
            params.beforeTurn as number | undefined,
          );
          const { dynamicTools, ...forkParams } = params;
          const sessionId = randomUUID();
          let created;
          try {
            created = await capabilityLink!.thread("fork", {
              ...forkParams,
              sessionId,
              ...(dynamicTools === undefined ? {} : { capabilities: normalizeCapabilities(dynamicTools) }),
              sourceSessionId: coordinates.nativeId,
              lastTurn: coordinates.lastTurn,
              beforeTurn: coordinates.beforeTurn,
            });
          } catch (error) {
            await capabilityLink!.thread("release", { sessionId }).catch(() => undefined);
            throw error;
          }
          if (created.ephemeral) client.markVolatile(created.sessionId);
          return created;
        },
        inject: (params) =>
          capabilityLink!.thread("inject", { ...params, sessionId: routing.native(String(params.sessionId)) }),
        release: (params) =>
          capabilityLink!.thread("release", { ...params, sessionId: routing.native(String(params.sessionId)) }),
      });
    const prepareThreadExecution = async (threadId: string, inputId?: string) => {
      if (lifecycle.catalog.isArchived(threadId)) throw new Error("Unarchive the thread before preparing execution");
      await adapter.activateThread(threadId);
      await skillRefresh.ensureFresh();
      const current = authority.table.get(threadId);
      // Goal edits do not replace the running submission's employee. New inputs
      // still take precedence; source-less idle continuations get no authority.
      await prepareDshExecutionCapabilities(
        threadId,
        inputId,
        options.sessionCapabilities,
        capabilities,
        capabilityLink,
        current?.state === "running" ? current.turnId : undefined,
      );
    };
    const hostInputOwner: DshExecutionOwner = {
      connectionId: "opencraft-host-input",
      identity: { id: "opencraft-host-input", username: "Host input" },
    };
    capabilities.allowHostExecution(hostInputOwner);
    const scheduleDirectory = options.dataDirectory ?? (await mkdtemp(join(tmpdir(), "opencraft-schedules-")));
    if (!options.dataDirectory) cleanup.push(() => rm(scheduleDirectory, { recursive: true, force: true }));
    const rawInputs = fenceMaintenanceHostInputs(join(scheduleDirectory, "dsh-maintenance-inputs"),
      dshHostInputs(adapter, authority, lifecycle, prepareThreadExecution, hostInputOwner));
    const inputs: typeof rawInputs = options.ownerHandoff
      ? {
          policy: rawInputs.policy,
          receipt: (threadId, inputId, includeCompletion) => options.ownerHandoff!.run(() => rawInputs.receipt(threadId, inputId, includeCompletion), true),
          settleMaintenance: (threadId, inputId) => options.ownerHandoff!.run(() => rawInputs.settleMaintenance(threadId, inputId)),
          submit: (threadId, inputId, text, canAdmit, permissionSnapshot, releaseSmoke, maintenanceTurnId) =>
            options.ownerHandoff!.run(() =>
              rawInputs.submit(threadId, inputId, text, async () => options.ownerHandoff!.open() && (await canAdmit()), permissionSnapshot, releaseSmoke, maintenanceTurnId),
            ),
        }
      : rawInputs;
    const schedules = options.legacyConversationSchedules === false ? undefined : new ConversationSchedules(
      scheduleDirectory,
      dshScheduleExecutionPort(adapter, authority, lifecycle, prepareThreadExecution),
      Date.now,
      (event) => console.warn("[opencraft local host]", event.event),
      () => {
        for (const [socket, clients] of socketClients)
          for (const state of clients.values())
            sendClient(socket, state.clientId, { jsonrpc: "2.0", method: "opencraft/schedules/changed", params: {} });
      },
      () => options.ownerHandoff?.open() ?? true,
    );
    const recoveryOwner: DshExecutionOwner = {
      connectionId: "opencraft-recovery",
      identity: { id: "opencraft-recovery", username: "System recovery" },
    };
    capabilities.allowHostExecution(recoveryOwner);
    const interrupted = dshInterruptedTurns(
      scheduleDirectory,
      adapter,
      authority,
      lifecycle,
      prepareThreadExecution,
      recoveryOwner,
      () => options.ownerHandoff?.open() ?? true,
      options.maintenanceDirectory,
    );
    cleanup.push(() => interrupted.close());
    if (schedules) cleanup.push(() => schedules.close());
    const storageSummaries = [
      ...storage.summaries,
      ...(spaces.outcome
        ? [
            {
              name: "server-collaboration",
              status: spaces.outcome.status,
              appliedVersion: spaces.outcome.appliedVersion,
              movedAside: spaces.outcome.movedAsidePaths.length > 0,
            },
          ]
        : []),
      {
        name: "interrupted-turn-recovery",
        status: interrupted.recovery.outcome.status,
        appliedVersion: interrupted.recovery.outcome.appliedVersion,
        movedAside: interrupted.recovery.outcome.movedAsidePaths.length > 0,
      },
      ...(schedules ? [{
        name: "conversation-schedules",
        status: schedules.outcome.status,
        appliedVersion: schedules.outcome.appliedVersion,
        movedAside: schedules.outcome.movedAsidePaths.length > 0,
      }] : []),
    ];
    // Stop scheduling before draining native runtimes during Host shutdown.
    const drainLifecycle = drainThreads;
    drainThreads = async () => {
      await interrupted.close();
      await schedules?.close();
      // No paced delta should reference the catalog once its owner drains.
      adapter.stopPresentation();
      await drainLifecycle?.();
    };
    const restartBudget = new DshRestartBudget();
    restartBudget.ready();
    let restartOperation: Promise<void> | null = null;
    const restartEngine = (automatic = false, recoveringOwner = false): Promise<void> => {
      if (options.ownerHandoff && !recoveringOwner)
        return Promise.reject(new Error("Protocol-owned DSH requires fenced process handoff"));
      if (closing) return Promise.reject(new Error("Local host is closing"));
      if (options.dshUrl || process.env.OPENCRAFT_DSH_URL?.trim())
        return Promise.reject(new Error("Externally managed DSH must be restarted by its owner"));
      if (!dshInstalled) return Promise.reject(new Error("DeepSeek Harness (DSH) is not installed on this computer"));
      if (restartOperation) return restartOperation;
      if (automatic) restartBudget.begin();
      else restartBudget.reset();
      engineStatus = "restarting";
      for (const id of lifecycle.catalog.temporaryIds()) client.forgetVolatile(id);
      lifecycle.expireTemporaryThreads();
      adapter.engineUnavailable(new Error("DSH runtime stopped"));
      restartOperation = (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (automatic && !restartBudget.take()) throw new Error("DSH automatic restart budget exhausted");
            await supervisor.stop();
            if (closing) throw new Error("Local host is closing");
            client.baseUrl = await supervisor.start();
            if (closing) {
              await supervisor.stop();
              throw new Error("Local host is closing");
            }
            await client.call("host.describe");
            if (options.ownerHandoff) {
              await capabilityLink!.nativeOwner("seal-bootstrap");
              await capabilityLink!.nativeOwner("resume");
            }
            if (modelConfiguration) {
              await modelConfiguration.initialize();
              await modelConfiguration.config.synchronize(true);
            }
            if (capabilityLink) {
              const catalog = await client.call<{ items: Array<{ sessionId: string; cwd?: string }> }>("session.list");
              for (const session of catalog.items) {
                let current = routing.current(session.sessionId);
                const resolved = await capabilityLink.resolveGeneration(session.sessionId);
                if (await routing.reconcile(session.sessionId, resolved)) current = routing.current(session.sessionId);
                if (resolved.sessionId !== current.nativeId)
                  throw new Error("Checkpoint and logical routing disagree; recovery requires reconciliation");
                const models = await client.call<{ current?: { provider: string; model: string } }>("session.models", {
                  sessionId: session.sessionId,
                });
                if (!models.current) continue;
                const history = await client.call<{
                  events: Array<{ event: { seq: number; data?: { turn?: number } } }>;
                }>("session.history", { sessionId: session.sessionId, maxMessages: Number.MAX_SAFE_INTEGER });
                // A first interrupted request may not yet have a terminal checkpoint.
                // Capture the already-persisted native log before surface recovery.
                await capabilityLink.checkpoint(current.nativeId);
                await routing.stage(session.sessionId, session.sessionId + ".g" + (current.generation + 1), {
                  expectedNativeId: current.nativeId,
                  generation: current.generation + 1,
                  previousLastSeq: Math.max(-1, ...history.events.map((entry) => entry.event.seq)),
                  previousLastTurn: Math.max(0, ...history.events.map((entry) => entry.event.data?.turn ?? 0)),
                });
                const next = await capabilityLink.createGeneration({
                  logicalSessionId: session.sessionId,
                  sourceSessionId: current.nativeId,
                  cwd: session.cwd ?? homedir(),
                  provider: models.current.provider,
                  model: models.current.model,
                  legacyInstructions: lifecycle.catalog.configuration(session.sessionId),
                });
                await routing.publish(current.nativeId, {
                  logicalId: session.sessionId,
                  nativeId: next.sessionId,
                  generation: next.generation,
                  seedThroughSeq: next.seedThroughSeq,
                  seedThroughTurn: next.seedThroughTurn,
                  previousLastSeq: Math.max(-1, ...history.events.map((entry) => entry.event.seq)),
                  previousLastTurn: Math.max(0, ...history.events.map((entry) => entry.event.data?.turn ?? 0)),
                });
              }
            }
            await adapter.reconnectStreams();
            if (capabilityLink)
              for (const threadId of capabilities.threads()) {
                // Register only already-loaded generations. Idle display bindings stay
                // cold; their declarations will mount at the next execution activation.
                await capabilityLink.register(threadId);
              }
            engineStatus = "ready";
            restartBudget.ready();
            adapter.engineRecovered();
            return;
          } catch (error) {
            if (closing || attempt === 2) {
              // Recovery may fail after native admission was resumed. Do not leave
              // that writer running when the owner records recovery-required.
              if (recoveringOwner) await supervisor.stop();
              engineStatus = "failed";
              throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
          }
        }
      })().finally(() => {
        restartOperation = null;
      });
      return restartOperation;
    };
    onEngineExit = (error) => {
      if (closing) return;
      adapter.engineUnavailable(error);
      if (options.ownerHandoff) {
        engineStatus = "restarting";
        void options.ownerHandoff
          .recoverNative(() => restartEngine(true, true))
          .catch(() => {
            engineStatus = "failed";
          });
        return;
      }
      void restartEngine(true).catch(() => {
        engineStatus = "failed";
      });
    };
    const processes = new DurableHostProcessService(productDataRoot);
    cleanup.push(() => processes.close());
    const hostDocuments = new HostDocumentService(
      options.dataDirectory ? join(options.dataDirectory, "opencraft-host-documents.sqlite") : null,
      storage.documents,
    );
    cleanup.push(() => hostDocuments.close());
    const tasks = new TasksService(
      options.dataDirectory ? join(options.dataDirectory, "tasks.sqlite") : null,
      () => {
        for (const client of websocketServer.clients)
          send(client, { jsonrpc: "2.0", method: "opencraft/tasks/changed", params: {} });
      },
      storage.tasks,
    );
    cleanup.push(() => tasks.close());
    const projectDirectory = options.projectStorageDirectory ?? options.modelStorageDirectory ?? options.dataDirectory;
    const projects = new ProjectRepository(
      projectDirectory ? fileStateDocumentStore(projectDirectory) : memoryStateDocumentStore(),
    );
    const token = options.token ?? randomBytes(24).toString("base64url");
    /** The DSH engine child, observed by its parent in this PID namespace. */
    const engineExecutionIdentity = async (): Promise<ExecutionProcessIdentity | null> => {
      const pid = supervisor.processId;
      return pid && process.platform === "linux" ? observeNativeExecutionProcess(pid) : null;
    };
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      response.setHeader("cache-control", "no-store");
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (personalMachines && url.pathname.startsWith("/__opencraft_machines")) {
        void personalMachines.http(request, response);
        return;
      }
      if (url.pathname === "/host-inputs") {
        void handleHostInput(
          request,
          response,
          token,
          options.ownerHandoff ? rawInputs : inputs,
          options.authorizeHostInput,
          options.ownerHandoff,
        );
        return;
      }
      if (url.pathname === "/health") {
        // The engine's incarnation is attested here, in this Host's PID namespace; a client
        // (possibly in another container) compares it and never reads `enginePid` itself.
        void engineExecutionIdentity()
          .catch(() => null)
          .then((identity) => {
            response.statusCode = engineStatus === "ready" ? 200 : 503;
            response.end(
              `${JSON.stringify({
                ok: engineStatus === "ready",
                engine: "dsh",
                pid: process.pid,
                enginePid: supervisor.processId,
                engineIncarnation: identity?.pid === supervisor.processId ? identity.incarnation : null,
                status: engineStatus,
                hostInputs: 1,
                storage: storageSummaries,
              })}\n`,
            );
          });
        return;
      }
      response.statusCode = 404;
      response.end(`${JSON.stringify({ ok: false, error: "Not found" })}\n`);
    });
    const personalMachines = options.personalMachines
      ? new PersonalMachines({
          directory: productDataRoot,
          ownerActorId: spaces.context().actorId,
          ownerToken: token,
          ...options.personalMachines,
        })
      : undefined;
    if (personalMachines) {
      cleanup.push(() => personalMachines.close());
      await personalMachines.ready();
    }
    const websocketServer = new WebSocketServer({ noServer: true });
    stopAccepting = async () => {
      closing = true;
      await personalMachines?.close();
      for (const client of websocketServer.clients) client.close(1001, "OpenCraft is quitting");
      websocketServer.close();
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    server.on("upgrade", (request, socket, head) => {
      if (personalMachines?.upgrade(request, socket, head)) return;
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/rpc" || url.searchParams.get("token") !== token) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      websocketServer.handleUpgrade(request, socket, head, (client) =>
        websocketServer.emit("connection", client, request),
      );
    });
    websocketServer.on("connection", (socket) => {
      const httpRequests = new Map<string, AbortController>();
      const physicalId = randomUUID(),
        clients = new Map<string, LogicalClient>();
      socketClients.set(socket, clients);
      const logicalClient = (clientId: string) => {
        let state = clients.get(clientId);
        if (!state) {
          const key = physicalId + ":" + clientId + ":" + randomUUID();
          state = {
            key,
            clientId,
            owner: { connectionId: key, identity: { id: "local-user", username: "local" } },
            offered: new Map(),
            openedThreads: new Set(),
          };
          clients.set(clientId, state);
        }
        return state;
      };
      const disconnectClient = async (state: LogicalClient) => {
        if (clients.get(state.clientId) === state) clients.delete(state.clientId);
        const ownedThreads = capabilities.threads(state.owner);
        lifecycle.revokeClient(state.key);
        capabilities.disconnect(state.owner);
        authority.disconnect(state.owner);
        state.unsubscribeInteractions?.();
        state.offered.clear();
        state.openedThreads.clear();
        await Promise.allSettled(
          ownedThreads.map((threadId) =>
            lifecycle.enqueue(threadId, async () => {
              // A successor may already have established its own capability lease.
              if (capabilities.list(threadId).length === 0) await capabilityLink?.unregister(threadId);
            }),
          ),
        );
        await lifecycle.disconnect(state.key);
      };
      const deliver = (method: string, params: unknown) => {
        const value = params as { threadId?: string; thread?: { id: string }; requestId?: unknown };
        const id = value?.threadId ?? value?.thread?.id;
        if (id) lifecycle.touch(id);
        for (const state of clients.values()) {
          if (method === "serverRequest/resolved") state.offered.delete(String(value.requestId));
          if (!id || lifecycle.receivesNotifications(state.key, id))
            sendClient(socket, state.clientId, { jsonrpc: "2.0", method, params });
        }
      };
      const unsubscribe = adapter.subscribe(deliver);
      const unsubscribeAgents = connectedAgents.subscribe((method, params) => {
        if (method !== "thread/name/updated") deliver(method, params);
      });
      const observesInteraction = (state: LogicalClient, threadId: string) =>
        socket.readyState === WebSocket.OPEN &&
        clients.get(state.clientId) === state &&
        state.initialized === true &&
        (state.openedThreads.has(threadId) || lifecycle.receivesNotifications(state.key, threadId));
      const publishShared = (threadId: string, state: LogicalClient) => {
        if (!state.sharedInteractions || !observesInteraction(state, threadId)) return;
        sendClient(socket, state.clientId, {
          jsonrpc: "2.0",
          method: SHARED_INTERACTIONS_CHANGED,
          params: adapter.interactions.shared.snapshot(threadId, true),
        });
      };
      const unsubscribeShared = adapter.interactions.shared.subscribe((threadId) => {
        for (const state of clients.values()) publishShared(threadId, state);
      });
      const unsubscribeProcesses = processes.subscribe((method, params) =>
        send(socket, { jsonrpc: "2.0", method, params }),
      );
      const connectorChanged = (id: string) => {
        for (const state of clients.values())
          sendClient(socket, state.clientId, { jsonrpc: "2.0", method: "connectors/managed/changed", params: { id } });
      };
      connectorListeners.add(connectorChanged);
      const unsubscribeDocuments = hostDocuments.subscribe((params) => {
        for (const state of clients.values())
          sendClient(socket, state.clientId, { jsonrpc: "2.0", method: HOST_STORAGE.changed, params });
      });
      const unsubscribeSpaces = spaces.subscribe(() => {
        for (const state of clients.values())
          sendClient(socket, state.clientId, { method: SERVER_SPACES_CHANGED, params: {} });
      });
      socket.once("close", unsubscribeSpaces);
      socket.on("message", async (data, isBinary) => {
        if (isBinary) {
          socket.close(1003, "Text frames only");
          return;
        }
        let request: JsonRpcMessage;
        try {
          request = JSON.parse(data.toString("utf8")) as JsonRpcMessage;
        } catch {
          send(socket, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } });
          return;
        }
        const clientId =
          typeof request?.[LOGICAL_CLIENT_FIELD] === "string" ? (request[LOGICAL_CLIENT_FIELD] as string) : "";
        if (clientId.length > 4096) {
          socket.close(1008, "Invalid logical client");
          return;
        }
        const state = logicalClient(clientId),
          { owner, offered, openedThreads } = state;
        if (request.method === "opencraft/owner/receipt" && options.ownerHandoff) {
          try {
            await options.ownerHandoff.acknowledgeReceipt(request.params);
          } catch {
            socket.close(1008, "DSH receipt rejected");
          }
          return;
        }
        const dispatchRequest = async () => {
          const spaceParam = (request.params as { collaborationSpaceId?: unknown } | undefined)?.collaborationSpaceId;
          if (request.method === "thread/start" && spaceParam !== undefined && typeof spaceParam !== "string") {
            send(socket, { id: request.id, error: { code: -32602, message: "Invalid Server" } });
            return;
          }
          const creationSpaceId =
            request.method === "thread/start" && typeof spaceParam === "string"
              ? spaceParam
              : (state.selectedSpaceId ?? "myself");
          if (request.method === "thread/start" && request.params && typeof request.params === "object") {
            if (!spaces.hasMember(spaces.context().actorId, creationSpaceId)) {
              send(socket, { id: request.id, error: { code: -32004, message: "Server unavailable" } });
              return;
            }
            const { collaborationSpaceId: unused, ...nativeParams } = request.params as Record<string, unknown>;
            request = { ...request, params: nativeParams };
          }
          if (request.method === SERVER_SPACES_METHOD && "id" in request) {
            try {
              const command = request.params as ServerSpaceCommand;
              const result = await spaces.command(undefined, command);
              if (command.action === "select") state.selectedSpaceId = command.spaceId;
              send(socket, { id: request.id, result });
            } catch (error) {
              send(socket, { id: request.id, error: rpcError(error) });
            }
            return;
          }
          if (request.method === "runtime/client/disconnect" && !("id" in request)) {
            await disconnectClient(state);
            return;
          }
          if (
            request &&
            typeof request === "object" &&
            typeof request.id === "string" &&
            !("method" in request) &&
            ("result" in request || "error" in request)
          ) {
            if (capabilities.respond(owner, request.id, request.result, request.error)) return;
            const interactionId = request.id,
              threadId = offered.get(interactionId);
            if (!threadId || state.sharedInteractions || !observesInteraction(state, threadId)) return;
            try {
              await adapter.interactions.respond(interactionId, request, () => {
                if (
                  state.sharedInteractions ||
                  offered.get(interactionId) !== threadId ||
                  !observesInteraction(state, threadId)
                )
                  throw new Error("Interaction subscription expired");
              });
            } catch (error) {
              if (error instanceof InteractionFault) return;
              console.error("[opencraft local host] interaction response failed", error);
              socket.close(1011, "Interaction response failed; reconnect to recover pending requests");
            }
            return;
          }
          if (
            request &&
            typeof request === "object" &&
            "id" in request &&
            (request.method === SHARED_INTERACTIONS_READ || request.method === SHARED_INTERACTIONS_RESPOND)
          ) {
            const p = (request.params ?? {}) as Record<string, unknown>,
              threadId = typeof p.threadId === "string" ? p.threadId : "";
            if (!observesInteraction(state, threadId)) {
              send(socket, { id: request.id, error: { code: 403, message: "Conversation subscription required" } });
              return;
            }
            try {
              if (request.method === SHARED_INTERACTIONS_READ) {
                send(socket, { id: request.id, result: adapter.interactions.shared.snapshot(threadId, true) });
                return;
              }
              if (
                typeof p.interactionId !== "string" ||
                !p.interactionId ||
                typeof p.submissionId !== "string" ||
                !p.submissionId ||
                typeof p.result !== "object" ||
                p.result === null ||
                Array.isArray(p.result)
              )
                throw new Error("Invalid interaction response");
              const disposition = await adapter.interactions.respondShared(
                threadId,
                p.interactionId,
                p.submissionId,
                p.result,
                () => {
                  if (!observesInteraction(state, threadId)) throw new Error("Interaction subscription expired");
                },
              );
              if (clients.get(clientId) === state)
                send(socket, {
                  id: request.id,
                  result: { disposition, snapshot: adapter.interactions.shared.snapshot(threadId, true) },
                });
            } catch (error) {
              if (clients.get(clientId) === state) send(socket, { id: request.id, error: rpcError(error) });
            }
            return;
          }
          // JSON-RPC notifications (including initialized) have no response.
          if (request && typeof request === "object" && !("id" in request) && typeof request.method === "string")
            return;
          if (
            !request ||
            typeof request !== "object" ||
            (typeof request.id !== "string" && typeof request.id !== "number") ||
            typeof request.method !== "string"
          ) {
            send(socket, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
            return;
          }
          try {
            if (request.method === "opencraft/agent-session/export-context") {
              const threadId = (request.params as { threadId?: unknown } | undefined)?.threadId;
              if (!state.initialized || typeof threadId !== "string" || !/^(codex|cursor)_/u.test(threadId))
                throw new Error("Conversation context unavailable");
              const context = await lifecycle.enqueue(threadId, () =>
                connectedAgents.dispatch(request.method as string, { threadId }),
              );
              send(socket, {
                jsonrpc: "2.0",
                id: request.id,
                result: { ...(context as object), collaborationSpaceId: spaces.spaceFor("local", threadId) },
              });
              return;
            }
            if (
              request.method === "opencraft/agent-session/status" ||
              request.method === "opencraft/agent-session/release"
            ) {
              const params = request.params as { threadId?: unknown } | undefined;
              if (!state.initialized || typeof params?.threadId !== "string" || !params.threadId.startsWith("codex_"))
                throw new Error("Native session unavailable");
              const threadId = params.threadId,
                method = request.method;
              const result = await lifecycle.enqueue(threadId, async () => {
                lifecycle.assertClient(state.key);
                if (
                  method === "opencraft/agent-session/release" &&
                  (lifecycle.attachments.count(threadId) > 1 ||
                    (lifecycle.attachments.count(threadId) === 1 && !lifecycle.attachments.has(state.key, threadId)))
                )
                  throw new Error("Other OpenCraft clients are using this conversation");
                return connectedAgents.dispatch(method, { threadId });
              });
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (request.method === "opencraft/agents/usage") {
              if (request.params != null && (typeof request.params !== "object" || Array.isArray(request.params)))
                throw new Error("Invalid usage query");
              const params = request.params as { threadId?: unknown; force?: unknown } | undefined;
              if (
                (params?.threadId !== undefined && typeof params.threadId !== "string") ||
                (params?.force !== undefined && typeof params.force !== "boolean")
              )
                throw new Error("Invalid usage query");
              send(socket, {
                jsonrpc: "2.0",
                id: request.id,
                result: await connectedAgents.usage((params as { threadId?: string; force?: boolean }) ?? {}),
              });
              return;
            }
            if (request.method === "opencraft/turn-recovery/read") {
              send(socket, {
                jsonrpc: "2.0",
                id: request.id,
                result: { recovery: interrupted.recovery.notice(String((request.params as any)?.threadId ?? "")) },
              });
              return;
            }
            if (
              [
                "turn/start",
                "turn/steer",
                "turn/interrupt",
                "thread/archive",
                "thread/delete",
                "thread/goal/set",
                "thread/goal/clear",
                "thread/queue/add",
                "thread/queue/start",
              ].includes(request.method)
            )
              interrupted.recovery.handled(String((request.params as any)?.threadId ?? ""));
            if (request.method.startsWith("opencraft/schedules/")) {
              if (!schedules) {
                send(socket, { jsonrpc: "2.0", id: request.id, error: CONVERSATION_SCHEDULES_UNSUPPORTED });
                return;
              }
              const result =
                request.method === "opencraft/schedules/list"
                  ? schedules.list()
                  : await schedules.handle(request.method, request.params, owner.identity.id);
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (request.method.startsWith("opencraft/tasks/")) {
              const result = tasks.handle(request.method, request.params);
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (
              request.method === "opencraft/agents/onboarding/history" ||
              request.method === "opencraft/agents/onboarding/import"
            ) {
              const params = request.params as { id?: unknown; cursor?: unknown; conversationIds?: unknown } | null;
              if (!params || (params.id !== "codex" && params.id !== "cursor"))
                throw new Error("Invalid history source");
              if (request.method.endsWith("/history")) {
                if (
                  Object.keys(params).some((key) => !["id", "cursor"].includes(key)) ||
                  (params.cursor !== undefined && (typeof params.cursor !== "string" || params.cursor.length > 4096))
                )
                  throw new Error("Invalid history cursor");
                const result = await connectedAgents.localConversations(
                  params.id,
                  params.cursor as string | undefined,
                  (threadId) => spaces.hasAssignment("local", threadId),
                );
                send(socket, { jsonrpc: "2.0", id: request.id, result });
                return;
              }
              if (
                Object.keys(params).some((key) => !["id", "conversationIds"].includes(key)) ||
                !Array.isArray(params.conversationIds) ||
                params.conversationIds.length > 100 ||
                params.conversationIds.some((id) => typeof id !== "string" || !/^[a-f0-9-]{32,64}$/u.test(id))
              )
                throw new Error("Invalid history selection");
              const imported: { id: string; threadId: string }[] = [],
                failed: string[] = [];
              for (const id of new Set(params.conversationIds as string[])) {
                try {
                  lifecycle.assertClient(state.key);
                  const thread = await connectedAgents.importLocalConversation(params.id, id);
                  if (!spaces.hasAssignment("local", thread.id))
                    await spaces.assign(undefined, "local", thread.id, "myself");
                  // The native routing ledger and audience are durable before any catalog notification.
                  catalogChanges.observeResult("thread/unarchive", {}, { thread });
                  imported.push({ id, threadId: thread.id });
                } catch {
                  failed.push(id);
                }
              }
              send(socket, { jsonrpc: "2.0", id: request.id, result: { imported, failed } });
              return;
            }
            if (
              request.method === "opencraft/agents/onboarding/status" ||
              request.method === "opencraft/agents/onboarding/act" ||
              request.method === "opencraft/agents/onboarding/models"
            ) {
              const statusRescan =
                request.method === "opencraft/agents/onboarding/status" &&
                Boolean((request.params as { rescan?: unknown } | null)?.rescan);
              const result =
                request.method === "opencraft/agents/onboarding/status"
                  ? {
                      ...(await connectedAgents.status(statusRescan ? { rescan: true } : undefined)),
                      historyImport: true,
                    }
                  : request.method === "opencraft/agents/onboarding/models"
                    ? {
                        models: await connectedAgents.listAgentModels(
                          String((request.params as { id?: string } | null)?.id ?? ""),
                        ),
                      }
                    : await (async () => {
                        const actParams = (
                          request.params && typeof request.params === "object" ? request.params : {}
                        ) as { id?: unknown; action?: unknown };
                        const updated = await agentOnboarding.act(request.params);
                        if (
                          typeof actParams.id === "string" &&
                          (actParams.action === "sign-in" || actParams.action === "submit-code")
                        ) {
                          await connectedAgents
                            .resetEngine(actParams.id as Parameters<typeof connectedAgents.resetEngine>[0])
                            .catch(() => undefined);
                        } else {
                          connectedAgents.invalidateDiscovery();
                        }
                        return { ...updated, historyImport: true };
                      })();
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (request.method === "model/list") {
              const nativeScope = (request.params as { threadId?: unknown } | undefined)?.threadId;
              if (
                typeof nativeScope === "string" &&
                /^(codex|cursor|claude|codebuddy)_/u.test(nativeScope) &&
                connectedAgents.owns("thread/read", { threadId: nativeScope })
              ) {
                const extras = await connectedAgents.models(nativeScope);
                send(
                  socket,
                  { jsonrpc: "2.0", id: request.id, result: { data: extras, nextCursor: null } },
                  request.method,
                );
                return;
              }
              const paging = (request.params ?? {}) as { cursor?: unknown; limit?: unknown };
              const size = typeof paging.limit === "number" ? Math.min(200, Math.max(1, Math.floor(paging.limit))) : 50;
              const connectedCursor =
                typeof paging.cursor === "string" ? /^opencraft-connected-models:(\d+)$/u.exec(paging.cursor) : null;
              const extras = await connectedAgents.models();
              const listed = connectedCursor
                ? { data: [], nextCursor: null }
                : ((await adapter.dispatchOwned(
                    request.method,
                    request.params,
                    owner,
                    request.id as string | number,
                  )) as { data?: unknown[]; nextCursor?: string | null });
              const data = (listed.data ?? []).map((value) => {
                const model = value as Record<string, unknown>;
                return { ...model, agentId: model.agentId ?? "dsh", agentLabel: model.agentLabel ?? "DSH" };
              });
              let nextCursor = listed.nextCursor ?? null;
              if (nextCursor === null) {
                const offset = connectedCursor ? Number(connectedCursor[1]) : 0;
                const remaining = Math.max(0, size - data.length);
                data.push(...extras.slice(offset, offset + remaining));
                nextCursor =
                  offset + remaining < extras.length ? `opencraft-connected-models:${offset + remaining}` : null;
              }
              send(socket, { jsonrpc: "2.0", id: request.id, result: { ...listed, data, nextCursor } }, request.method);
              return;
            }
            if (request.method === "runtime/machine/read") {
              send(socket, {
                jsonrpc: "2.0",
                id: request.id,
                result: { machine: machineIdentity, agent: "OpenCraft" },
              });
              return;
            }
            if (request.method === MACHINE_SELF_UPDATE_METHOD) {
              if (!options.selfUpdate)
                throw Object.assign(new Error("Machine self-update is unavailable on this host"), { rpcCode: -32601 });
              send(socket, { jsonrpc: "2.0", id: request.id, result: await options.selfUpdate() });
              return;
            }
            if (request.method === PERSONAL_MACHINES_METHOD) {
              if (!personalMachines)
                throw Object.assign(new Error("Personal machine enrollment is unavailable"), { rpcCode: -32601 });
              const result = await personalMachines.command(request.params as PersonalMachineCommand);
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (request.method.startsWith("storage/documents/")) {
              const result = hostDocuments.handle(request.method, request.params);
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (request.method.startsWith("connectors/managed/")) {
              const result = await connectors().handle(request.method, request.params);
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            if (request.method.startsWith("attachment/")) {
              const result = await attachmentStaging.handle(request.method, request.params);
              send(socket, { jsonrpc: "2.0", id: request.id, result });
              return;
            }
            const targetThread = (request.params as { threadId?: string } | null)?.threadId;
            if (request.method.startsWith("turn/") && typeof targetThread === "string")
              lifecycle.assertOpen(targetThread);
            const prepareExecution = async () => {
              const parameters = request.params as
                { clientUserMessageId?: unknown; queuedSubmissionId?: string } | undefined;
              const queued =
                request.method === "thread/queue/start" && typeof targetThread === "string"
                  ? parameters?.queuedSubmissionId
                    ? authority.queueStore.find(targetThread, parameters.queuedSubmissionId)
                    : authority.queueStore.pending(targetThread)[0]
                  : null;
              if (
                ["turn/start", "thread/queue/start", "thread/goal/set"].includes(request.method as string) &&
                typeof targetThread === "string"
              )
                await prepareThreadExecution(
                  targetThread,
                  queued?.clientUserMessageId ??
                    (typeof parameters?.clientUserMessageId === "string" ? parameters.clientUserMessageId : undefined),
                );
            };
            if (request.method === "runtime/http/cancel") {
              const id = (request.params as { requestId: string }).requestId;
              const active = httpRequests.get(id);
              active?.abort();
              send(socket, { jsonrpc: "2.0", id: request.id, result: { cancelled: !!active } });
              return;
            }
            if (request.method === "runtime/http/request") {
              const params = request.params as Parameters<typeof requestLoopback>[0] & { requestId: string };
              if (typeof params?.requestId !== "string" || httpRequests.has(params.requestId))
                throw new Error("Invalid or duplicate HTTP request identity");
              const abort = new AbortController();
              httpRequests.set(params.requestId, abort);
              try {
                const address = server.address();
                const ports = [
                  Number(new URL(client.baseUrl).port),
                  ...(bridgeUrl ? [Number(new URL(bridgeUrl).port)] : []),
                  ...(address && typeof address !== "string" ? [address.port] : []),
                ];
                const result = await requestLoopback(params, abort.signal, ports);
                send(socket, { jsonrpc: "2.0", id: request.id, result });
              } finally {
                httpRequests.delete(params.requestId);
              }
              return;
            }
            if (request.method === "runtime/capabilities/register") {
              const params = request.params as { threadId: string; dynamicTools: unknown };
              await lifecycle.enqueue(params.threadId, async () => {
                lifecycle.assertClient(state.key);
                if (!openedThreads.has(params?.threadId))
                  throw new Error("Open the thread before registering its capabilities");
                if (!capabilityLink) throw new Error("This host cannot register engine capabilities");
                const sameOwner = capabilities.threads(owner).includes(params.threadId);
                const unchanged = sameOwner && capabilities.matches(params.threadId, owner, params.dynamicTools);
                if (authority.table.get(params.threadId) && !unchanged)
                  throw new Error("Cannot replace capabilities of an active execution");
                if (unchanged) {
                  const expected = capabilities.list(params.threadId).length;
                  const engineRegistration = await capabilityLink.register(params.threadId);
                  verifyDshCapabilityRegistration(expected, engineRegistration, { allowDeferred: true });
                  send(socket, { jsonrpc: "2.0", id: request.id, result: engineRegistration });
                  return;
                }
                await capabilityLink.validate(normalizeCapabilities(params.dynamicTools));
                lifecycle.assertClient(state.key);
                const registered = capabilities.register(params.threadId, owner, params.dynamicTools, (frame) =>
                  sendClient(socket, clientId, { jsonrpc: "2.0", ...frame }),
                );
                await capabilityLink.unregister(params.threadId);
                const engineRegistration = await capabilityLink.register(params.threadId);
                verifyDshCapabilityRegistration(registered.length, engineRegistration, { allowDeferred: true });
                send(socket, { jsonrpc: "2.0", id: request.id, result: engineRegistration });
              });
              return;
            }
            const readSkills = async () => {
              if (!capabilityLink) throw new Error("This DSH host does not expose complete Skill metadata");
              await skillRefresh.ensureFresh();
              const threadId = [...openedThreads].at(-1);
              const cwd = threadId
                ? (
                    (await adapter.dispatch("thread/read", { threadId, includeTurns: false })) as {
                      thread: { cwd: string };
                    }
                  ).thread.cwd
                : (await client.call<{ cwd: string }>("host.describe")).cwd;
              const params = request.params as { cwds?: string[]; forceReload?: boolean } | undefined;
              const cwds = params?.cwds?.length ? params.cwds : [cwd];
              return {
                data: await Promise.all(
                  cwds.map((cwd) => capabilityLink!.skills(threadId, cwd, params?.forceReload === true)),
                ),
              };
            };
            // Validate and snapshot before creating a native child/catalog entry. A malformed
            // declaration must not leave a successfully created but unacknowledged thread.
            const bindsCapabilities = ["thread/start", "thread/resume", "thread/fork"].includes(request.method);
            const toolSpecs = bindsCapabilities
              ? structuredClone(
                  (request.params as { dynamicTools?: unknown } | undefined)?.dynamicTools ??
                    (request.method === "thread/fork"
                      ? capabilities.specs(String((request.params as { threadId: string }).threadId), owner)
                      : undefined),
                )
              : undefined;
            if (toolSpecs !== undefined) {
              const normalized = normalizeCapabilities(toolSpecs);
              if (capabilityLink) await capabilityLink.validate(normalized);
            }
            const dispatchThread = async (method: string, params: Record<string, unknown>) => {
              if (connectedAgents.owns(method, params)) {
                if (method === "thread/start") {
                  const workspace = await workspaceResolver.resolve(params);
                  return connectedAgents.dispatch(method, {
                    ...params,
                    cwd: workspace.cwd,
                    runtimeWorkspaceRoots: workspace.runtimeWorkspaceRoots,
                  });
                }
                // Native forks inherit native settings. Catalog configuration is
                // advisory and must not inject a different engine's saved default.
                if (
                  method === "thread/fork" &&
                  String(params.threadId).startsWith("codex_") &&
                  (request.params as { model?: unknown } | undefined)?.model == null
                ) {
                  const { model: inheritedModel, ...nativeParams } = params;
                  return connectedAgents.dispatch(method, nativeParams);
                }
                return connectedAgents.dispatch(method, params);
              }
              if (method === "thread/list" && params.cursor == null) {
                const reply = (await adapter.dispatchOwned(method, params, owner, request.id as string | number)) as {
                  data: unknown[];
                };
                return { ...reply, data: [...reply.data, ...(await connectedAgents.threads())] };
              }
              lifecycle.assertClient(state.key);
              await prepareExecution();
              lifecycle.assertClient(state.key);
              const reply = await adapter.dispatchOwned(
                method,
                toolSpecs === undefined ? params : { ...params, dynamicTools: toolSpecs },
                owner,
                request.id as string | number,
              );
              const id = (reply as { thread?: { id?: string } } | null)?.thread?.id;
              try {
                lifecycle.assertClient(state.key);
                if (bindsCapabilities && id && toolSpecs !== undefined) {
                  const registered = capabilities.register(id, owner, toolSpecs, (frame) =>
                    sendClient(socket, clientId, { jsonrpc: "2.0", ...frame }),
                  );
                  if (capabilityLink) {
                    if (method === "thread/resume") await capabilityLink.unregister(id);
                    lifecycle.assertClient(state.key);
                    const mounted = await capabilityLink.register(id);
                    lifecycle.assertClient(state.key);
                    verifyDshCapabilityRegistration(registered.length, mounted, {
                      allowDeferred: method === "thread/resume",
                    });
                  }
                }
                return reply;
              } catch (error) {
                if (id && (method === "thread/start" || method === "thread/fork")) {
                  capabilities.release(id, owner);
                  // Reclaim only this newly-created idle runtime. Durable history
                  // is never deleted as compensation for a failed attachment.
                  await capabilityLink?.thread("release", { sessionId: routing.native(id) }).catch(() => undefined);
                }
                throw error;
              }
            };
            let result =
              request.method === "project/list"
                ? await projects.list(
                    request.params as import("@opencraft/appserver-protocol/generated/v2").ProjectListParams,
                  )
                : request.method === "project/create"
                  ? await projects.create(
                      request.params as import("@opencraft/appserver-protocol/generated/v2").ProjectCreateParams,
                    )
                  : request.method === "skills/list"
                    ? await readSkills()
                    : PROFILE_SKILLS_METHODS.has(request.method as ProfileSkillsMethod)
                      ? await profileSkills.handle(request.method as ProfileSkillsMethod, request.params)
                      : request.method.startsWith("process/")
                        ? await processes.dispatch(request.method, request.params)
                        : request.method.startsWith("fs/")
                          ? await fileRequest(request.method, request.params)
                          : request.method.startsWith("thread/") || request.method === "turn/start"
                            ? await lifecycle.dispatch(
                                request.method,
                                (request.params ?? {}) as Record<string, unknown>,
                                state.key,
                                dispatchThread,
                              )
                            : await adapter.dispatchOwned(
                                request.method,
                                request.params,
                                owner,
                                request.id as string | number,
                              );
            if (["thread/start", "thread/fork"].includes(request.method)) {
              const created = (result as { thread?: { id?: string } })?.thread?.id;
              if (created) {
                const source = (request.params as { threadId?: string })?.threadId;
                const targetSpace =
                  request.method === "thread/fork" && source ? spaces.spaceFor("local", source) : creationSpaceId;
                try {
                  await spaces.assign(undefined, "local", created, targetSpace);
                } catch {
                  throw Object.assign(new Error("Conversation could not be confirmed"), {
                    rpcCode: -32000,
                    domainData: { resultUnknown: true },
                  });
                }
              }
            }
            if (request.method === "thread/delete" || request.method === "thread/list")
              catalogChanges.observeResult(request.method, request.params, result);
            if (request.method === "thread/list") result = catalogChanges.projectList(request.params, result);
            if (request.method === "initialize") {
              state.initialized = true;
              state.sharedInteractions = !!(
                request.params as { capabilities?: { extensions?: Record<string, unknown> } } | undefined
              )?.capabilities?.extensions?.[SHARED_INTERACTIONS_EXTENSION];
              const initialized = result as import("@opencraft/appserver-protocol").AppServerInitializeResponse;
              result = {
                ...initialized,
                capabilities: {
                  ...initialized.capabilities,
                  extensions: {
                    ...initialized.capabilities?.extensions,
                    [SHARED_INTERACTIONS_EXTENSION]: { version: 1 },
                    [OPENCRAFT_TERMINAL_RESTORE_EXTENSION]: { version: 1 },
                    [OPENCRAFT_ATTACHMENT_STAGING_EXTENSION]: attachmentStaging.capability,
                    ...(schedules ? { [CONVERSATION_SCHEDULES_EXTENSION]: {
                      version: 1,
                      target: "existing-thread",
                      repeat: "fixed-interval",
                      summary: true,
                      calendar: true,
                    } } : {}),
                    [TURN_RECOVERY_EXTENSION]: { version: 1 },
                    "opencraft/execution-engines": {
                      version: 1,
                      defaultEngine:
                        (
                          initialized.capabilities?.extensions?.["opencraft/execution-engines"] as
                            { defaultEngine?: string } | undefined
                        )?.defaultEngine ?? "dsh",
                      providers: [
                        ...((
                          initialized.capabilities?.extensions?.["opencraft/execution-engines"] as
                            { providers?: unknown[] } | undefined
                        )?.providers ?? []),
                        ...(await connectedAgents.executionProviders()),
                        ...(claudeBridge
                          ? [
                              {
                                id: "claude-code",
                                label: "Claude Code",
                                threadPrefix: claudeBridge.threadPrefix,
                                modelPrefix: claudeBridge.modelPrefix,
                                extensions: claudeBridge.extensions,
                              },
                            ]
                          : []),
                      ],
                    },
                    "opencraft/agent-session": { version: 1, contextExport: ["codex", "cursor"] },
                    "opencraft/scoped-model-catalog": { version: 1 },
                    "opencraft/agent-usage": { version: 1, providers: ["codex", "cursor"] },
                    "opencraft/server-spaces": { version: 1 },
                    ...(personalMachines ? { "opencraft/personal-machines": { version: 1 } } : {}),
                    ...(options.selfUpdate ? { "opencraft/machine-runtime": { version: 1, selfUpdate: true } } : {}),
                    ...(claudeBridge === undefined
                      ? {}
                      : {
                          [OPENCRAFT_STEER_EVIDENCE_EXTENSION]:
                            claudeBridge.extensions[OPENCRAFT_STEER_EVIDENCE_EXTENSION],
                        }),
                  },
                },
              };
            }
            if (request.method === "thread/archive" && typeof targetThread === "string") {
              schedules?.suspend(targetThread);
              await adapter.invalidateTranscriptCache(targetThread);
            }
            if (request.method === "thread/delete" && typeof targetThread === "string")
              await adapter.invalidateTranscriptCache(targetThread);
            const capabilityThreadId =
              (result as { thread?: { id?: string } } | null)?.thread?.id ??
              (request.params as { threadId?: string } | undefined)?.threadId;
            if (request.method === "thread/unsubscribe" && typeof capabilityThreadId === "string") {
              openedThreads.delete(capabilityThreadId);
              for (const [id, threadId] of offered) if (threadId === capabilityThreadId) offered.delete(id);
            }
            if (
              typeof capabilityThreadId === "string" &&
              ["thread/start", "thread/resume", "thread/fork", "thread/read", "turn/start"].includes(request.method)
            )
              publishShared(capabilityThreadId, state);
            if (request.method === "turn/start" && typeof capabilityThreadId === "string")
              lifecycle.acceptedTurn(capabilityThreadId, request.params as Record<string, unknown>);
            send(socket, { jsonrpc: "2.0", id: request.id, result }, request.method);
            // Initialization (including preflight) must not claim another client's
            // user interactions. Only a connection opening a thread may answer it.
            if (
              ["thread/start", "thread/resume", "thread/fork", "turn/start"].includes(request.method) &&
              socket.readyState === WebSocket.OPEN
            ) {
              const reply = result as { thread?: { id?: string } } | null;
              const params = request.params as { threadId?: string } | undefined;
              const threadId = reply?.thread?.id ?? params?.threadId;
              if (typeof threadId === "string") openedThreads.add(threadId);
              state.unsubscribeInteractions?.();
              state.unsubscribeInteractions = adapter.interactions.subscribe((interaction) => {
                const threadId = interaction.params.threadId;
                if (
                  state.sharedInteractions ||
                  !openedThreads.has(threadId) ||
                  !observesInteraction(state, threadId) ||
                  offered.has(interaction.id)
                )
                  return;
                offered.set(interaction.id, threadId);
                sendClient(socket, clientId, { jsonrpc: "2.0", ...interaction });
              });
            }
          } catch (error) {
            send(socket, { jsonrpc: "2.0", id: request.id, error: rpcError(error) });
          }
        };
        try {
          await replyClient.run(clientId, () =>
            options.ownerHandoff
              ? options.ownerHandoff.run(async () => {
                  if (!("id" in request) || !("method" in request)) return dispatchRequest();
                  return ownerReply.run(await options.ownerHandoff!.beginReceipt(request), dispatchRequest);
                }, dshHandoffReconciliation(request))
              : dispatchRequest(),
          );
        } catch {
          sendClient(socket, clientId, {
            jsonrpc: "2.0",
            id: request.id,
            error: { code: -32001, message: "DSH admission fenced" },
          });
        }
      });
      socket.once("close", () => {
        unsubscribeShared();
        for (const pending of httpRequests.values()) pending.abort();
        socketClients.delete(socket);
        for (const state of [...clients.values()]) void disconnectClient(state).catch(() => undefined);
        unsubscribe();
        unsubscribeAgents();
        unsubscribeProcesses();
        connectorListeners.delete(connectorChanged);
        unsubscribeDocuments();
      });
    });
    if (
      options.socketPath !== undefined &&
      (!isAbsolute(options.socketPath) ||
        Buffer.byteLength(options.socketPath) > 107 ||
        options.port !== undefined ||
        options.host !== undefined)
    )
      throw new Error("Local Agent Host socket must be a short absolute path without a TCP address");
    if (options.socketPath !== undefined) await rm(options.socketPath, { force: true });
    await new Promise<void>((resolvePromise, reject) => {
      server.once("error", reject);
      const listening = () => {
        server.off("error", reject);
        resolvePromise();
      };
      if (options.socketPath !== undefined) server.listen(options.socketPath, listening);
      else server.listen(options.port ?? 0, options.host ?? "127.0.0.1", listening);
    });
    if (options.socketPath !== undefined) await chmod(options.socketPath, 0o600);
    const address = server.address();
    if (address === null || (typeof address === "string" && options.socketPath === undefined))
      throw new Error("Local Agent Host did not bind a TCP port");
    if (options.dataDirectory) {
      const taskAgent = await startTasksAgent({
        admission: options.ownerHandoff,
        directory: join(options.dataDirectory, "task-agent"),
        skillRoots: options.taskSkillDirectories ?? [],
        service: tasks,
        catalog: options.taskServerId
          ? async (search, limit, serverId = options.taskServerId, cursor) => {
              if (serverId !== options.taskServerId) {
                if (!serverId || !options.taskConversationCatalog)
                  throw new Error("Task conversation server is unavailable");
                return options.taskConversationCatalog(serverId, search, limit, cursor);
              }
              const result = (await adapter.dispatch("thread/list", {
                limit,
                searchTerm: search || null,
                archived: false,
                cursor: cursor ?? null,
              })) as { data: { id: string; name?: string; preview?: string }[]; nextCursor?: string | null };
              return {
                conversations: result.data.map((thread) => ({
                  serverId: options.taskServerId,
                  threadId: thread.id,
                  title: thread.name || thread.preview || thread.id,
                })),
                nextCursor: result.nextCursor ?? null,
              };
            }
          : undefined,
      });
      cleanup.push(() => taskAgent.close());
      // A patched engine can announce its bridge after Host startup. Keep the
      // dirty revision so skills/list and the next send retry when it is ready.
      await skillRefresh.changed().catch(() => undefined);
    }
    client.sealBootstrap();
    if (options.ownerHandoff && dshInstalled) await capabilityLink!.nativeOwner("seal-bootstrap");
    if (options.ownerHandoff?.open() && dshInstalled) await capabilityLink!.nativeOwner("resume");
    schedules?.start();
    interrupted.recovery.wake();
    const websocketUrl =
      typeof address === "string"
        ? `ws+unix://${options.socketPath}:/rpc?token=${encodeURIComponent(token)}`
        : `ws://127.0.0.1:${address.port}/rpc?token=${encodeURIComponent(token)}`;
    return {
      websocketUrl,
      inputs,
      // Without an installed DSH there is no native writer to fence: report an
      // empty, complete native owner so Host storage handoff proceeds unchanged.
      nativeOwner: (action: "inspect" | "fence" | "resume" | "seal-release" | "abort-release") =>
        dshInstalled
          ? capabilityLink!.nativeOwner(action)
          : Promise.resolve(
              action === "inspect"
                ? { owner: "absent", pid: null, configuration: null, coverage: "complete", activeCount: 0, records: [] }
                : {},
            ),
      async handoffObservation(
        native: { id: string; turns: [string, string][]; rpcInputs: [string, string][] }[] = [],
      ) {
        const schedulesState = schedules?.handoffObservation() ?? { flights: 0, plans: 0, unfinished: 0 },
          recovery = interrupted.recovery.handoffObservation();
        const executions = authority.handoffObservation(
          native.flatMap((record) => {
            const logical = routing.logical(record.id);
            return [{ ...record, threadId: logical ?? record.id }];
          }),
        );
        const coverage =
          storageSummaries.some((row) => row.movedAside) ||
          (modelConfiguration && !(await modelConfiguration.config.appliedStateCurrent()))
            ? "unknown"
            : "complete";
        return {
          coverage,
          activeCount:
            executions.activeCount +
            schedulesState.flights +
            schedulesState.plans +
            schedulesState.unfinished +
            recovery.flights +
            recovery.unfinished,
          executions,
          schedules: schedulesState,
          recovery,
        };
      },
      resumeBackground() {
        schedules?.start();
        interrupted.recovery.wake();
      },
      get storageOutcomes() {
        return storageSummaries;
      },
      get dshUrl() {
        return client.baseUrl;
      },
      get engineProcessId() {
        return supervisor.processId;
      },
      engineExecutionIdentity,
      get engineState() {
        return engineStatus;
      },
      restartEngine: (automatic = false) => restartEngine(automatic),
      async close(): Promise<void> {
        if (closing) return;
        closing = true;
        await restartOperation?.catch(() => undefined);
        await dispose();
      },
    };
  } catch (error) {
    try {
      await dispose();
    } catch {
      /* Preserve the startup failure after releasing every resource. */
    }
    throw error;
  }
}

function dshHandoffReconciliation(request: JsonRpcMessage): boolean {
  if (!("method" in request)) return true;
  return [
    "runtime/client/disconnect",
    "turn/interrupt",
    "thread/queue/remove",
    "thread/goal/clear",
    "thread/goal/pause",
    "opencraft/turn-recovery/read",
    "opencraft/interactions/read",
    "opencraft/interactions/respond",
  ].includes(String(request.method));
}
