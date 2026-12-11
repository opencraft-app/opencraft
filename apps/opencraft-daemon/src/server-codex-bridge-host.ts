import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { acquireCodexWriter, CodexCoreControlClient } from "@opencraft/account-pool-host";
import { CodexCoreReadIsolation } from "@opencraft/account-pool-host/codex-core-read-isolation";
import type { BridgeGatewayOptions } from "@opencraft/agent-bridge-host/gateway";
import type {
  DuplexTransport,
  TransportStatus,
  TransportSubmissionContext,
} from "@opencraft/appserver-client/transport";
import type { AppServerThread } from "@opencraft/appserver-protocol";
import {
  COLLABORATION_CAPABILITIES,
  COLLABORATION_METHOD,
  type CollaborationCapabilities,
} from "@opencraft/appserver-protocol/collaboration";
import {
  OPENCRAFT_DESKTOP_ATTACH,
  OPENCRAFT_DESKTOP_EXTENSION,
  OPENCRAFT_DESKTOP_RELEASE,
} from "@opencraft/appserver-protocol/desktop";
import type { GitExecutionHandoff, GitExecutionReservation } from "@opencraft/execution-environment/git-execution";
import type { EnvironmentLaunchLocator } from "@opencraft/execution-environment/environment-launch-receiver";
import type { EnvironmentMetadataPort } from "@opencraft/execution-environment/environment-metadata";
import type { HumanGitExecutionPort } from "@opencraft/execution-environment/human-git-execution";
import type { LocalDesktopOwner, LocalDesktopService } from "@opencraft/local-agent-host/desktop";
import type { DatabaseOutcome } from "@opencraft/sqlite-node";
import { BridgeExecutionAdmissionTransport, type BridgeExecutionAdmissionPort } from "./bridge-execution-admission.js";
import { codexAttachmentsService, type CodexAttachmentsOptions } from "./codex-attachments-service.js";
import { resolveCodexPermissions } from "./codex-bridge-host.js";
import { codexClearedPermissionStart } from "./codex-permission-start.js";
import type { CodexEnvironmentLaunchPort } from "./codex-engine-adapter.js";
import { queueDiscardOrigin } from "./queue-discard-origin.js";
import { collaborationQueueGuard, type CollaborationQueueOwners } from "./codex-bridge-owners.js";
import { codexContinuationService, type CodexContinuationService } from "./codex-continuation-service.js";
import {
  CodexHostServices,
  codexAccountsService,
  codexMaintenanceService,
  codexModelsService,
  codexPinsService,
  codexTasksService,
  codexTitlesService,
  type CodexHostService,
  type CodexHostServiceClients,
  type RunAccountEnable,
} from "./codex-host-services.js";
import { codexLegacyHandoffService } from "./codex-legacy-handoff.js";
import { codexAdmissionPaused } from "./codex-maintenance.js";
import { reportedCodexExecution, type CodexRuntimeEndpoints } from "./codex-native-core-transport.js";
import { CodexNativeFallback } from "./codex-native-fallback.js";
import { CodexTranscriptHistory, CODEX_TRANSCRIPT_PAGE_BYTES } from "./codex-transcript-history.js";
import { CodexNativeReader } from "./codex-native-reader.js";
import { CodexNativeStorage } from "./codex-native-storage.js";
import { readInputCompletion } from "./input-completion.js";
import { CodexOrchestrationControl, OrchestrationControlError } from "./codex-orchestration-control.js";
import { CodexProviderBridge } from "./codex-provider-bridge.js";
import { codexSchedulesService, scheduleCreatorAuthority, unsupportedCodexSchedules } from "./codex-schedules-service.js";
import {
  ExecutionLeaseStore,
  originalExecutionInputIds,
  snapshotExecutionSubmission,
  type ExecutionSubmission,
} from "./execution-lease-store.js";
import { OpenCraftHostStateDatabase } from "./opencraft-host-state-database.js";
import { OpenCraftHostQueue } from "./opencraft-host-queue.js";
import {
  assertSubmissionIdentity,
  readThreadMessageIds,
  ThreadIdentity,
  type ThreadMetadataFactory,
} from "./thread-identity.js";
import { TokenUsageCollector } from "./token-usage-collector.js";
import { OpenCraftTokenUsageLedger, type UsageSubmission } from "./token-usage-ledger.js";
import { labelUsagePeople } from "./token-usage-people.js";
import { TokenUsageQueryError } from "./token-usage-query.js";
import { TokenUsageQueryService } from "./token-usage-query-service.js";
import { CodexTokenUsageRuntime } from "./token-usage-runtime.js";
import { TokenUsageStateDatabase } from "./token-usage-state-database.js";
import { TokenUsageTelemetry } from "./token-usage-telemetry.js";

type Value = Record<string, unknown>;
const object = (value: unknown): Value =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Value) : {};
const text = (value: unknown): string => (typeof value === "string" ? value : "");

export interface ServerCodexBridgeHostOptions {
  readonly legacyConversationSchedules?: false;
  readonly releaseWorkPaused?: () => boolean;
  readonly allowsReleaseSmoke?: (actor: TransportSubmissionContext["actorContext"], threadId: string, cwd: unknown) => boolean;
  readonly coreEndpoint: string;
  readonly coreAuthToken: string;
  readonly coreRuntime?: CodexRuntimeEndpoints;
  readonly runAccountEnable?: RunAccountEnable;
  readonly bridge: BridgeGatewayOptions;
  readonly admission: BridgeExecutionAdmissionPort;
  readonly codexDataDirectory: string;
  readonly artifactDirectory?: string;
  readonly prepareArtifact?: CodexAttachmentsOptions["prepareArtifact"];
  readonly readGeneratedFile?: CodexAttachmentsOptions["readGeneratedFile"];
  readonly createThreadMetadata?: ThreadMetadataFactory;
  readonly environmentLaunch?: CodexEnvironmentLaunchPort;
  readonly environmentMetadata?: Pick<EnvironmentMetadataPort, "bind" | "project">;
  readonly createExecutionGit?: (native: {
    inspect(value: GitExecutionHandoff): Promise<boolean>;
    inspectReservation(value: GitExecutionReservation): Promise<boolean>;
  }) => Pick<HumanGitExecutionPort, "reserve" | "prepare" | "close">;
  readonly tokenUsage?: {
    readonly queryWorkerEntry?: string;
    readonly serverId: string;
    readonly actor: (
      context: NonNullable<TransportSubmissionContext["actorContext"]>,
    ) => { id: string; kind: "human" | "session" } | null;
    readonly submission?: (threadId: string, inputId: string) => UsageSubmission | null;
    readonly person?: (actorId: string) => { kind: string; displayName: string } | null;
    readonly derivedQueries?: TokenUsageQueryService;
  };
  readonly collaboration?: {
    readonly capabilities?: CollaborationCapabilities;
    command(
      context: NonNullable<TransportSubmissionContext["actorContext"]>,
      body: Value,
      submission?: TransportSubmissionContext,
    ): Promise<unknown>;
    authorize(
      context: NonNullable<TransportSubmissionContext["actorContext"]>,
      threadId: string,
      inputId: string,
      input?: readonly unknown[],
    ): void;
    prepare?(
      context: NonNullable<TransportSubmissionContext["actorContext"]>,
      input: readonly unknown[],
    ): Promise<unknown>;
    topology?(threadId: string): { parentThreadId: string | null; visibility: "visible" | "hidden" } | null;
    restoreScheduledSubmission?(threadId: string, actor: import("@opencraft/identity-core/actors").ActorContext): TransportSubmissionContext;
    scheduledInputPermissions?(threadId: string, inputId: string): Record<string, unknown> | undefined;
    restoreWorkspaceSubmission?(
      threadId: string,
      inputId: string,
      submission: ExecutionSubmission | undefined,
    ): Promise<TransportSubmissionContext>;
  };
  readonly collaborationInput?: CollaborationQueueOwners["collaborationInput"];
  readonly nativeTool?: (
    context: { threadId: string; turnId: string; callId: string },
    tool: { namespace: string | null; name: string },
    args: unknown,
    signal: AbortSignal,
  ) => Promise<unknown> | null;
  readonly observeThreadIdentities?: (identities: ReturnType<CodexProviderBridge["threadIdentities"]>) => void;
  readonly creationTools?: () => readonly Record<string, unknown>[];
  readonly filterGatewayModelCatalog?: (path: string, actorId: string | null, models: unknown[]) => Promise<unknown[]>;
  readonly prepareReleaseSmokeModel?: (
    threadId: string,
    nativeThreadId: string,
    inputId: string,
  ) => Promise<{ created: boolean; retire: () => Promise<void> } | undefined>;
  readonly recordAutomationSmoke?: (threadId: string, inputId: string, shell: Record<string, unknown>) => void;
  readonly modelViewer?: (context: TransportSubmissionContext) => string | null;
  readonly maintenanceReserves?: (threadId: string, turnId: string) => Promise<boolean>;
  readonly desktop?: LocalDesktopService;
  readonly projectlessWorkspaceDirectory?: string;
  readonly allocatePrivateWorkspace?: (key: string) => Promise<string>;
  readonly authorizePrivateWorkspace?: (input: Record<string, unknown>, receipt?: string,
    readRetainedCwd?: () => Promise<string | undefined>) => Promise<void>;
  readonly storageOpened?: (outcomes: readonly { name: string; outcome: DatabaseOutcome }[]) => void;
}

/**
 * Single-stack Server Codex Host: every Codex Thread runs through the provider
 * bridge over `CodexNativeFallback` with standalone Host services and owners —
 * no `CodexEngineAdapter` instance, duplicate native connection, or duplicate
 * Host queue / recovery / schedule loops underneath.
 */
function withCapturedPermission(context: TransportSubmissionContext, submission: ExecutionSubmission): TransportSubmissionContext {
  return {
    ...context,
    automatedExecution: true,
    executionPrincipal: undefined,
    permissionSelection: submission.permissionSelection ?? "",
  };
}

export function createServerCodexBridgeHost(options: ServerCodexBridgeHostOptions) {
  const directory = options.codexDataDirectory;
  const reader = new CodexNativeReader(options.coreEndpoint, options.coreAuthToken, 30_000, options.coreRuntime);
  const control = new CodexCoreControlClient(options.coreEndpoint, options.coreAuthToken);
  const historyReads = new CodexCoreReadIsolation(
    (signal) => reader.health(signal),
    { maxPayload: CODEX_TRANSCRIPT_PAGE_BYTES, concurrency: 4, queue: 64, timeoutMs: 30_000 },
  );
  const pageReads = new CodexCoreReadIsolation((signal) => reader.health(signal),
    { maxPayload: CODEX_TRANSCRIPT_PAGE_BYTES, concurrency: 4, queue: 64, timeoutMs: 30_000 });
  const isolatedRead = async (method: string, params: Value, signal?: AbortSignal): Promise<unknown> => {
    const reply = object(JSON.parse(await historyReads.read({ id: randomUUID(), method, params }, signal)));
    if (reply.error) {
      const failure = object(reply.error);
      throw Object.assign(new Error(text(failure.message) || "Codex history read failed"), failure);
    }
    return reply.result;
  };
  const paused = () => codexAdmissionPaused(directory);
  const hostIncarnation = randomUUID();

  let releaseOverlaysLock: (() => void | Promise<void>) | undefined;
  let cachedCodexHome = "";
  let hostState: OpenCraftHostStateDatabase | undefined;
  let hostQueue: OpenCraftHostQueue | undefined;
  let identity: ThreadIdentity | undefined;
  let executionLeases: ExecutionLeaseStore | undefined;
  let tokenUsageState: TokenUsageStateDatabase | undefined;
  let tokenUsage: CodexTokenUsageRuntime | TokenUsageCollector | null = null;
  let tokenUsageQueries: TokenUsageQueryService | null = null;
  let tokenUsageStorageUnavailable = false;
  let closed = false;
  let openingStores: Promise<void> | undefined;

  const gitNativeIncarnation = async (): Promise<string | undefined> => {
    if (closed) return undefined;
    return reportedCodexExecution(await reader.health(AbortSignal.timeout(1500)));
  };

  const inspectGitNative = async (value: GitExecutionHandoff | GitExecutionReservation): Promise<boolean> => {
    try {
      const threadId = value.scope.threadId;
      const incarnation = await gitNativeIncarnation();
      if (!incarnation || incarnation !== value.native.incarnation) return false;
      if ("turnId" in value.native) {
        const page = object(
          await reader.request("thread/turns/list", {
            threadId,
            limit: 1,
            sortDirection: "desc",
            itemsView: "notLoaded",
          }),
        );
        const turn = object(Array.isArray(page.data) && page.data.length === 1 ? page.data[0] : null);
        if (turn.id !== value.native.turnId || turn.status !== "inProgress") return false;
        const state = object(object(await reader.request("thread/read", { threadId, includeTurns: false })).thread);
        if (object(state.status).type !== "active") return false;
      }
      return !closed && (await gitNativeIncarnation()) === incarnation;
    } catch {
      return false;
    }
  };

  const executionGit = options.createExecutionGit?.({
    inspect: inspectGitNative,
    inspectReservation: inspectGitNative,
  });

  const environmentLaunch = options.environmentLaunch;
  if (environmentLaunch && !executionGit) throw Error("Codex environment delivery requires execution admission");
  if (environmentLaunch && !options.environmentMetadata) throw Error("Codex environment delivery requires environment metadata");
  const stageEnvironment = async (locator: EnvironmentLaunchLocator, current: () => void) => {
    if (!environmentLaunch) throw Error("environment_launch_unavailable");
    const capability = object(await reader.request("opencraft/environment/launch", {}));
    current();
    if (capability.version !== 1 || capability.turnAdmission !== true || capability.purpose !== "codex" ||
        capability.instance !== environmentLaunch.instance || typeof capability.key !== "string" || !capability.key)
      throw Error("environment_launch_unavailable");
    const reply = await environmentLaunch.launch({
      purpose: "codex", instance: environmentLaunch.instance, key: capability.key,
    }, locator);
    current();
    const staged = object(await reader.request("opencraft/environment/stage", { locator, reply }));
    current();
    if (typeof staged.key !== "string" || !staged.key) throw Error("environment_launch_unavailable");
    return { locator, key: staged.key };
  };
  const syncEnvironmentProject = async (publicId: string, nativeId: string): Promise<string | null> => {
    const metadata = options.environmentMetadata;
    if (!metadata) throw Error("environment_launch_unavailable");
    // Both IDs come from the Host's Bridge binding. Project scope is read
    // from the metadata owner and is never taken from a Turn request.
    const project = await metadata.project("local-codex", publicId);
    if (publicId !== nativeId) await metadata.bind("local-codex", nativeId, project);
    return project;
  };
  const assertEnvironmentCurrent = (context: TransportSubmissionContext) => {
    if (closed) throw Error("environment_launch_unavailable");
    assertSubmissionIdentity(context);
  };

  const attachments = codexAttachmentsService({
    directory,
    artifactDirectory: options.artifactDirectory,
    prepareArtifact: options.prepareArtifact,
    readGeneratedFile: options.readGeneratedFile,
    codexHome: async () => {
      const home = object(await reader.initializeResult()).codexHome;
      return typeof home === "string" ? home : undefined;
    },
  });

  const usageSubmissionByRecord = () => {
    const submission = options.tokenUsage?.submission;
    return submission
      ? (threadId: string, inputId: string) => submission(identities.toPublic(threadId) ?? threadId, inputId)
      : undefined;
  };
  const usageIdentity = (
    recordThreadId: string,
    publicThreadId: string,
    inputId: string,
    mode: "start" | "steer",
    context: TransportSubmissionContext,
  ): UsageSubmission => {
    const actor = context.actorContext ? options.tokenUsage?.actor(context.actorContext) : null;
    const trusted = options.tokenUsage?.submission?.(publicThreadId, inputId);
    return {
      threadId: recordThreadId,
      inputId,
      actorId: trusted?.sourceKind === "system" ? trusted.actorId : (actor?.id ?? trusted?.actorId ?? null),
      actorKind:
        trusted?.sourceKind === "system" ? trusted.actorKind : (actor?.kind ?? trusted?.actorKind ?? "unknown"),
      mode,
      sourceKind:
        trusted?.sourceKind === "system"
          ? "system"
          : actor?.kind === "human"
            ? "human"
            : actor?.kind === "session"
              ? "system"
              : (trusted?.sourceKind ?? "unknown"),
      submittedAt: Date.now(),
    };
  };

  const reportStorage = () => {
    if (!options.storageOpened) return;
    options.storageOpened([
      ...(hostState ? [{ name: "opencraft-host-state", outcome: hostState.outcome }] : []),
      ...(servicesRef?.storage() ?? []),
    ]);
  };

  const ensureStoresOpen = (): Promise<void> =>
    (openingStores ??= (async () => {
      await mkdir(join(directory, "runtime"), { recursive: true, mode: 0o700 });
      releaseOverlaysLock = await acquireCodexWriter(join(directory, "host-overlays-owner"));
      try {
        hostState = new OpenCraftHostStateDatabase(directory);
        hostQueue = new OpenCraftHostQueue(directory, hostState.sql, { recoverPending: false });
        executionLeases = new ExecutionLeaseStore(hostState.sql);
        executionLeases.suspend();
        identity = new ThreadIdentity(hostState.database, {
          createMetadata: options.createThreadMetadata,
          databasePath: hostState.path,
          readMessageIds: (threadId, turnId, signal) =>
            readThreadMessageIds(
              (method, params) => servicesRef!.request(method, params, 30_000),
              threadId,
              turnId,
              signal,
            ),
          notify: (method, params) => servicesRef?.broadcast(method, params),
        });
        if (options.tokenUsage) {
          try {
            const telemetry = new TokenUsageTelemetry();
            tokenUsageState = new TokenUsageStateDatabase(directory, hostState.path);
            const usageEntry = options.tokenUsage.queryWorkerEntry;
            const derived = options.tokenUsage.derivedQueries;
            if (usageEntry) {
              tokenUsage = await TokenUsageCollector.start(
                {
                  entry: usageEntry,
                  directory,
                  serverId: options.tokenUsage.serverId,
                  projectLegacy: derived ? false : undefined,
                  submission: !!options.tokenUsage.submission,
                  derived: !!derived,
                },
                {
                  request: (method, params) => reader.request(method, params),
                  submission: usageSubmissionByRecord(),
                  diagnostic: () => {},
                  invalidate: derived ? (threadId, path) => derived.invalidate(threadId, path) : undefined,
                  failed: () => {
                    tokenUsage = null;
                  },
                },
              );
            } else {
              const initHome = object(await reader.initializeResult().catch(() => null)).codexHome;
              if (typeof initHome === "string" && initHome) cachedCodexHome = initHome;
              const nativeStorage = new CodexNativeStorage(() => cachedCodexHome || join(directory, "runtime"));
              tokenUsage = new CodexTokenUsageRuntime(
                new OpenCraftTokenUsageLedger(tokenUsageState, options.tokenUsage.serverId, Date.now, telemetry, {
                  projectLegacy: derived ? false : undefined,
                }),
                {
                  request: (method, params) => reader.request(method, params),
                  source: (threadId, path) => nativeStorage.resolve(threadId, path),
                  submission: usageSubmissionByRecord(),
                  diagnostic: () => {},
                  derived,
                },
              );
            }
            if (derived) tokenUsageQueries = derived;
            else if (usageEntry) {
              tokenUsageQueries = new TokenUsageQueryService({
                entry: usageEntry,
                databasePath: join(directory, "token-usage.sqlite"),
                serverId: options.tokenUsage.serverId,
                telemetry,
              });
            }
          } catch {
            tokenUsageStorageUnavailable = true;
            if (!options.tokenUsage.derivedQueries) tokenUsageQueries?.close();
            tokenUsageQueries = null;
            const usage = tokenUsage;
            tokenUsage = null;
            if (usage instanceof TokenUsageCollector) await usage.close().catch(() => {});
            else usage?.close();
            tokenUsageState?.close();
            tokenUsageState = undefined;
          }
        }
        reportStorage();
      } catch (error) {
        await identity?.close().catch(() => {});
        identity = undefined;
        hostQueue = undefined;
        hostState?.close();
        hostState = undefined;
        await Promise.resolve(releaseOverlaysLock?.()).catch(() => {});
        releaseOverlaysLock = undefined;
        openingStores = undefined;
        throw error;
      }
    })());

  const transcriptHistory = new CodexTranscriptHistory(directory, () => cachedCodexHome || join(directory, "runtime"), async (method, params, signal) => {
    const reply = object(JSON.parse(await pageReads.read({ id: randomUUID(), method, params }, signal)));
    if (reply.error) throw Object.assign(new Error(text(object(reply.error).message)), object(reply.error));
    return reply.result;
  });
  const readTranscript = async (method: string, params: Value) => {
    try {
    const health = await reader.health();
    if (object(health).boundedHistoryVersion === 1) {
      const reply = object(JSON.parse(await pageReads.read({ id: randomUUID(), method, params })));
      if (reply.error) throw Object.assign(new Error(text(object(reply.error).message)), object(reply.error));
      return method === "thread/read" ? { ...object(reply.result), thread: { ...object(object(reply.result).thread), historyMode: "paginated" } } : reply.result;
    }
    return transcriptHistory.request(method, params);
    } catch (error) {
      if (typeof object(error).code === "number") throw error;
      throw Object.assign(new Error("History read unavailable"), { code: -32073, data: { code: "HISTORY_READ_UNAVAILABLE", retryable: true } });
    }
  };
  const fallback = new CodexNativeFallback(reader, {
    request: (method, params) => readTranscript(method, params),
    initialPage: params => readTranscript("thread/read", params),
  });
  const statefulFallback: DuplexTransport = {
    get status(): TransportStatus {
      return fallback.status;
    },
    subscribeStatus: (listener) => fallback.subscribeStatus(listener),
    subscribeMessage: (listener) => fallback.subscribeMessage(listener),
    async connect() {
      await ensureStoresOpen();
      await fallback.connect();
      cachedCodexHome = text(object(await reader.initializeResult()).codexHome) || join(directory, "runtime");
    },
    send: (raw) => fallback.send(raw),
    sendWithContext: (raw, context) => fallback.sendWithContext(raw, context),
    close: () => fallback.close(),
  };

  let continuation: CodexContinuationService | undefined;
  let titles: ReturnType<typeof codexTitlesService> | undefined;
  const prepareTurnExecution = async (
    nativeThreadId: string,
    inputId: string,
    context: TransportSubmissionContext,
    publicThreadId: string,
    heldQueue = false,
  ) => {
    if (!executionLeases) throw new Error("git_execution_unavailable");
    assertSubmissionIdentity(context);
    const submission = snapshotExecutionSubmission(context);
    if (heldQueue) executionLeases.captureHeldQueue(nativeThreadId, inputId, submission);
    else executionLeases.capture(nativeThreadId, inputId, submission);
    const incarnation = await gitNativeIncarnation();
    if (!incarnation) {
      executionLeases.outcome(nativeThreadId, inputId, true);
      throw new Error("git_execution_unavailable");
    }
    const executionId = executionLeases.begin(nativeThreadId, inputId, incarnation);
    try {
      // Git broker setup is optional for the Turn. The ENV stage and the
      // dispatch guard independently recheck the Human's execution authority.
      const environment = context.automatedExecution ? {} : await (async () => {
        try {
          const snapshot = await executionGit!.reserve({ hostId: "local-codex", threadId: nativeThreadId, inputId });
          await snapshot.ready();
          return snapshot.overlay();
        } catch {
          return {};
        }
      })();
      const current = () => assertEnvironmentCurrent(context);
      current();
      let delivery;
      if (environmentLaunch) {
        await syncEnvironmentProject(publicThreadId, nativeThreadId);
        current();
        delivery = await stageEnvironment({ kind: "turn", hostId: "local-codex", threadId: nativeThreadId, inputId }, current);
      }
      return {
        delivery,
        assertCurrent: current,
        executionId,
        environment,
        settle: (outcome: "accepted" | "rejected" | "unknown", nativeTurnId?: string) => {
          try {
            if (outcome === "accepted" && nativeTurnId) {
              if (heldQueue) executionLeases!.acknowledgeStart(nativeThreadId, nativeTurnId, inputId, executionId, incarnation);
              else executionLeases!.started(nativeThreadId, nativeTurnId, inputId);
            } else executionLeases!.outcome(nativeThreadId, inputId, outcome === "rejected");
          } catch { /* lease reconciliation runs on next startup */ }
        },
      };
    } catch {
      executionLeases.outcome(nativeThreadId, inputId, true);
      throw new Error("git_execution_unavailable");
    }
  };
  const restoreQueuedContext = async (nativeThreadId: string, inputId: string, publicThreadId: string) => {
    await ensureStoresOpen();
    const submission = executionLeases?.heldQueueSubmission(nativeThreadId, inputId)
      ?? executionLeases?.heldQueueSubmission(publicThreadId, inputId);
    const restore = options.collaboration?.restoreWorkspaceSubmission;
    if (!submission || submission.ownership !== "human" || !restore)
      throw Object.assign(Error("environment_launch_unavailable"), { permanent: true });
    const context = await restore(publicThreadId, inputId, submission);
    return submission.permissionSelection === undefined ? context : { ...context, permissionSelection: submission.permissionSelection };
  };

  const bridge = new CodexProviderBridge(statefulFallback, options.bridge, {
    exclusive: true,
    readNativeHistory: (method, params) => readTranscript(method, params),
    readUnbridgedForkSource: threadId => readTranscript("thread/read", { threadId, includeTurns: false }),
    admissionPaused: paused,
    releaseWorkPaused: options.releaseWorkPaused,
    allowsReleaseSmoke: options.allowsReleaseSmoke,
    resolvePermissions: (selection, cwd) => resolveCodexPermissions(reader, selection, cwd),
    allocatePrivateWorkspace: options.allocatePrivateWorkspace,
    authorizePrivateWorkspace: options.authorizePrivateWorkspace,
    projectlessWorkspace: async () => {
      const root =
        options.projectlessWorkspaceDirectory ||
        process.env.OPENCRAFT_CODEX_PROJECTLESS_DIR ||
        join(directory, "projectless-workspaces");
      await mkdir(root, { recursive: true, mode: 0o700 });
      return mkdtemp(join(root, "thread-"));
    },
    nativeTool: options.nativeTool,
    creationTools: options.creationTools,
    prepareInput: async (threadId, clientId, input, context, purpose) => {
      if (purpose === "queue-edit") {
        assertSubmissionIdentity(context);
        return attachments.prepareInput(threadId, undefined, input);
      }
      assertSubmissionIdentity(context);
      try {
        identity?.recordSubmission({ threadId, clientUserMessageId: clientId ?? "" }, context);
      } catch { /* Display metadata does not own message custody. */ }
      return attachments.prepareInput(threadId, clientId, input);
    },
    projectHistory: (method, params, result) => {
      const attached = attachments.projectHistory(method, params, result);
      return identity ? identity.projectResult(method, params, attached) : attached;
    },
    projectNotification: (frame) => {
      try {
        identity?.observeNotification(frame);
      } catch {
        /* metadata observer never alters delivery */
      }
      const attributed = identity ? identity.projectNotification(frame) : frame;
      return attachments.projectNotification(attributed);
    },
    observeTitle: (method, params, result) => {
      void result;
      if (method === "thread/name/set" || method === "thread/archive" || method === "thread/delete") {
        const publicId = identities?.toPublic(text(params.threadId)) ?? text(params.threadId);
        if (publicId) titles?.beforeRoute?.(method, { threadId: publicId });
      }
    },
    observeIdentityResult: (method, params, result, sender, creator) => {
      try {
        identity?.observeResult(method, params, result, sender, creator);
      } catch {
        /* metadata observer never alters response */
      }
    },
    beforeUserInput: (method, threadId) => {
      continuation?.beforeRoute?.(method, { threadId });
    },
    senderAttribution: () => identity !== undefined,
    ...(environmentLaunch ? {
      prepareEnvironmentCreation: async (params, context, source) => {
        let nativeSource: string | null = null;
        let project: string | null = text(params.projectId) || null;
        if (source) {
          if (!source.nativeId || params.path) throw Error("environment_launch_unavailable");
          nativeSource = source.nativeId;
          project = await syncEnvironmentProject(source.publicId, nativeSource);
        }
        // Thread -> Project metadata is a creation fact for every trusted
        // creator, including orchestration-owned Threads that have no personal
        // environment delivery of their own.
        const bind = async (publicThreadId: string, nativeThreadId: string) => {
          const metadata = options.environmentMetadata!;
          await metadata.bind("local-codex", publicThreadId, project);
          if (nativeThreadId !== publicThreadId) await metadata.bind("local-codex", nativeThreadId, project);
        };
        const actor = context.actorContext;
        if (context.automatedExecution || !actor || actor.credentialId !== null || !actor.actorId.startsWith("human://"))
          return { settle() {}, bind };
        const current = () => assertEnvironmentCurrent(context);
        current();
        const incarnation = await gitNativeIncarnation();
        if (!incarnation) throw Error("environment_launch_unavailable");
        current();
        const operationId = randomUUID();
        const settle = (outcome: "launched" | "abandoned") => environmentLaunch.settleCreation(operationId, outcome);
        await environmentLaunch.reserveCreation({
          operationId, actorId: actor.actorId, actorGeneration: actor.generation, incarnation,
          source: nativeSource, projectId: source ? null : text(params.projectId) || null,
        });
        try {
          current();
          const delivery = await stageEnvironment({ kind: "creation", hostId: "local-codex", operationId }, current);
          return { delivery, settle, bind };
        } catch (error) {
          await settle("abandoned").catch(() => {});
          throw error;
        }
      },
    } : {}),
    ...(executionGit
      ? {
          executionGit: {
            holdQueuedDispatch: environmentLaunch !== undefined,
            prepare: prepareTurnExecution,
            openStores: () => ensureStoresOpen(),
            admitQueued: async (nativeThreadId, inputId, context, permissions, publicThreadId) => {
              if (!executionLeases) throw new Error("git_execution_unavailable");
              const admitted = !context.actorContext && context.collaborationRequestId
                && inputId === `actor-input:${context.collaborationRequestId}` && publicThreadId
                ? await options.collaboration?.restoreWorkspaceSubmission?.(publicThreadId, inputId, undefined)
                : context;
              if (!admitted) throw new Error("git_execution_unavailable");
              admitted.resourceOwner?.assertCurrent();
              const submission = snapshotExecutionSubmission(admitted);
              if (submission.ownership !== "human" || !submission.human) throw new Error("execution_authority_unavailable");
              const recorded = {
                ...submission,
                permissionSelection: typeof permissions === "string" ? permissions : "",
              };
              executionLeases.captureHeldQueue(nativeThreadId, inputId, recorded);
              if (publicThreadId && publicThreadId !== nativeThreadId)
                executionLeases.captureHeldQueue(publicThreadId, inputId, recorded);
            },
            initiator: (nativeThreadId, inputId) => {
              const human = executionLeases?.heldQueueSubmission(nativeThreadId, inputId)?.human;
              return human ? { actorId: human.actorId } : null;
            },
            prepareQueued: async (nativeThreadId, inputId, publicThreadId) => {
              const prepared = await prepareTurnExecution(
                nativeThreadId, inputId, await restoreQueuedContext(nativeThreadId, inputId, publicThreadId), publicThreadId, true,
              );
              try {
                const sessionMcp = options.admission.sessionMcp
                  ? await options.admission.sessionMcp({
                      serverId: options.bridge.serverId,
                      threadId: publicThreadId,
                      execution: { inputId, executionId: prepared.executionId },
                    })
                  : null;
                const selection = (executionLeases?.getSubmission(nativeThreadId, inputId)
                  ?? executionLeases?.getSubmission(publicThreadId, inputId))?.permissionSelection;
                const read = selection
                  ? object(await reader.request("thread/read", { threadId: nativeThreadId, includeTurns: false }))
                  : undefined;
                const scheduled = options.collaboration?.scheduledInputPermissions?.(publicThreadId, inputId);
                const permissions = scheduled ?? (selection
                  ? await resolveCodexPermissions(reader, selection, object(read?.thread).cwd)
                  : codexClearedPermissionStart());
                return {
                  ...prepared, sessionMcp, permissions,
                  settle(outcome: "accepted" | "rejected" | "unknown", nativeTurnId?: string) {
                    prepared.settle(outcome, nativeTurnId);
                    if (outcome === "rejected") options.admission.rejectedBeforeStart?.(publicThreadId, inputId);
                    if (outcome !== "accepted" || !nativeTurnId) return;
                    // A short queued Turn can complete before the start receipt
                    // establishes the real input on the native lease.
                    const lease = executionLeases?.resolve({ threadId: nativeThreadId, executionId: prepared.executionId });
                    if (lease?.status === "expired" && lease.lease.turnId && lease.lease.inputId === inputId)
                      options.admission.completed?.(publicThreadId, inputId);
                  },
                };
              } catch (error) {
                prepared.settle("rejected");
                options.admission.rejectedBeforeStart?.(publicThreadId, inputId);
                throw error;
              }
            },
            notification: (method, params, publicThreadId) => {
              const threadId = text(params.threadId),
                turnId = text(params.turnId);
              if (!executionLeases || !threadId || !turnId) return;
              try {
                if (method === "turn/started" || method === "turn/completed") {
                  executionLeases.observedStart(threadId, turnId);
                  if (method === "turn/completed") {
                    executionLeases.finished(threadId, turnId);
                    const source = executionLeases.humanSubmissionForTurn(threadId, turnId);
                    if (source) options.admission.completed?.(publicThreadId, source.inputId);
                  }
                } else {
                  const inputId = originalExecutionInputIds({ items: [params.item] })[0];
                  if (
                    inputId &&
                    executionLeases
                      .unsettledTargets(threadId)
                      .some((target) => target.inputId === inputId && target.turnId === null)
                  )
                    executionLeases.observedInput(threadId, turnId, inputId);
                }
              } catch {
                /* lease reconciliation runs on next startup */
              }
            },
          },
        }
      : {}),
    usage: {
      notification: (method, params) => {
        try {
          tokenUsage?.notification(method, params);
        } catch {
          /* usage collection never blocks notifications */
        }
      },
      begin: async (nativeThreadId, publicThreadId, inputId, mode, context) => {
        if (!tokenUsage || !nativeThreadId || !inputId) return undefined;
        try {
          const attemptId = randomUUID();
          await tokenUsage.attempt(
            attemptId,
            nativeThreadId,
            inputId,
            mode,
            usageIdentity(nativeThreadId, publicThreadId, inputId, mode, context),
          );
          return attemptId;
        } catch {
          return undefined;
        }
      },
      settle: (attemptId, outcome, nativeThreadId, inputId, nativeTurnId) => {
        try {
          tokenUsage?.attemptOutcome(attemptId, outcome, outcome === "accepted" ? (nativeTurnId ?? null) : null);
          if (outcome === "accepted" && nativeTurnId)
            tokenUsage?.admission({ threadId: nativeThreadId, turnId: nativeTurnId }, inputId);
        } catch {
          /* usage collection never blocks turns */
        }
      },
    },
    ...(executionGit && options.admission.sessionMcp ? {
      prepareAdmittedSessionMcp: (threadId, inputId, executionId) => options.admission.sessionMcp!({
        serverId: options.bridge.serverId, threadId, execution: { inputId, executionId },
      }),
    } : {}),
    queueGuard: collaborationQueueGuard({
      collaboration: options.collaboration,
      collaborationInput: options.collaborationInput,
    }),
    topology: options.collaboration?.topology,
    prepareReleaseSmokeModel: options.prepareReleaseSmokeModel,
    recordAutomationSmoke: options.recordAutomationSmoke,
    releaseForAdoption: async () => true,
  });

  const identities = bridge.threadIdentities();
  const executionContext = environmentLaunch
    ? {
        forTurn: async (publicThreadId: string, publicTurnId: string) => {
          const nativeThread = identities.toNative(publicThreadId);
          if (!nativeThread || !executionLeases)
            throw Object.assign(Error("environment_launch_unavailable"), { permanent: false });
          const nativeTurn = identities.toNativeTurn(publicThreadId, publicTurnId) ?? publicTurnId;
          const found = executionLeases.humanSubmissionForTurn(nativeThread, nativeTurn);
          if (!found) return null;
          const restore = options.collaboration?.restoreWorkspaceSubmission;
          if (!restore) throw Object.assign(Error("environment_launch_unavailable"), { permanent: true });
          return withCapturedPermission(await restore(publicThreadId, found.inputId, found.submission), found.submission);
        },
        forRun: async (publicThreadId: string, createdBy: string | null) => {
          const actor = scheduleCreatorAuthority(createdBy);
          const restored = options.collaboration?.restoreScheduledSubmission?.(publicThreadId, actor);
          if (!restored) throw Object.assign(Error("schedule_authority_unavailable"), { permanent: true });
          return restored;
        },
      }
    : undefined;
  options.observeThreadIdentities?.(identities);
  // With native lease custody, declare tools after recording the exact pending
  // attempt. The CLI admission signature still carries the public identity.
  const admittedRouting = new BridgeExecutionAdmissionTransport(
    bridge, executionGit ? { ...options.admission, sessionMcp: undefined } : options.admission, true, options,
  );

  const servicesRef: CodexHostServices = new CodexHostServices(
    admittedRouting,
    (clients) => {
      titles = codexTitlesService(reader, clients, identities);
      continuation = codexContinuationService({
        directory,
        clients,
        admissionOpen: () => !paused() && !options.releaseWorkPaused?.(),
        maintenanceReserves: options.maintenanceReserves,
        accounts: async () => object(await control.accountRequest("opencraft/codex/accounts/list", {})).accounts,
        native: reader,
        identities,
        ...(executionContext ? { executionContext } : {}),
      });

      const services: CodexHostService[] = [
        codexTasksService(join(directory, "tasks.sqlite"), clients, reportStorage),
        codexAccountsService(control, options.runAccountEnable),
        codexModelsService(reader, options.modelViewer, options.filterGatewayModelCatalog),
        codexPinsService(reader, clients, identities),
        titles,
        attachments,
        continuation,
        options.legacyConversationSchedules === false ? unsupportedCodexSchedules : codexSchedulesService({
          directory, clients, native: reader, admissionOpen: () => !paused() && !options.releaseWorkPaused?.(),
          ...(executionContext ? { executionContext } : {}),
        }),
        codexMaintenanceService({
          paused,
          bridge: () => bridge.maintenance(),
          continuation: () => continuation!.counts(),
          pendingTitles: () => titles!.pendingCount(),
        }),
        codexLegacyHandoffService(directory, clients),
        codexThreadMetadataService(() => identity),
        codexTokenUsageService({
          configured: Boolean(options.tokenUsage),
          unavailable: () => tokenUsageStorageUnavailable,
          usage: () => tokenUsage,
          queries: () => tokenUsageQueries,
          derivedQueries: options.tokenUsage?.derivedQueries,
          person: options.tokenUsage?.person,
        }),
        codexHostQueueReceiptService({
          queue: () => hostQueue,
          identities,
          clients,
          readTurn: async (threadId, turnId) => {
            let cursor: string | undefined;
            const seen = new Set<string>();
            const deadline = performance.now() + 15_000;
            for (let page = 0; page < 5; page++) {
              if (performance.now() >= deadline) throw new Error("Codex completion turn lookup timed out");
              const result = object(
                await isolatedRead("thread/turns/list", {
                  threadId,
                  limit: 100,
                  sortDirection: "desc",
                  itemsView: "notLoaded",
                  ...(cursor ? { cursor } : {}),
                }),
              );
              const turn = (Array.isArray(result.data) ? result.data : []).map(object).find((entry) => entry.id === turnId);
              if (turn) return turn;
              if (result.nextCursor == null) return undefined;
              if (typeof result.nextCursor !== "string" || seen.has(result.nextCursor))
                throw new Error("Codex turn history did not advance");
              seen.add(result.nextCursor);
              cursor = result.nextCursor;
            }
            return undefined;
          },
          readItems: async (threadId, turnId, cursor) => {
            let limit = 100;
            while (true) {
              try {
                return await readTranscript("thread/items/list", {
                  threadId, turnId, cursor, limit, sortDirection: "asc",
                });
              } catch (error) {
                if (isHistoryResponseTooLarge(error) && limit > 1) {
                  limit = limit > 20 ? 20 : limit > 5 ? 5 : 1;
                  continue;
                }
                throw error;
              }
            }
          },
        }),
        codexBridgeOrchestrationService({
          clients,
          hostQueue: () => hostQueue,
          isBridgeOwned: (threadId) => threadId.startsWith("bridge:codex:") || identities.owns(threadId),
          continuation: () => continuation,
          incarnation: () => hostIncarnation,
          readHistory: (method, params) =>
            typeof params.threadId === "string" &&
            (params.threadId.startsWith("bridge:codex:") || identities.owns(params.threadId))
              ? clients.request(method, params)
              : isolatedRead(method, params),
        }),
        ...(options.collaboration ? [codexCollaborationService(options.collaboration)] : []),
        ...(options.desktop ? [codexDesktopService(options.desktop, reader, identities)] : []),
        {
          handles: () => false,
          request: () => null,
          close: async () => {
            closed = true;
            reader.close();
            historyReads.close();
            pageReads.close();
            await transcriptHistory.close();
            await executionGit?.close().catch(() => {});
            await identity?.close().catch(() => {});
            identity = undefined;
            if (!options.tokenUsage?.derivedQueries) tokenUsageQueries?.close();
            tokenUsageQueries = null;
            const usage = tokenUsage;
            tokenUsage = null;
            if (usage instanceof TokenUsageCollector) await usage.close().catch(() => {});
            else usage?.close();
            tokenUsageState?.close();
            tokenUsageState = undefined;
            hostQueue = undefined;
            hostState?.close();
            hostState = undefined;
            await Promise.resolve(releaseOverlaysLock?.()).catch(() => {});
            releaseOverlaysLock = undefined;
          },
        },
      ];
      return services;
    },
    (listener) => bridge.observeEvents(listener),
  );
  return Object.assign(servicesRef, {
    async waitForReleaseAdmissions() {
      await admittedRouting.waitForReleaseAdmissions();
      await bridge.waitForReleaseQueues();
    },
    releaseHeldEnvironmentQueues: () => bridge.releaseHeldEnvironmentQueues(),
    async maintenanceObserve(threadId: string) {
      const { thread } = object(await servicesRef.request("thread/read", { threadId, includeTurns: false }));
      const metadata = object(thread);
      if (metadata.id !== threadId || metadata.ephemeral || metadata.archived) return null;
      const page = object(await servicesRef.request("thread/turns/list", {
        threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded",
      }));
      const latest = object(Array.isArray(page.data) ? page.data[0] : null);
      if (typeof latest.id !== "string") return null;
      const runtime = object(metadata.status).type;
      const state = runtime === "active" && latest.status === "inProgress" ? "active"
        : (runtime === "idle" || runtime === "notLoaded") && ["inProgress", "interrupted"].includes(String(latest.status))
          ? "interrupted" : "finished";
      return { id: latest.id, state } as const;
    },
    async maintenanceStart(threadId: string, turnId: string, inputId: string, context: TransportSubmissionContext) {
      const started = object(object(await servicesRef.request("turn/start", {
        threadId, input: [{ type: "text", text: "Continue the work interrupted by maintenance. Check existing results before repeating an interrupted command." }],
        clientUserMessageId: inputId, ...codexClearedPermissionStart(),
      }, 45_000, { ...context, maintenanceTurnId: turnId })).turn);
      return text(started.id) || null;
    },
    async maintenanceReceipt(threadId: string, interruptedTurnId: string, inputId: string) {
      const receipt = await bridge.maintenanceTurnReceipt(threadId, inputId);
      if (receipt.state !== "unconfirmed") return receipt;
      // A provider may have accepted the start without delivering its acknowledgement.
      // Read summaries back to the exact predecessor; never search by prompt text.
      let cursor: string | null = null;
      for (let n = 0; n < 100; n++) {
        const page: Value = object(await servicesRef.request("thread/turns/list", {
          threadId, limit: 20, cursor, sortDirection: "desc", itemsView: "summary",
        }));
        if (!Array.isArray(page.data)) break;
        for (const raw of page.data) {
          const turn = object(raw);
          if (turn.id === interruptedTurnId) {
            const read = object(object(await servicesRef.request("thread/read", { threadId, includeTurns: false })).thread);
            return { state: ["idle", "notLoaded"].includes(String(object(read.status).type)) ? "failed" : "pending" } as const;
          }
          if (!Array.isArray(turn.items) || turn.itemsView === "notLoaded") return { state: "pending" } as const;
          if (typeof turn.id === "string" && originalExecutionInputIds({ items: turn.items }).includes(inputId))
            return { state: "accepted", turnId: turn.id } as const;
        }
        if (typeof page.nextCursor !== "string" || page.nextCursor === cursor) break;
        cursor = page.nextCursor;
      }
      return { state: "pending" } as const;
    },
  });
}

function codexThreadMetadataService(getIdentity: () => ThreadIdentity | undefined): CodexHostService {
  let inFlight = 0;
  return {
    handles: (method) => getIdentity()?.metadata?.supports(method) === true,
    capabilities: () => getIdentity()?.metadata?.capabilities ?? {},
    methods: () => getIdentity()?.metadata?.methods ?? [],
    request: async (method, params) => {
      const metadata = getIdentity()?.metadata;
      if (!metadata) throw Object.assign(new Error("Thread metadata is unavailable"), { code: -32000 });
      if (inFlight >= 16) throw Object.assign(new Error("Metadata request limit exceeded"), { code: -32000 });
      inFlight++;
      try {
        return await metadata.request(method, object(params));
      } catch {
        throw Object.assign(new Error("Thread metadata is unavailable"), { code: -32000 });
      } finally {
        inFlight--;
      }
    },
    observe: (method, params, result) => {
      try {
        if (method === "thread/list") getIdentity()?.observeResult(method, params, result);
      } catch {
        /* catalog observation never fails list */
      }
    },
    close: () => {},
  };
}

function codexCollaborationService(
  collaboration: NonNullable<ServerCodexBridgeHostOptions["collaboration"]>,
): CodexHostService {
  return {
    handles: (method) => method === COLLABORATION_METHOD,
    capabilities: () => ({
      "opencraft/collaboration": collaboration.capabilities ?? COLLABORATION_CAPABILITIES,
    }),
    request: async (_method, params, context, _client, requestId) => {
      try {
        assertSubmissionIdentity(context);
        if (!context.actorContext)
          throw Object.assign(new Error("actor_authentication_required"), {
            status: 401,
            code: "actor_authentication_required",
          });
        context.resourceOwner?.assertCurrent();
        const body = object(params);
        const result = await collaboration.command(context.actorContext, body,
          body.action === "cancel" ? { ...context, queueDiscardOrigin: queueDiscardOrigin(context, requestId) } : context);
        context.resourceOwner?.assertCurrent();
        return result;
      } catch (error) {
        const fault = error as { status?: number; code?: unknown };
        const code = fault?.code === -32601 ? "unsupported_capability" : fault?.code;
        const status = fault?.code === -32601 ? 409 : fault?.status;
        const known =
          typeof code === "string" &&
          /^[a-z_]{1,80}$/u.test(code) &&
          [400, 401, 403, 404, 409, 503].includes(status ?? 0);
        throw Object.assign(
          new Error("Conversation operation could not be confirmed. Review its receipt before retrying."),
          {
            code: -32070,
            ...(known ? { data: { code, status } } : {}),
          },
        );
      }
    },
    close: () => {},
  };
}

function codexTokenUsageService(options: {
  readonly configured: boolean;
  readonly unavailable: () => boolean;
  readonly usage: () => CodexTokenUsageRuntime | TokenUsageCollector | null;
  readonly queries: () => TokenUsageQueryService | null;
  readonly derivedQueries?: TokenUsageQueryService;
  readonly person?: (actorId: string) => { kind: string; displayName: string } | null;
}): CodexHostService {
  return {
    handles: (method) => method === "opencraft/token-usage/configure" || method === "opencraft/token-usage/query",
    request: async (method, rawParams, context) => {
      if (method === "opencraft/token-usage/configure") {
        const usage = options.usage();
        if (!usage) {
          throw Object.assign(new Error(options.unavailable() ? "unavailable" : "Token statistics are unsupported"), {
            code: options.unavailable() ? -32000 : -32601,
          });
        }
        const authority = context.tokenUsageAuthority?.();
        if (!authority || !authority.administrator) {
          throw Object.assign(new Error(authority ? "forbidden" : "unauthorized"), {
            code: authority ? 403 : 401,
          });
        }
        const params = object(rawParams);
        if (typeof params.enabled !== "boolean" || Object.keys(params).some((key) => key !== "enabled")) {
          throw Object.assign(new Error("invalid-query"), { code: -32602 });
        }
        try {
          if (usage instanceof TokenUsageCollector) await usage.setEnabled(params.enabled);
          else usage.ledger.setEnabled(params.enabled);
          options.derivedQueries?.invalidate("*");
          const { enabled, enabledAt, revision } =
            usage instanceof TokenUsageCollector ? usage.coverage() : usage.ledger.coverage();
          return { enabled, enabledAt, revision };
        } catch {
          throw Object.assign(new Error("unavailable"), { code: -32000 });
        }
      }

      const queries = options.queries();
      if (!queries) {
        throw Object.assign(
          new Error(options.unavailable() || options.configured ? "unavailable" : "Token statistics are unsupported"),
          { code: options.unavailable() || options.configured ? -32000 : -32601 },
        );
      }
      try {
        const authorize = context.tokenUsageAuthority ?? (() => null);
        const before = authorize();
        const result = labelUsagePeople(await queries.read(rawParams, authorize), options.person);
        const liveGaps = options.usage()?.liveGapCount() ?? 0;
        if (liveGaps) {
          result.coverage = {
            ...result.coverage,
            partial: true,
            openGaps: Math.max(result.coverage.openGaps, liveGaps),
          };
        }
        const after = authorize();
        if (!after) throw new TokenUsageQueryError("unauthorized");
        if (!before || after.actorId !== before.actorId || after.administrator !== before.administrator)
          throw new TokenUsageQueryError("forbidden");
        return result;
      } catch (error) {
        const kind = error instanceof TokenUsageQueryError ? error.code : "unavailable";
        throw Object.assign(new Error(kind), {
          code:
            kind === "unauthorized"
              ? 401
              : kind === "forbidden"
                ? 403
                : kind === "stale-snapshot"
                  ? 409
                  : kind === "invalid-query"
                    ? -32602
                    : -32000,
        });
      }
    },
    close: () => {},
  };
}

function codexDesktopService(
  service: LocalDesktopService,
  native: { request(method: string, params: Value): Promise<unknown> },
  identities: ReturnType<CodexProviderBridge["threadIdentities"]> | undefined,
): CodexHostService {
  const activeClients = new Set<string>();
  return {
    handles: (method) => method === OPENCRAFT_DESKTOP_ATTACH || method === OPENCRAFT_DESKTOP_RELEASE,
    capabilities: () => ({ [OPENCRAFT_DESKTOP_EXTENSION]: service.capability() }),
    disconnect: (clientId) => {
      activeClients.delete(clientId);
    },
    request: async (method, rawParams, _context, clientId) => {
      if (!clientId || !rawParams || typeof rawParams !== "object" || Array.isArray(rawParams))
        throw Object.assign(new Error("Desktop is unavailable"), { code: -32600 });
      activeClients.add(clientId);
      const key = `codex-bridge:${clientId}`;
      const params = object(rawParams);
      try {
        if (method === OPENCRAFT_DESKTOP_ATTACH) {
          if (Object.keys(params).length !== 1 || typeof params.threadId !== "string") throw new Error("invalid");
          const owner: LocalDesktopOwner = {
            key,
            isCurrent: () => activeClients.has(clientId),
            readThread: async (threadId) => {
              const nativeId = identities?.toNative(threadId) ?? threadId;
              const response = object(await native.request("thread/read", { threadId: nativeId, includeTurns: false }));
              const thread = object(response.thread);
              if (thread.id !== nativeId || typeof thread.path !== "string" || typeof thread.createdAt !== "number")
                throw new Error("invalid");
              return { id: threadId, path: thread.path, createdAt: thread.createdAt };
            },
          };
          const credential = await service.prepare(owner, params.threadId);
          if (!activeClients.has(clientId)) {
            service.release(key, credential.attachmentId);
            return null;
          }
          return credential;
        }
        if (Object.keys(params).length !== 1 || typeof params.attachmentId !== "string") throw new Error("invalid");
        service.release(key, params.attachmentId);
        return {};
      } catch {
        throw Object.assign(new Error("Desktop is unavailable"), { code: -32600 });
      }
    },
    close: () => {
      activeClients.clear();
    },
  };
}

/**
 * Trusted Thread orchestration lane (`opencraft thread spawn`, Assistant root
 * creation, status/inspect/interrupt) routed directly onto the provider bridge
 * with deterministic `bridge:codex:orch-*` identities — no Core callback lane or
 * legacy `CodexEngineAdapter` needed.
 */
const isHistoryResponseTooLarge = (error: unknown): boolean => {
  const failure = object(error);
  return failure.code === -32072 || object(failure.data).code === "HISTORY_RESPONSE_TOO_LARGE";
};

/** Legacy Host-queue receipts are Host state, not native Codex capability. A row
 * left behind by the pre-bridge Host answers without adopting or materializing
 * the old Thread; unowned legacy Threads without a row return `{ receipt: null }`
 * and only bridge-owned Threads forward to Thread routing. */
function codexHostQueueReceiptService(options: {
  readonly queue: () => OpenCraftHostQueue | undefined;
  readonly identities: ReturnType<CodexProviderBridge["threadIdentities"]>;
  readonly clients: CodexHostServiceClients;
  readonly readTurn: (threadId: string, turnId: string) => Promise<Value | undefined>;
  readonly readItems: (threadId: string, turnId: string, cursor: string | null) => Promise<unknown>;
}): CodexHostService {
  return {
    handles: (method) => method === "thread/queue/collaborationReceipt",
    request: async (method, rawParams, context) => {
      const params = object(rawParams);
      const threadId = text(params.threadId);
      if (!threadId) throw Object.assign(new Error("Queue request requires threadId"), { code: -32602 });
      const requestId = context.collaborationRequestId;
      if (!requestId) throw Object.assign(new Error("Trusted Actor admission required"), { code: -32600 });
      context.resourceOwner?.assertCurrent();
      const publicId = options.identities.toPublic(threadId);
      if (publicId !== undefined && publicId !== threadId) {
        return options.clients.request(method, params, 30_000, context);
      }
      const queue = options.queue();
      const row = queue ? queue.findByClientId(threadId, `actor-input:${requestId}`) : null;
      if (row) {
        const completion =
          params.includeCompletion === true
            ? await readInputCompletion(threadId, row, queue!.deliveries, options.readTurn, options.readItems)
            : undefined;
        return {
          receipt: {
            id: row.id,
            state: row.state,
            targetTurnId: row.targetTurnId,
            ...(completion ? { completion } : {}),
          },
        };
      }
      if (threadId.startsWith("bridge:codex:") || options.identities.owns(threadId)) {
        return options.clients.request(method, params, 30_000, context);
      }
      if (!queue) throw Object.assign(new Error("Host queue storage is unavailable"), { code: -32000 });
      return { receipt: null };
    },
    close: () => {},
  };
}

type PendingInputState = "pending" | "unknown" | "paused" | "abandoned" | false;

function codexBridgeOrchestrationService(options: {
  readonly clients: CodexHostServiceClients;
  readonly hostQueue?: () => OpenCraftHostQueue | undefined;
  readonly isBridgeOwned?: (threadId: string) => boolean;
  readonly readHistory?: (method: string, params: Value) => Promise<unknown>;
  readonly continuation: () => CodexContinuationService | undefined;
  readonly incarnation: () => string;
}): CodexHostService {
  const operations = new Map<string, { fingerprint: string; threadId: string }>();
  const pendingState = new Map<string, PendingInputState>();

  const legacyQueueState = (threadId: string): PendingInputState => {
    const queue = options.hostQueue?.();
    if (!queue) return false;
    const rows = queue.list(threadId);
    if (rows.some((row) => row.state === "unknown")) return "unknown";
    const head = rows.find((row) => ["queued", "dispatching", "steering"].includes(row.state));
    if (head) {
      return head.state === "queued" && ["session-tools-unavailable", "model-restricted"].includes(head.pausedReason ?? "")
        ? "paused"
        : "pending";
    }
    const outcomes = queue.inputOutcomes(threadId);
    return outcomes.discarded > 0 && outcomes.delivered === 0 ? "abandoned" : false;
  };

  const refreshQueueState = async (threadId: string) => {
    if (!threadId) return;
    const legacy = legacyQueueState(threadId);
    if (!options.isBridgeOwned?.(threadId)) {
      pendingState.set(threadId, legacy);
      return;
    }
    try {
      const queue = object(await options.clients.request("thread/queue/list", { threadId }));
      const rows = [
        ...(Array.isArray(queue.data) ? queue.data : []),
        ...(Array.isArray(queue.steering) ? queue.steering : []),
      ].map(object);
      let bridgeState: PendingInputState = false;
      if (rows.some((row) => row.state === "unknown")) {
        bridgeState = "unknown";
      } else {
        const head = rows.find((row) => ["queued", "dispatching", "steering"].includes(text(row.state)));
        if (head) {
          bridgeState =
            head.state === "queued" && ["session-tools-unavailable", "model-restricted"].includes(text(head.pausedReason))
              ? "paused"
              : "pending";
        }
      }
      pendingState.set(threadId, bridgeState === "unknown" || legacy === "unknown" ? "unknown" : bridgeState || legacy);
    } catch {
      pendingState.set(threadId, legacy);
    }
  };

  const control = new CodexOrchestrationControl({
    supported: () => true,
    incarnation: options.incarnation,
    request: async (method, params, admit, creationContext) => {
      if (admit && !admit()) throw new OrchestrationControlError(403, "Orchestration delegation was revoked");
      if (method === "opencraft/orchestration/private-capability") return { version: 1 };
      if (method === "opencraft/orchestration/publish") return { published: true };
      if (method === "opencraft/orchestration/ack") {
        const op = text(params.creationOperationId) || text(params.operationId);
        if (op) operations.delete(op);
        return { acknowledged: true };
      }
      if (method === "thread/start") {
        const operationId = text(params.__opencraftOrchestrationOperation);
        const fingerprint = text(params.__opencraftOrchestrationFingerprint);
        const expectedIncarnation = text(params.__opencraftOrchestrationIncarnation);
        const prior = operations.get(operationId);
        if (prior) {
          if (fingerprint && prior.fingerprint && prior.fingerprint !== fingerprint) {
            throw Object.assign(new Error("Orchestration operation reused with different settings"), {
              code: 409,
              data: { orchestrationRejected: true },
            });
          }
          return { thread: { id: prior.threadId } };
        }
        if (expectedIncarnation && expectedIncarnation !== options.incarnation()) {
          throw Object.assign(new Error("Orchestration Host changed before creation"), {
            code: 503,
            data: { orchestrationRejected: true },
          });
        }
        const {
          __opencraftDeferPublication: _defer,
          __opencraftOrchestrationOperation: _op,
          __opencraftOrchestrationSourceThreadId: _source,
          __opencraftOrchestrationFingerprint: _fp,
          __opencraftOrchestrationIncarnation: _inc,
          ...cleanStart
        } = params;
        const childId = `bridge:codex:orch-${createHash("sha256").update(operationId).digest("hex").slice(0, 32)}`;
        const created = object(
          await options.clients.request("thread/start", {
            ...cleanStart,
            agentBridge: { threadId: childId, clientRequestId: `orchestration:${operationId}` },
          }, undefined, creationContext),
        );
        const resolvedId = text(object(created.thread).id) || childId;
        operations.set(operationId, { fingerprint, threadId: resolvedId });
        return { thread: { ...object(created.thread), id: resolvedId } };
      }
      if (method === "thread/name/set") {
        return options.clients.request("thread/name/set", {
          threadId: params.threadId,
          name: params.name,
        });
      }
      return options.clients.request(method, params);
    },
    read: async (threadId, limit, readOptions) => {
      const readHistory =
        options.readHistory ?? ((method: string, params: Value) => options.clients.request(method, params));
      const [metadata, page] = await Promise.all([
        readHistory("thread/read", { threadId, includeTurns: false }),
        readHistory("thread/turns/list", {
          threadId,
          limit,
          sortDirection: "desc",
          itemsView: "notLoaded",
        }),
      ]);
      const thread = object(object(metadata).thread);
      const rawTurns = object(page).data;
      const descTurns = (Array.isArray(rawTurns) ? rawTurns : []).map(object);
      if (readOptions?.includeItems === false) {
        return { thread: { ...thread, turns: descTurns.reverse() } as unknown as AppServerThread };
      }
      let remainingBytes = 24_000;
      const hydratedDesc: Value[] = [];
      for (const turn of descTurns) {
        const turnId = text(turn.id);
        if (!turnId || remainingBytes <= 0) {
          hydratedDesc.push({ ...turn, items: [] });
          continue;
        }
        const itemsDesc: Value[] = [];
        let cursor: string | null = null;
        const seen = new Set<string>();
        let pageLimit = 30;
        for (let pageIndex = 0; pageIndex < 5 && remainingBytes > 0; pageIndex++) {
          let itemPage: Value;
          while (true) {
            try {
              itemPage = object(
                await readHistory("thread/items/list", {
                  threadId,
                  turnId,
                  cursor,
                  limit: pageLimit,
                  sortDirection: "desc",
                }),
              );
              break;
            } catch (error) {
              if (isHistoryResponseTooLarge(error) && pageLimit > 1) {
                pageLimit = pageLimit > 5 ? 5 : 1;
                continue;
              }
              throw error;
            }
          }
          const entries = Array.isArray(itemPage.data) ? itemPage.data : [];
          for (const rawEntry of entries) {
            const envelope = object(rawEntry);
            const item = object(envelope.item ?? rawEntry);
            if (typeof envelope.turnId === "string" && envelope.turnId !== turnId) continue;
            if (item.type !== "userMessage" && item.type !== "agentMessage") continue;
            itemsDesc.push(item);
            const body =
              item.type === "agentMessage"
                ? text(item.text)
                : (Array.isArray(item.content) ? item.content : [])
                    .map(object)
                    .filter((part) => part.type === "text")
                    .map((part) => text(part.text))
                    .join("\n");
            if (body) remainingBytes -= Buffer.byteLength(body);
            if (remainingBytes <= 0) break;
          }
          if (remainingBytes <= 0 || itemPage.nextCursor == null) break;
          if (typeof itemPage.nextCursor !== "string" || seen.has(itemPage.nextCursor)) break;
          seen.add(itemPage.nextCursor);
          cursor = itemPage.nextCursor;
        }
        hydratedDesc.push({ ...turn, items: itemsDesc.reverse() });
      }
      return { thread: { ...thread, turns: hydratedDesc.reverse() } as unknown as AppServerThread };
    },
    recovery: (threadId) => options.continuation()?.snapshot(threadId) ?? null,
    pendingInput: (threadId) => pendingState.get(threadId) ?? false,
  });

  return {
    handles: (method) => method.startsWith("opencraft/orchestration/"),
    beforeInitialize: true,
    request: async (method, rawParams, context) => {
      const params = object(rawParams);
      if (
        method === "opencraft/orchestration/status" &&
        context.orchestrationOperationId &&
        context.orchestrationOperationId === params.operationId &&
        context.orchestrationCanAdmit?.()
      ) {
        await refreshQueueState(text(params.threadId));
      }
      try {
        return await control.handle(method, params, context);
      } catch (error) {
        throw Object.assign(new Error(error instanceof Error ? error.message : "Orchestration failed"), {
          code: error instanceof OrchestrationControlError ? error.code : -32000,
        });
      }
    },
    close: () => {
      operations.clear();
      pendingState.clear();
    },
  };
}
