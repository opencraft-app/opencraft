import { ThreadCatalogPublisher } from "@opencraft/app-host-server/thread-catalog";
import { HostInteractions, InteractionFault, InteractionResponseNotDispatched } from "@opencraft/app-host-server/interactions";
import { createHash, randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { OPENCRAFT_DESKTOP_ATTACH } from "@opencraft/appserver-protocol/desktop";
import { COLLABORATION_METHOD } from "@opencraft/appserver-protocol/collaboration";
import {
  BridgeInteractionSnapshotIncomplete, BridgeOutboxReadError, type BridgeGatewaySession, type BridgeGatewayEventHandler,
} from "@opencraft/agent-bridge-host/gateway-session";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import type {
  DuplexTransport,
  TransportStatus,
  TransportSubmissionContext,
} from "@opencraft/appserver-client/transport";
import {
  OPENCRAFT_STEER_EVIDENCE_NOTIFICATION,
  OPENCRAFT_STEER_EVIDENCE_EXTENSION,
  OPENCRAFT_THREAD_GOAL_EXTENSION,
  OPENCRAFT_THREAD_QUEUE_EXTENSION,
  SHARED_INTERACTIONS_CHANGED,
  SHARED_INTERACTIONS_EXTENSION,
  SHARED_INTERACTIONS_READ,
  SHARED_INTERACTIONS_RESPOND,
  isHumanInteraction,
  type InputCompletion,
} from "@opencraft/appserver-protocol";
import { CODEX_MAINTENANCE_READ, codexMaintenanceError, isCodexAdmission, releaseWorkBlocked, releaseWorkError, type ReleaseWorkAdmission } from "./codex-admission-policy.js";
import { queueDiscardOrigin } from "./queue-discard-origin.js";
import { CollaborationQueueRefusal } from "./codex-bridge-owners.js";
import { readQueuedInputCompletion } from "./input-completion.js";
import { projectThreadTopologyResult } from "./thread-orchestration-projection.js";
import type { CodexExecutionEnvironmentLaunch } from "@opencraft/codex-execution";

type BridgeQueueRow = {
  id: string;
  clientUserMessageId: string;
  state: string;
  targetTurnId: string | null;
  pausedReason?: string | null;
  delivery?: unknown;
};
type BridgeClient = { evidence: boolean; sharedInteractions: boolean; epoch: number };
type BridgeSubscription = { mode: "observing" | "live" | "archive" };
/** Internal reply metadata consumed by BridgeExecutionAdmissionTransport. */
function bridgeMutationId(threadId: string, method: string, inputId: string): string {
  return "bridge-mutation:" + createHash("sha256").update(JSON.stringify([threadId, method, inputId])).digest("hex");
}
export const BRIDGE_ACCEPTED_REPLAY = "__opencraftBridgeAcceptedReplay";
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (value: unknown): string => (typeof value === "string" ? value : "");

// Renderers that negotiated item details with an earlier Bridge may still
// ask for presentation pages. Codex's native page modes include full only
// for reads that require the whole Item.
const bridgeHistoryItemsView = (view: unknown): unknown => view === "presentation" ? "full" : view;

export async function observeCodexBridgeHistory(
  gateway: Pick<BridgeGatewaySession, "observe">,
  threadId: string,
  method: "thread/read" | "thread/turns/list" | "thread/items/list",
  params: Record<string, unknown>,
  onMetadata?: (archived: boolean) => void,
  localPresentation = false,
): Promise<unknown> {
  const archive = params.openArchivedHistory === true ? { openArchivedHistory: true } : {};
  if (method === "thread/read") {
    const includeTurns = params.includeTurns === true && !(localPresentation && params.initialTurnsPage);
    // Admit a live watch before its first body snapshot, even for callers
    // that request Thread metadata and the complete transcript together.
    if (onMetadata && includeTurns) {
      const metadata = await gateway.observe(threadId, { view: "thread", includeTurns: false, ...archive });
      onMetadata(object(object(metadata).thread).archived === true);
    }
    const result = await gateway.observe(threadId, { view: "thread", includeTurns, ...archive });
    onMetadata?.(object(object(result).thread).archived === true);
    if (!params.initialTurnsPage) return result;
    const { limit, sortDirection, itemsView } = object(params.initialTurnsPage);
    const initialTurnsPage = await gateway.observe(threadId, {
      limit, sortDirection, itemsView: localPresentation ? itemsView : bridgeHistoryItemsView(itemsView), ...archive,
    });
    return { ...object(result), ...(localPresentation ? { thread: { ...object(object(result).thread),
      historyMode: "paginated", historyTurnCount: object(initialTurnsPage).totalTurnCount } } : {}), initialTurnsPage };
  }
  const { turnId, cursor, limit, sortDirection, itemsView } = params;
  if (method === "thread/turns/list" && params.detailItemId !== undefined && !localPresentation)
    throw Object.assign(Error("Item details are unavailable for Bridge history"), { code: -32601, kind: "unsupported" });
  return gateway.observe(threadId, {
    ...archive,
    cursor: cursor ?? null,
    ...(localPresentation && params.detailItemId !== undefined ? { detailItemId: params.detailItemId } : {}),
    ...(localPresentation && params.detailItemRange !== undefined ? { detailItemRange: params.detailItemRange } : {}),
    ...(localPresentation && params.detailTurnId !== undefined ? { detailTurnId: params.detailTurnId } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(sortDirection !== undefined ? { sortDirection } : {}),
    ...(method === "thread/items/list"
      ? { view: "items", ...(turnId != null ? { turnId } : {}) }
      : itemsView !== undefined ? { itemsView: localPresentation ? itemsView : bridgeHistoryItemsView(itemsView) } : {}),
  });
}

/** Opt-in composition around the existing Core path. No gateway child/owner. */
/** Turn notifications usage collection follows (see the local Host's token usage runtime). */
const PASSIVE_THREAD_REQUESTS = new Set([
  "thread/turns/list", "thread/items/list", "thread/searchOccurrences", "thread/history/cancel", "thread/unsubscribe",
  "thread/queue/list", "thread/queue/find", "thread/queue/collaborationReceipt", "thread/goal/get", "opencraft/steer/status",
]);

const USAGE_NOTIFICATIONS = new Set([
  "turn/started",
  "turn/completed",
  "thread/tokenUsage/updated",
  "thread/status/changed",
]);

export class CodexProviderBridgeSession implements DuplexTransport {
  private readonly releaseSmokeTurns = new Map<string, {
    inputId: string;
    retire: () => Promise<void>;
    turnId?: string;
    completionBeforeReceipt?: string;
    retirement?: Promise<void>;
  }>();
  private gateway: BridgeGatewaySession;
  private listeners = new Set<(frame: string) => void>();
  private clients = new Map<string, BridgeClient>();
  private clientEpoch = 0;
  // Bridge admission and identities are already durable in Engine Host. Retain
  // its directory updates until the native index reports them.
  private readonly catalog = new ThreadCatalogPublisher((method, params) => {
    for (const client of this.clients.keys()) this.emit({ method, params }, client);
  }, true);
  private subscriptions = new Map<string, Map<string, BridgeSubscription>>();
  private pending = new Map<string, { method: string; client: string; params?: Record<string, unknown> }>();
  private interactions = new Map<string, { threadId: string; clients: Map<string, number> }>();
  private readonly humanInteractions = new HostInteractions();
  private poll?: ReturnType<typeof setInterval>;
  private stopStreamState?: () => void;
  private closed = false;
  private connecting?: Promise<void>;
  private creations = new Set<Promise<unknown>>();
  // Bridge admissions are invisible to the legacy Host's maintenance snapshot; merge them in.
  private admissionsInFlight = 0;
  private rejectedAdmissions = 0;
  /** `admissionPaused` is the same maintenance switch the legacy Host obeys. */
  constructor(
    private legacy: DuplexTransport,
    createGateway: (publish: BridgeGatewayEventHandler) => BridgeGatewaySession,
    private readonly policy: ReleaseWorkAdmission & {
      admissionPaused?: () => boolean;
      /** Stage attachments and record a new submission unless editing an existing queue item. */
      prepareInput?: (
        threadId: string,
        clientId: string | undefined,
        input: readonly unknown[],
        context: TransportSubmissionContext,
        purpose?: "queue-edit",
      ) => Promise<unknown[]>;
      /** Add recorded attachments to history results. */
      projectHistory?: (method: string, params: Record<string, unknown>, result: unknown) => unknown;
      /** Local projection; archive authority and public identities remain with the Bridge Host. */
      readNativeHistory?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
      /** Read the admitted native Thread header if this bridge has not adopted it. */
      readUnbridgedForkSource?: (threadId: string) => Promise<unknown>;
      /**
       * Trusted Host dispatcher for dynamic tools (as the local Host's nativeTool). Null leaves a
       * tool to the clients; domain authorization and effect receipts belong to the dispatcher.
       */
      nativeTool?: (
        context: { threadId: string; turnId: string; callId: string },
        tool: { namespace: string | null; name: string },
        args: unknown,
        signal: AbortSignal,
      ) => Promise<unknown> | null;
      /**
       * Token usage of bridge Threads, recorded under their native session and turns as the
       * local Host records its own: submissions before they are sent, their outcome once the
       * native turn is known, and the turn notifications usage collection follows.
       */
      usage?: {
        notification(method: string, params: Record<string, unknown>): void;
        begin(
          nativeThreadId: string,
          publicThreadId: string,
          inputId: string,
          mode: "start" | "steer",
          context: TransportSubmissionContext,
        ): Promise<string | undefined>;
        settle(
          attemptId: string,
          outcome: "accepted" | "rejected" | "unknown",
          nativeThreadId: string,
          inputId: string,
          nativeTurnId?: string,
        ): void;
      };
      /** Personal Git authority and launch state belong to the local execution owner. */
      executionGit?: {
        /** Queued turns stay Host-held until this Server stages the initiator's current environment. */
        readonly holdQueuedDispatch?: boolean;
        prepare(nativeThreadId: string, inputId: string, context: TransportSubmissionContext, publicThreadId: string): Promise<{
          executionId?: string;
          environment: Readonly<Record<string, string>>;
          delivery?: CodexExecutionEnvironmentLaunch;
          settle(outcome: "accepted" | "rejected" | "unknown", nativeTurnId?: string): void;
        }>;
        admitQueued?(nativeThreadId: string, inputId: string, context: TransportSubmissionContext, permissions?: unknown, publicThreadId?: string): void | Promise<void>;
        openStores?(): Promise<void>;
        initiator?(nativeThreadId: string, inputId: string): { actorId: string } | null;
        prepareQueued?(nativeThreadId: string, inputId: string, publicThreadId: string): Promise<{
          environment: Readonly<Record<string, string>>;
          delivery?: CodexExecutionEnvironmentLaunch;
          assertCurrent?: () => void;
          sessionMcp?: Record<string, unknown> | null;
          permissions?: Record<string, unknown>;
          settle(outcome: "accepted" | "rejected" | "unknown", nativeTurnId?: string): void;
        }>;
        notification(method: string, params: Record<string, unknown>, publicThreadId: string): void;
      };
      /** Declare session tools only after the owner has recorded the pending native lease. */
      prepareAdmittedSessionMcp?(threadId: string, inputId: string, executionId: string): Promise<Record<string, unknown> | null>;
      recordAutomationSmoke?: (threadId: string, inputId: string, shell: Record<string, unknown>) => void;
      /** Optional deployment-owned routing, after existing execution admission. */
      prepareReleaseSmokeModel?: (
        publicThreadId: string,
        nativeThreadId: string,
        inputId: string,
      ) => Promise<{ created: boolean; retire: () => Promise<void> } | undefined>;
      /** Human Thread creation reserves and seals ENV before native creation. */
      prepareEnvironmentCreation?: (
        params: Record<string, unknown>,
        context: TransportSubmissionContext,
        source?: { publicId: string; nativeId?: string },
      ) => Promise<{
        delivery?: CodexExecutionEnvironmentLaunch;
        settle(outcome: "launched" | "abandoned"): Promise<void> | void;
        /** Record the created public/native Thread project's trusted binding. */
        bind?(publicThreadId: string, nativeThreadId: string): Promise<void> | void;
      } | undefined>;
      /** Dynamic tools every new bridge Thread declares (replacing same-named client declarations). */
      creationTools?: () => readonly Record<string, unknown>[];
      /** Live notifications of a bridge Thread, enriched as projectHistory enriches reads. */
      projectNotification?: (frame: Record<string, unknown>) => Record<string, unknown>;
      /** Whether prepareInput records verified senders (and projectHistory restores them) now. */
      senderAttribution?: () => boolean;
      /**
       * Collaboration checks of a queue request (Actor input, receipts, authorization), with
       * a finder over this Thread's queue. A reply answers the request here; null forwards it.
       */
      queueGuard?: (
        threadId: string,
        method: string,
        params: Record<string, unknown>,
        context: TransportSubmissionContext,
        find: (
          by: { queuedSubmissionId: string } | { clientUserMessageId: string },
        ) => Promise<BridgeQueueRow | null>,
        completion?: (row: BridgeQueueRow) => Promise<InputCompletion>,
      ) => Promise<{ result: Record<string, unknown> } | null>;
      /** Translate an OpenCraft permission mode into the provider's own permission fields. */
      resolvePermissions?: (selection: string, cwd: unknown) => Promise<Record<string, unknown>>;
      /** A new private directory for a Thread created without a workspace ("temporary workspace"). */
      projectlessWorkspace?: () => Promise<string>;
      allocatePrivateWorkspace?: (key: string) => Promise<string>;
      authorizePrivateWorkspace?: (input: Record<string, unknown>, receipt?: string,
        readRetainedCwd?: () => Promise<string | undefined>) => Promise<void>;
      /** Create every new Thread through the bridge, also for clients that do not ask for it. Off by default. */
      newThreads?: boolean;
      /** A request-scoped owner may drive event pulls itself. */
      manualPull?: boolean;
      initialEventPull?: boolean;
      /** The caller provides a live retry loop when it drives event pulls. */
      retryInitialEventPull?: boolean;
      /**
       * The bridge owns every Thread (no legacy Host underneath): new Threads are
       * created here, and any other Thread moves here on its first Thread request.
       * One it cannot adopt is only read by the layer below. Implies newThreads.
       */
      exclusive?: boolean;
      /** Move an existing local Thread to the bridge on its next turn/start, keeping its ID. Off by default. */
      adoptExisting?: boolean;
      /** The local Host releases an idle Thread for adoption, or declines. */
      releaseForAdoption?: (threadId: string) => Promise<boolean>;
      /** Let the local title generator see a bridge Thread's creation and first turn, by native identity. */
      observeTitle?: (method: string, params: Record<string, unknown>, result: unknown) => void;
      /** Report successful operations to the Host's identity owner using public Thread IDs. */
      observeIdentityResult?: (
        method: string,
        params: Record<string, unknown>,
        result: unknown,
        sender: TransportSubmissionContext["sender"],
        creator?: TransportSubmissionContext["threadCreator"],
      ) => void;
      /** Thread orchestration topology (parentThreadId / visibility) keyed by public Thread ID. */
      topology?: (threadId: string) => { parentThreadId: string | null; visibility: "visible" | "hidden" } | null;
      beforeUserInput?: (method: string, threadId: string) => void;
    } = {},
  ) {
    this.gateway = createGateway((threadId, value, unarchivedThread) => {
      if (unarchivedThread !== undefined) {
        const result = this.gateway.history(threadId, { thread: unarchivedThread });
        this.catalog.observeResult("thread/unarchive", { threadId }, result);
      }
      if (value === null) return;
      const frame = object(value);
      this.observeSubscriptionLifecycle(threadId, frame.method);
      if (typeof frame.method === "string" && frame.id === undefined && unarchivedThread === undefined)
        this.catalog.observeNotification(frame.method, { ...object(frame.params), threadId });
      this.observeEvent(threadId, frame);
      if (this.policy.prepareReleaseSmokeModel) {
        const smoke = this.releaseSmokeTurns.get(threadId);
        const turnId = text(object(object(frame.params).turn).id);
        if (smoke && turnId) {
          if (frame.method === "turn/started") smoke.turnId ??= turnId;
          if (frame.method === "turn/completed") {
            if (!smoke.turnId) smoke.completionBeforeReceipt = turnId;
            else if (this.sameReleaseSmokeTurn(threadId, smoke.turnId, turnId))
              void this.retireReleaseSmokeModel(threadId, smoke.inputId);
          }
        }
      }
      if (frame.method === "interaction/resolved") {
        const id = object(frame.params).interactionId;
        if (typeof id !== "string") return;
        this.interactions.delete(id);
        this.humanInteractions.resolveNative(id, threadId);
        // Resolved elsewhere (the Turn ended): a Host tool still running stops and answers nothing.
        this.hostTools.get(id)?.abort();
        this.hostTools.delete(id);
        for (const client of this.liveSubscribers(threadId))
          this.emit({ method: "serverRequest/resolved", params: { threadId, requestId: id } }, client);
        return;
      }
      if (frame.method === "interaction/request") {
        this.offerInteraction(threadId, frame);
        return;
      }
      if (this.policy.usage && typeof frame.method === "string" && USAGE_NOTIFICATIONS.has(frame.method))
        this.observeUsage(threadId, frame.method, object(frame.params));
      if (this.policy.executionGit && typeof frame.method === "string"
        && ["turn/started", "turn/completed", "item/started", "item/completed"].includes(frame.method)) {
        const params = object(frame.params);
        const nativeThreadId = this.gateway.nativeThread(threadId);
        const nativeTurnId = this.nativeTurnOf(threadId, object(params.turn).id ?? params.turnId);
        if (nativeThreadId && nativeTurnId) this.policy.executionGit.notification(frame.method, {
          ...params, threadId: nativeThreadId, turnId: nativeTurnId,
        }, threadId);
        if (frame.method === "turn/completed") this.scheduleEnvironmentQueue(threadId);
      }
      if (frame.method === "thread/queue/changed") this.scheduleEnvironmentQueue(threadId);
      // Forwarded native notifications name native turns; clients know public ones.
      const params = object(frame.params);
      if (typeof params.turnId === "string")
        frame.params = { ...params, turnId: this.gateway.canonicalTurn(threadId, params.turnId) ?? params.turnId };
      // Live user messages carry their recorded sender, as history reads do.
      const outgoing = this.policy.projectNotification ? this.policy.projectNotification(frame) : frame;
      this.deliverThreadNotification(threadId, outgoing);
    });
    legacy.subscribeMessage((frame) => {
      void this.receiveLegacy(frame).catch(() => {});
    });
    this.humanInteractions.subscribe(threadId => {
      for (const client of this.liveSubscribers(threadId))
        if (this.clients.get(client)?.sharedInteractions)
          this.emit({ method: SHARED_INTERACTIONS_CHANGED, params: this.humanInteractions.snapshot(threadId, true) }, client);
    });
  }

  private async prepareReleaseSmokeModel(threadId: string, nativeId: string | undefined, inputId: string): Promise<boolean> {
    if (!this.policy.prepareReleaseSmokeModel || !nativeId) return false;
    const previous = this.releaseSmokeTurns.get(threadId);
    if (previous?.retirement) await previous.retirement;
    else if (previous?.inputId === inputId) return false;
    const prepared = await this.policy.prepareReleaseSmokeModel(threadId, nativeId, inputId);
    if (!prepared) return false;
    this.releaseSmokeTurns.set(threadId, { inputId, retire: prepared.retire });
    return prepared.created;
  }

  private retireReleaseSmokeModel(threadId: string, inputId: string): Promise<void> | undefined {
    const smoke = this.releaseSmokeTurns.get(threadId);
    if (smoke?.inputId !== inputId) return;
    return smoke.retirement ??= smoke.retire().catch(() => {
      // The proxy admission has a fixed expiry and cannot be replayed.
      console.warn(JSON.stringify({ event: "release-smoke-model-retirement-unconfirmed" }));
    }).finally(() => {
      if (this.releaseSmokeTurns.get(threadId) === smoke) this.releaseSmokeTurns.delete(threadId);
    });
  }

  private sameReleaseSmokeTurn(threadId: string, left: string, right: string): boolean {
    return left === right || (this.gateway.canonicalTurn(threadId, left) ?? left) ===
      (this.gateway.canonicalTurn(threadId, right) ?? right);
  }

  /** A resumed Gateway may see a receipt and completion without the original start event. */
  private bindReleaseSmokeTurn(threadId: string, inputId: string, turnId: string | undefined): void {
    const smoke = this.releaseSmokeTurns.get(threadId);
    if (!turnId || smoke?.inputId !== inputId) return;
    smoke.turnId = turnId;
    if (smoke.completionBeforeReceipt && this.sameReleaseSmokeTurn(threadId, turnId, smoke.completionBeforeReceipt))
      void this.retireReleaseSmokeModel(threadId, inputId);
  }
  /**
   * Settle whether `method` on `threadId` runs on the bridge: an existing local Thread this
   * bridge would adopt for it is adopted now. Execution admission asks before it admits.
   */
  async prepareRoute(method: string, threadId: string, watch?: unknown): Promise<boolean> {
    const passive = (method === "thread/read" && watch !== true) || PASSIVE_THREAD_REQUESTS.has(method);
    const adopting = this.policy.exclusive
      ? !passive
      : method === "turn/start" && this.policy.adoptExisting;
    if (adopting && threadId && !threadId.startsWith("bridge:codex:") && !this.gateway.owns(threadId))
      await this.adopt(threadId);
    return threadId.startsWith("bridge:codex:") || this.gateway.owns(threadId);
  }
  /** Submissions whose native turn is not known yet, by public Thread and canonical turn. */
  private readonly usageAwaitingTurn = new Map<
    string,
    { attemptId: string; inputId: string; nativeThreadId: string }
  >();
  /** One environment dispatch at a time per public Thread. */
  private readonly environmentQueues = new Map<string, Promise<void>>();
  private readonly releaseHeldQueues = new Set<string>();
  async waitForReleaseQueues(): Promise<void> {
    await Promise.all([...this.environmentQueues.values()]);
  }
  releaseHeldEnvironmentQueues() {
    const queues = [...this.releaseHeldQueues];
    this.releaseHeldQueues.clear();
    for (const threadId of queues) this.scheduleEnvironmentQueue(threadId);
  }
  /** The native turn behind a canonical turn ID; a command result may already name the native turn. */
  private nativeTurnOf(threadId: string, turnId: unknown): string | undefined {
    if (typeof turnId !== "string" || !turnId) return undefined;
    if (this.gateway.canonicalTurn(threadId, turnId) !== undefined) return turnId;
    try {
      return this.gateway.nativeTurn(threadId, turnId);
    } catch {
      return undefined;
    }
  }
  private scheduleEnvironmentQueue(threadId: string): void {
    if (!this.policy.executionGit?.holdQueuedDispatch || this.closed) return;
    void this.withEnvironmentQueue(threadId, () => this.dispatchHeldQueue(threadId, {}, true)).catch(() => undefined);
  }
  private withEnvironmentQueue<T>(threadId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.environmentQueues.get(threadId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(work);
    const settled = run.then(() => undefined, () => undefined);
    this.environmentQueues.set(threadId, settled);
    void settled.finally(() => {
      if (this.environmentQueues.get(threadId) === settled) this.environmentQueues.delete(threadId);
    });
    return run;
  }
  private async admitHeldQueue(threadId: string, params: Record<string, unknown>, context: TransportSubmissionContext): Promise<void> {
    const unavailable = () => Object.assign(Error("environment_launch_unavailable"), { code: -32006, kind: "explicit-reject" });
    const git = this.policy.executionGit;
    if (!git?.admitQueued || typeof params.clientUserMessageId !== "string") throw unavailable();
    try {
      await git.openStores?.();
      if (!this.gateway.nativeThread(threadId)) await this.gateway.loadRouteSnapshot();
      const nativeThreadId = this.gateway.nativeThread(threadId);
      if (!nativeThreadId) throw unavailable();
      context.resourceOwner?.assertCurrent();
      await git.admitQueued(nativeThreadId, params.clientUserMessageId, context, params.permissions, threadId);
    } catch { throw unavailable(); }
    params.ownerHoldReason = "server-dispatch";
  }
  /** Stage the queued input's current environment, then ask the Host to send that exact row. */
  private async dispatchHeldQueue(threadId: string, params: Record<string, unknown>, onlyHeld = false, caller?: TransportSubmissionContext): Promise<unknown> {
    const git = this.policy.executionGit;
    if (!git?.prepareQueued) throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
    await git.openStores?.();
    const nativeThreadId = this.gateway.nativeThread(threadId);
    if (!nativeThreadId) {
      if (onlyHeld) return {};
      throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
    }
    const listed = object(await this.gateway.queue(threadId, "thread/queue/list", {}));
    const rows = (Array.isArray(listed.data) ? listed.data : []).map(object);
    const requested = typeof params.queuedSubmissionId === "string" ? params.queuedSubmissionId : "";
    let target: Record<string, unknown> | undefined;
    if (requested) target = rows.find((row) => row.id === requested);
    else {
      for (const row of rows) {
        const reason = typeof row.pausedReason === "string" ? row.pausedReason : "";
        if (["delivery-failed", "delivery-rejected", "steer-only"].includes(reason)) continue;
        target = row;
        break;
      }
    }
    if (!target || (onlyHeld && target.pausedReason !== "server-dispatch")) return {};
    if (object(target.actions).start === false)
      throw Object.assign(Error("Queued message is unavailable"), { code: -32600, kind: "explicit-reject" });
    if (target.pausedReason === "steer-only")
      throw Object.assign(Error("This input is bound to an active turn"), { kind: "explicit-reject" });
    const inputId = text(target.clientUserMessageId);
    const id = text(target.id);
    if (!inputId || !id) throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
    if (caller) {
      const initiator = git.initiator?.(nativeThreadId, inputId) ?? git.initiator?.(threadId, inputId);
      if (!initiator?.actorId || initiator.actorId !== caller.actorContext?.actorId)
        throw Object.assign(Error("execution_authority_unavailable"), { kind: "explicit-reject" });
    }
    // A queue item can still be steered into the running Turn. Reserving a
    // start before checking custody can leave a lease when no start was sent.
    const ready = await this.gateway.queueStartReady(threadId).catch(() => {
      throw Object.assign(Error("Queue start readiness is unavailable"), { code: -32006, kind: "explicit-reject" });
    });
    if (ready?.ready === false) {
      if (onlyHeld) return {};
      throw Object.assign(Error("Thread is not idle"), { code: -32600, kind: "explicit-reject" });
    }
    let preparation: Awaited<ReturnType<NonNullable<typeof git.prepareQueued>>>;
    try { preparation = await git.prepareQueued(nativeThreadId, inputId, threadId); }
    catch (error) {
      await this.gateway.queue(threadId, "thread/queue/fail", { queuedSubmissionId: id }).catch(() => undefined);
      throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
    }
    if (!preparation.delivery) {
      preparation.settle("rejected");
      throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
    }
    let preparedReleaseSmokeModel = false;
    try {
      caller?.resourceOwner?.assertCurrent();
      preparation.assertCurrent?.();
      if (this.policy.prepareReleaseSmokeModel) {
        preparedReleaseSmokeModel = await this.prepareReleaseSmokeModel(threadId, nativeThreadId, inputId).catch(() => {
          throw Object.assign(Error("release_smoke_model_admission_unavailable"), { kind: "explicit-reject" });
        });
        caller?.resourceOwner?.assertCurrent();
        preparation.assertCurrent?.();
      }
      if (this.policy.releaseWorkPaused?.() && !preparedReleaseSmokeModel && !caller?.maintenanceTurnId) {
        preparation.settle("rejected");
        this.releaseHeldQueues.add(threadId);
        return {};
      }
      const started = object(await this.gateway.startQueued(threadId, {
        queuedSubmissionId: id,
        gitEnvironment: preparation.environment,
        environmentLaunch: preparation.delivery,
        sessionMcp: preparation.sessionMcp ?? null,
        ...(preparation.permissions ? { permissions: preparation.permissions } : {}),
      }, ready?.retainsStartReceipts === true));
      const turnId = text(object(started.turn).id) || text(started.turnId) || text(object(object(started.response).turn).id);
      this.bindReleaseSmokeTurn(threadId, inputId, turnId);
      preparation.settle(turnId ? "accepted" : "unknown", turnId || undefined);
      return started;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "Thread is not idle" || message.includes("already being dispatched")) {
        if (preparedReleaseSmokeModel) await this.retireReleaseSmokeModel(threadId, inputId);
        preparation.settle("rejected");
        throw error;
      }
      const kind = String(object(error).kind ?? "");
      const rejected = ["explicit-reject", "invalid", "unsupported", "stale-target"].includes(kind)
        || message === "git_execution_unavailable" || message === "environment_launch_unavailable";
      if (rejected && preparedReleaseSmokeModel) await this.retireReleaseSmokeModel(threadId, inputId);
      preparation.settle(rejected ? "rejected" : "unknown");
      throw error;
    }
  }
  /** Turn notifications for usage collection, named by native session and turn. */
  private observeUsage(threadId: string, method: string, params: Record<string, unknown>): void {
    const nativeThreadId = this.gateway.nativeThread(threadId);
    if (!nativeThreadId) return;
    const turn = object(params.turn),
      canonicalTurn = typeof turn.id === "string" ? turn.id : params.turnId;
    const nativeTurnId = this.nativeTurnOf(threadId, canonicalTurn);
    // A submission waits under the turn ID its command returned: canonical or already native.
    const awaitingKey = [canonicalTurn, nativeTurnId]
      .filter((value): value is string => typeof value === "string")
      .map((value) => JSON.stringify([threadId, value]))
      .find((key) => this.usageAwaitingTurn.has(key));
    const awaiting = awaitingKey ? this.usageAwaitingTurn.get(awaitingKey) : undefined;
    if (awaiting && nativeTurnId) {
      this.usageAwaitingTurn.delete(awaitingKey!);
      this.policy.usage!.settle(
        awaiting.attemptId,
        "accepted",
        awaiting.nativeThreadId,
        awaiting.inputId,
        nativeTurnId,
      );
    }
    this.policy.usage!.notification(method, {
      ...params,
      threadId: nativeThreadId,
      ...(typeof params.turnId === "string"
        ? { turnId: this.nativeTurnOf(threadId, params.turnId) ?? params.turnId }
        : {}),
      ...(typeof turn.id === "string" ? { turn: { ...turn, id: nativeTurnId ?? turn.id } } : {}),
    });
  }
  /** Record a submission's usage attribution around its command, as the local Host does. */
  private async withUsage<T>(
    threadId: string,
    inputId: string,
    mode: "start" | "steer",
    context: TransportSubmissionContext,
    send: () => Promise<T>,
    acceptedTurn: (result: T) => unknown,
  ): Promise<T> {
    // A new bridge Thread's native identity may not have been pulled yet.
    if (this.policy.usage && !this.gateway.nativeThread(threadId)) await this.gateway.pull().catch(() => {});
    const nativeThreadId = this.policy.usage ? this.gateway.nativeThread(threadId) : undefined;
    const attemptId = nativeThreadId
      ? await this.policy.usage!.begin(nativeThreadId, threadId, inputId, mode, context)
      : undefined;
    let result: T;
    try {
      result = await send();
    } catch (error) {
      const kind = object(error).kind;
      if (attemptId)
        this.policy.usage!.settle(
          attemptId,
          ["explicit-reject", "invalid", "stale-target"].includes(String(kind)) ? "rejected" : "unknown",
          nativeThreadId!,
          inputId,
        );
      throw error;
    }
    if (attemptId) {
      const canonical = acceptedTurn(result),
        nativeTurnId = this.nativeTurnOf(threadId, canonical);
      if (nativeTurnId) this.policy.usage!.settle(attemptId, "accepted", nativeThreadId!, inputId, nativeTurnId);
      else if (typeof canonical === "string" && canonical)
        this.usageAwaitingTurn.set(JSON.stringify([threadId, canonical]), {
          attemptId,
          inputId,
          nativeThreadId: nativeThreadId!,
        });
      else this.policy.usage!.settle(attemptId, "unknown", nativeThreadId!, inputId);
    }
    return result;
  }
  /** Dynamic tool calls the trusted Host dispatcher answers itself, by interaction ID. */
  private readonly hostTools = new Map<string, AbortController>();
  /**
   * Offer a dynamic tool call to the Host's dispatcher first, as the local Host
   * does for its own Threads; a tool it does not own goes on to the clients.
   */
  private claimHostTool(threadId: string, frame: Record<string, unknown>): boolean {
    const params = object(frame.params),
      interactionId = params.interactionId;
    if (typeof interactionId !== "string") return false;
    if (this.hostTools.has(interactionId)) return true;
    if (params.kind !== "codex/dynamic-tool" || !this.policy.nativeTool) return false;
    const call = object(this.gateway.history(threadId, object(params.payload).params));
    const abort = new AbortController();
    let operation: Promise<unknown> | null;
    try {
      operation = this.policy.nativeTool(
        { threadId, turnId: String(call.turnId ?? ""), callId: String(call.callId ?? "") },
        { namespace: typeof call.namespace === "string" ? call.namespace : null, name: String(call.tool ?? "") },
        call.arguments,
        abort.signal,
      );
    } catch (error) {
      operation = Promise.reject(error);
    }
    if (operation === null) return false;
    this.hostTools.set(interactionId, abort);
    void operation
      .catch(() => ({
        success: false,
        contentItems: [
          {
            type: "inputText",
            text: "Tool execution unavailable or unauthorized. Inspect the existing result before retrying.",
          },
        ],
      }))
      .then((result) =>
        abort.signal.aborted
          ? undefined
          : this.gateway.command(threadId, `interaction:${interactionId}`, "interaction/resolve", {
              interactionId,
              result,
            }),
      )
      .catch(() => {})
      .finally(() => {
        if (this.hostTools.get(interactionId) === abort) this.hostTools.delete(interactionId);
      });
    return true;
  }
  private offerInteraction(threadId: string, frame: Record<string, unknown>, onlyClient?: string): void {
    const params = object(frame.params),
      payload = object(params.payload);
    if (typeof params.interactionId !== "string" || typeof payload.method !== "string") return;
    const source = {
      id: params.interactionId,
      method: payload.method,
      params: { ...object(this.gateway.history(threadId, payload.params)), threadId },
      __opencraftInteractionKey: params.interactionId,
    };
    if (isHumanInteraction(source.method, source.params)) {
      if (!this.humanInteractions.threadForNative(source.id)) this.humanInteractions.capture(source);
      for (const client of onlyClient ? [onlyClient] : this.liveSubscribers(threadId)) {
        const identity = this.clients.get(client);
        if (identity && !identity.sharedInteractions && this.isLiveSubscriber(threadId, client))
          this.humanInteractions.offerLegacy(threadId, client, ({ id, method, params }) => this.emit({ id, method, params }, client));
      }
      return;
    }
    if (this.claimHostTool(threadId, frame)) return;
    const interaction = this.interactions.get(params.interactionId) ?? { threadId, clients: new Map<string, number>() };
    this.interactions.set(params.interactionId, interaction);
    for (const client of onlyClient ? [onlyClient] : this.liveSubscribers(threadId)) {
      const identity = this.clients.get(client);
      if (
        !identity ||
        !this.isLiveSubscriber(threadId, client) ||
        interaction.clients.get(client) === identity.epoch
      )
        continue;
      interaction.clients.set(client, identity.epoch);
      this.emit(
        {
          id: params.interactionId,
          method: payload.method,
          params: { ...object(this.gateway.history(threadId, payload.params)), threadId },
        },
        client,
      );
    }
  }
  private assertInteractionSubscription(threadId: string, client: string, identity: BridgeClient,
    context: TransportSubmissionContext, expected?: BridgeSubscription): BridgeSubscription {
    context.resourceOwner?.assertCurrent();
    const current = this.subscriptions.get(threadId)?.get(client);
    if (this.closed || this.clients.get(client) !== identity || current?.mode !== "live" || (expected && current !== expected))
      throw new InteractionFault({ code: "SOURCE_UNAVAILABLE" }, "Interaction subscription expired");
    return current;
  }
  private async replyToInteraction(threadId: string, client: string, identity: BridgeClient, context: TransportSubmissionContext,
    interactionId: string, result: Record<string, unknown>, assertCurrent: () => void, subscription: BridgeSubscription): Promise<void> {
    await this.gateway.command(threadId, `interaction:${interactionId}`, "interaction/resolve", { interactionId, result }, () => {
      try {
        this.assertInteractionSubscription(threadId, client, identity, context, subscription);
        assertCurrent();
      } catch (cause) { throw new InteractionResponseNotDispatched(cause); }
    });
  }
  private async restorePendingInteractions(threadId: string, client: string, identity: BridgeClient,
    context: TransportSubmissionContext, interactionId?: string): Promise<BridgeSubscription> {
    const subscription = this.assertInteractionSubscription(threadId, client, identity, context);
    const requests = await this.gateway.pendingInteractions(threadId, interactionId).catch(error => {
      if (error instanceof BridgeInteractionSnapshotIncomplete)
        throw new InteractionFault({ code: "SOURCE_UNAVAILABLE" }, error.message);
      throw error;
    });
    for (const pending of requests) {
      this.assertInteractionSubscription(threadId, client, identity, context, subscription);
      this.offerInteraction(threadId, object(pending), client);
    }
    return subscription;
  }
  private async sharedInteractionRequest(method: string, threadId: string, client: string, identity: BridgeClient,
    params: Record<string, unknown>, context: TransportSubmissionContext) {
    if (!identity.sharedInteractions) throw new InteractionFault({ code: "UNSUPPORTED" }, "Shared interactions were not negotiated");
    if (method === SHARED_INTERACTIONS_READ) {
      const subscription = await this.restorePendingInteractions(threadId, client, identity, context);
      this.assertInteractionSubscription(threadId, client, identity, context, subscription);
      return this.humanInteractions.snapshot(threadId, true);
    }
    const { interactionId, submissionId, result } = params;
    if (typeof interactionId !== "string" || !interactionId || typeof submissionId !== "string" ||
      !submissionId || !result || typeof result !== "object" || Array.isArray(result))
      throw new InteractionFault({ code: "INVALID_RESPONSE" }, "Invalid interaction response");
    const subscription = await this.restorePendingInteractions(threadId, client, identity, context, interactionId);
    this.assertInteractionSubscription(threadId, client, identity, context, subscription);
    const disposition = await this.humanInteractions.respond(threadId, interactionId, submissionId, object(result),
      (source, answer, assertCurrent) => this.replyToInteraction(threadId, client, identity, context, String(source.id), answer, assertCurrent, subscription));
    return { disposition, snapshot: this.humanInteractions.snapshot(threadId, true) };
  }
  private eventObservers = new Set<(method: string, params: Record<string, unknown>) => void>();
  /** Every Thread event the bridge delivers, whether or not a client watches that Thread (Host duties). */
  observeEvents(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    this.eventObservers.add(listener);
    return () => {
      this.eventObservers.delete(listener);
    };
  }
  private observeEvent(threadId: string, frame: Record<string, unknown>): void {
    if (typeof frame.method !== "string" || frame.id !== undefined || !this.eventObservers.size) return;
    const params = object(frame.params);
    const projected = object(this.gateway.history(threadId, params));
    const visible = {
      ...projected,
      threadId,
      ...(typeof params.turnId === "string"
        ? { turnId: this.gateway.canonicalTurn(threadId, params.turnId) ?? params.turnId }
        : {}),
    };
    for (const listener of this.eventObservers) {
      try {
        listener(frame.method, visible);
      } catch {
        /* observers never affect delivery */
      }
    }
  }
  private async observeHistory(threadId: string, params: Record<string, unknown>): Promise<unknown> {
    const read = this.policy.readNativeHistory;
    if (!read || params.view === "occurrences")
      return this.gateway.observe(threadId, params);
    // The Host gates archive intent and retained ownership through bounded
    // header observations before acquisition and before publication.
    const archive = params.openArchivedHistory === true ? { openArchivedHistory: true } : {};
    const gate = params.view === "thread" && params.includeTurns !== true
      ? { view: "thread", includeTurns: false, ...archive }
      : { limit: 1, itemsView: "notLoaded", ...archive };
    const admitted = object(await this.gateway.observe(threadId, gate));
    if (params.view === "thread" && params.includeTurns !== true)
      return { ...admitted, thread: { ...object(admitted.thread), historyMode: "paginated" } };
    const nativeId = this.gateway.nativeThread(threadId);
    if (!nativeId) throw new Error("Bridge thread has no native session");
    const { detailItemId, ...readParams } = params;
    const projected = await this.gateway.readProjectedHistory(threadId, async (nativeTurnId, nativeItemId) => {
      const result = params.view === "thread"
        ? await read("thread/read", { threadId: nativeId, includeTurns: params.includeTurns === true })
        : params.view === "items"
        ? await read("thread/items/list", { threadId: nativeId, turnId: nativeTurnId,
            cursor: params.cursor, limit: params.limit, sortDirection: params.sortDirection })
        : await read("thread/turns/list", { ...readParams, threadId: nativeId,
            ...(nativeTurnId === undefined ? {} : { detailTurnId: nativeTurnId }),
            ...(nativeItemId === undefined ? {} : { detailItemId: nativeItemId }) });
      const current = object(await this.gateway.observe(threadId, gate));
      if (this.gateway.nativeThread(threadId) !== nativeId) throw new Error("History owner changed");
      if (params.view === "thread") {
        const full = object(result);
        return { ...full, thread: { ...object(full.thread), ...object(current.thread),
          turns: object(full.thread).turns, historyMode: "paginated" } };
      }
      return result;
    }, { itemId: detailItemId, ...(params.view === "items" ? { turnId: params.turnId } : params.detailTurnId !== undefined ? { turnId: params.detailTurnId } : {}),
      metadataOnly: params.view === "thread" && params.includeTurns !== true });
    if (detailItemId === undefined) return projected;
    // Detail IDs belong to the public identity projection. Filter after that
    // projection so newly continued Bridge Items remain addressable too.
    const result = object(projected);
    return { ...result, data: (Array.isArray(result.data) ? result.data : []).map(value => {
      const turn = object(value);
      return { ...turn, items: (Array.isArray(turn.items) ? turn.items : []).filter(item => object(item).id === detailItemId) };
    }) };
  }
  private adoptions = new Map<string, Promise<void>>();
  /** Recently declined adoptions; retried after a while, not on every read. */
  private declined = new Map<string, number>();
  /**
   * Move an idle local Thread to the bridge under its own ID. The local Host
   * releases it first; if it declines or the Host refuses, the Thread simply
   * stays local. Nothing is executed before the Host has bound it.
   */
  private adopt(threadId: string): Promise<void> {
    const pending = this.adoptions.get(threadId);
    if (pending) return pending;
    if ((this.declined.get(threadId) ?? 0) > Date.now()) return Promise.resolve();
    const operation = (async () => {
      if (!(await this.policy.releaseForAdoption?.(threadId))) return;
      try {
        await this.gateway.command(threadId, `bridge-adopt:${randomUUID()}`, "session/adopt", {
          providerThreadId: threadId,
        });
        this.declined.delete(threadId);
      } catch (error) {
        if (this.declined.size > 4096) this.declined.clear();
        this.declined.set(threadId, Date.now() + 30_000);
        console.warn(
          "[codex-bridge]",
          JSON.stringify({ event: "adoption-declined", reason: error instanceof Error ? error.message : "unknown" }),
        );
      }
    })().finally(() => this.adoptions.delete(threadId));
    this.adoptions.set(threadId, operation);
    return operation;
  }
  maintenanceTurnReceipt(threadId: string, inputId: string) {
    return this.gateway.turnStartReceipt(threadId, bridgeMutationId(threadId, "turn/start", inputId));
  }

  /** What this bridge and its Host still hold, for the Host's maintenance snapshot. */
  async maintenance(): Promise<{
    pendingAdmissions: number;
    rejectedAdmissions: number;
    queued: number;
    unknown: number;
    pendingApprovals: number;
  }> {
    const host = await this.gateway.maintenance();
    return {
      pendingAdmissions: this.admissionsInFlight + host.inFlight,
      rejectedAdmissions: this.rejectedAdmissions,
      queued: host.queued,
      unknown: host.unknown,
      pendingApprovals: this.interactions.size,
    };
  }
  /** Public and native identities of bridge Threads, for Host services that address native Codex directly. */
  threadIdentities(): {
    owns(threadId: string): boolean;
    toNative(threadId: string): string | undefined;
    toPublic(nativeId: string): string | undefined;
    toNativeTurn(threadId: string, turnId: string): string | undefined;
  } {
    return {
      owns: (threadId) => this.gateway.owns(threadId),
      toNative: (threadId) => (this.gateway.owns(threadId) ? this.gateway.nativeThread(threadId) : undefined),
      toPublic: (nativeId) => this.gateway.publicThread(nativeId),
      toNativeTurn: (threadId, turnId) => {
        try { return this.gateway.nativeTurn(threadId, turnId); } catch { return undefined; }
      },
    };
  }
  /** Rewrite native turn IDs in queue results to the public ones clients know. */
  private publicTurns(threadId: string, value: unknown): unknown {
    if (Array.isArray(value)) return value.map((entry) => this.publicTurns(threadId, entry));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        (key === "targetTurnId" || key === "turnId") && typeof entry === "string"
          ? (this.gateway.canonicalTurn(threadId, entry) ?? entry)
          : key === "turn" && entry && typeof entry === "object"
            ? object(this.gateway.history(threadId, { turn: entry })).turn
            : this.publicTurns(threadId, entry),
      ]),
    );
  }
  private isLiveSubscriber(threadId: string, client: string): boolean {
    return this.subscriptions.get(threadId)?.get(client)?.mode === "live";
  }
  private *liveSubscribers(threadId: string): Iterable<string> {
    for (const [client, subscription] of this.subscriptions.get(threadId) ?? [])
      if (subscription.mode === "live") yield client;
  }
  private archiveSubscriptions(threadId: string): void {
    const subscribers = this.subscriptions.get(threadId);
    if (!subscribers) return;
    for (const client of subscribers.keys()) {
      // Replacing the token fences history that was still awaiting metadata.
      subscribers.set(client, { mode: "archive" });
      this.forgetInteractionOffers(client, threadId);
    }
  }
  private observeSubscriptionLifecycle(threadId: string, method: unknown): void {
    if (method === "thread/archived" || method === "thread/deleted") this.archiveSubscriptions(threadId);
    if (method === "thread/unarchived") {
      const subscribers = this.subscriptions.get(threadId);
      if (!subscribers) return;
      for (const [client, subscription] of subscribers)
        if (subscription.mode !== "live") subscribers.set(client, { mode: "observing" });
    }
  }
  private deliverThreadNotification(threadId: string, frame: Record<string, unknown>): void {
    const lifecycle = frame.method === "thread/archived" || frame.method === "thread/unarchived" || frame.method === "thread/deleted";
    for (const [client, subscription] of this.subscriptions.get(threadId) ?? []) {
      if (subscription.mode !== "live" && !lifecycle) continue;
      if (frame.method === OPENCRAFT_STEER_EVIDENCE_NOTIFICATION && !this.clients.get(client)?.evidence) continue;
      this.emit(frame, client);
    }
  }
  /** Native sends lifecycle notifications only to the bridge's own connection; mirror them for subscribers. */
  private notify(threadId: string, method: string, params: Record<string, unknown>): void {
    this.observeSubscriptionLifecycle(threadId, method);
    const frame = { method, params };
    this.observeEvent(threadId, frame);
    this.deliverThreadNotification(threadId, frame);
  }
  private forgetInteractionOffers(client: string, threadId?: string): void {
    this.humanInteractions.forgetClient(client, threadId);
    for (const interaction of this.interactions.values())
      if (!threadId || interaction.threadId === threadId) interaction.clients.delete(client);
  }
  private revokeClient(client: string, threadId?: string): void {
    for (const [thread, subscribers] of this.subscriptions) {
      if (threadId && thread !== threadId) continue;
      subscribers.delete(client);
      if (!subscribers.size) this.subscriptions.delete(thread);
    }
    this.forgetInteractionOffers(client, threadId);
  }
  get status() {
    return this.legacy.status;
  }
  subscribeStatus(listener: (status: TransportStatus) => void) {
    return this.legacy.subscribeStatus(listener);
  }
  subscribeMessage(listener: (frame: string) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private syncFallbackPolling(): void {
    if (this.closed || this.policy.manualPull || this.gateway.isStreamConnected?.() === true) {
      if (this.poll) {
        clearInterval(this.poll);
        this.poll = undefined;
      }
      return;
    }
    if (!this.poll) {
      this.poll = setInterval(() => {
        void this.gateway.pull().catch(() => {});
      }, 100);
    }
  }
  connect(signal?: AbortSignal): Promise<void> {
    if (this.closed) return Promise.reject(Error("Bridge gateway is closed"));
    return (this.connecting ??= (async () => {
      await this.gateway.open({ live: this.policy.initialEventPull ?? true }).catch(error => {
        const canRetry = !this.policy.manualPull || this.policy.retryInitialEventPull;
        if (!canRetry || !(error instanceof BridgeOutboxReadError && error.retryable)) throw error;
      });
      await this.legacy.connect(signal);
      if (!this.policy.manualPull) {
        this.stopStreamState ??= this.gateway.subscribeStreamState?.(() => this.syncFallbackPolling());
        this.syncFallbackPolling();
      }
    })());
  }
  pull(): Promise<void> {
    return this.gateway.pull();
  }
  private emit(frame: unknown, client?: string): void {
    if (this.closed) return;
    const value = JSON.stringify({
      jsonrpc: "2.0",
      ...object(frame),
      ...(client ? { [LOGICAL_CLIENT_FIELD]: client } : {}),
    });
    for (const listener of this.listeners) listener(value);
  }
  private async receiveLegacy(raw: string): Promise<void> {
    // Native creation can broadcast before the create response binds its public
    // identity. Await only those local creates, then filter by durable ownership.
    if (this.creations.size) await Promise.allSettled([...this.creations]);
    const frame = object(JSON.parse(raw)),
      params = object(frame.params);
    if (frame.method === "account/chatgptAuthTokens/refresh") return; // existing Core account owner handles broker authentication
    const bridgeThread = typeof params.threadId === "string" ? this.gateway.publicThread(params.threadId) : undefined;
    // Pins and generated titles of bridge Threads are written by the local Host by native identity.
    if (bridgeThread && ["thread/name/updated", "thread/pins/updated"].includes(String(frame.method))) {
      this.emit({ ...frame, params: { ...params, threadId: bridgeThread } });
      return;
    }
    if (bridgeThread) return;
    const nestedThreadId = object(params.thread).id;
    if (typeof nestedThreadId === "string" && this.gateway.publicThread(nestedThreadId)) return;
    const key = JSON.stringify([frame[LOGICAL_CLIENT_FIELD], frame.id]),
      pending = this.pending.get(key);
    if (pending && ("result" in frame || "error" in frame)) {
      this.pending.delete(key);
      const result = object(frame.result);
      if (pending.method === CODEX_MAINTENANCE_READ && frame.result && typeof frame.result === "object") {
        result.pendingAdmissions = (Number(result.pendingAdmissions) || 0) + this.admissionsInFlight;
        result.rejectedAdmissions = (Number(result.rejectedAdmissions) || 0) + this.rejectedAdmissions;
      }
      if (pending.method === "initialize" && frame.result) {
        frame.result = result;
        const capabilities = object(result.capabilities);
        const extensions = object(capabilities.extensions),
          evidence = this.clients.get(pending.client)?.evidence === true;
        const engineProviders = object(extensions["opencraft/execution-engines"]).providers;
        const inputCapability = {
          version: 1,
          perInputEvidence: true,
          deliveryMethods: ["native-inject"],
          evidenceKinds: ["admission", "native-input-id"],
          withdrawal: "none",
          query: true,
        };
        const threadCapabilities = {
          [SHARED_INTERACTIONS_EXTENSION]: { version: 1 },
          "opencraft/read-history": { version: 1, initialTurnsPage: true, cancellation: false,
            ...(this.policy.readNativeHistory ? { itemDetails: true } : {}) },
          "opencraft/thread-follow-up": { version: 1, queue: true, steer: evidence },
          // Host-owned queue on the shared thread-queue core.
          [OPENCRAFT_THREAD_QUEUE_EXTENSION]: {
            version: 2,
            reorder: true,
            atomicSteer: true,
            unconfirmedSteerDiscard: true,
            unconfirmedDeliveryRetry: true,
            perItemPause: true,
          },
          "opencraft/thread-lifecycle": {
            version: 1,
            fork: true,
            ephemeral: false,
            injectItems: false,
            sideChatSettings: true,
            rename: true,
            archive: true,
            openArchivedHistory: true,
            unsubscribe: true,
            delete: true,
          },
          [OPENCRAFT_THREAD_GOAL_EXTENSION]: { version: 1, read: true, write: true },
          ...(evidence ? { [OPENCRAFT_STEER_EVIDENCE_EXTENSION]: inputCapability } : {}),
        };
        result.capabilities = {
          ...capabilities,
          extensions: {
            ...extensions,
            // Owning every Thread, the bridge's Thread capabilities are the Host's.
            ...(this.policy.exclusive ? threadCapabilities : {}),
            "opencraft/agent-bridge": {
              version: 1,
              providerId: "codex",
              threadOptIn: true,
              threadPrefix: "bridge:codex:",
            },
            ...(evidence ? { [OPENCRAFT_STEER_EVIDENCE_EXTENSION]: inputCapability } : {}),
            "opencraft/execution-engines": {
              ...object(extensions["opencraft/execution-engines"]),
              version: 1,
              providers: [
                ...(Array.isArray(engineProviders) ? engineProviders : []),
                {
                  // A provider entry is the complete capability set of its Threads; owning every Thread, it is the Host's.
                  id: "codex-bridge",
                  label: "Codex",
                  threadPrefix: "bridge:codex:",
                  extensions: this.policy.exclusive
                    ? {
                        ...Object.fromEntries(
                          Object.entries(extensions).filter(
                            ([key]) => !["opencraft/execution-engines", "opencraft/agent-bridge"].includes(key),
                          ),
                        ),
                        ...threadCapabilities,
                      }
                    : threadCapabilities,
                },
              ],
            },
          },
        };
      }
      if (Array.isArray(result.data)) {
        if (pending.method === "thread/list" || pending.method === "opencraft/thread-pins/list") {
          result.data = result.data.map(thread => this.gateway.catalogThread(thread));
        } else if (pending.method === "thread/search") {
          result.data = result.data.map(match => ({ ...object(match), thread: this.gateway.catalogThread(object(match).thread) }));
        }
      }
      if (pending.method === "thread/list" && "result" in frame) {
        this.catalog.observeResult(pending.method, pending.params, result);
        const projected = this.catalog.projectList(pending.params, result);
        frame.result = this.policy.topology
          ? projectThreadTopologyResult(pending.method, projected, this.policy.topology)
          : projected;
      }
      if (this.policy.exclusive && "result" in frame) {
        if (["thread/read", "thread/resume", "thread/turns/list", "thread/items/list", "thread/delete"].includes(pending.method)) {
          this.policy.observeIdentityResult?.(pending.method, pending.params ?? {}, frame.result, null);
        }
        if (
          this.policy.projectHistory &&
          ["thread/read", "thread/resume", "thread/turns/list", "thread/items/list"].includes(pending.method)
        ) {
          frame.result = this.policy.projectHistory(pending.method, pending.params ?? {}, frame.result);
        }
      }
    }
    this.emit(frame);
  }
  send(frame: string): Promise<void> {
    return this.sendWithContext(frame, { sender: null });
  }
  async sendWithContext(raw: string, context: TransportSubmissionContext): Promise<void> {
    context.resourceOwner?.assertCurrent();
    if (context.validUntil !== undefined && context.validUntil <= Date.now())
      throw Error("Execution authorization expired");
    const frame = object(JSON.parse(raw)),
      client = String(frame[LOGICAL_CLIENT_FIELD] ?? "");
    const method = typeof frame.method === "string" ? frame.method : undefined;
    let p = object(frame.params);
    // The bridge owns new Threads: one request is one creation, as a native thread/start is.
    if (
      (this.policy.newThreads || this.policy.exclusive) &&
      method === "thread/start" &&
      p.agentBridge === undefined &&
      frame.id !== undefined
    )
      p = { ...p, agentBridge: { threadId: randomUUID(), clientRequestId: `implicit:${randomUUID()}` } };
    if (!client) throw Error("Logical client identity required");
    const authorizeWorkspace = this.policy.authorizePrivateWorkspace;
    const retainedOrchestrationAdmission = authorizeWorkspace && context.managedCodexSourceThreadId
      ? context.orchestrationCanAdmit : undefined;
    const rejectWorkspace = () => {
      if (frame.id !== undefined) this.emit({ id: frame.id, error: { code: -32602,
        message: "Managed Codex workspace selection rejected", data: { submissionOutcome: "rejected",
          ...(context.managedCodexSourceThreadId ? { orchestrationRejected: true } : {}) } } }, client);
    };
    const checkWorkspace = async (sourceThreadId?: string) => {
      if (!authorizeWorkspace) return true;
      const readRetainedCwd = sourceThreadId && this.gateway.owns(sourceThreadId) ? async () => {
        const metadata = object(await this.gateway.observe(sourceThreadId, { view: "thread", includeTurns: false }));
        const cwd = object(metadata.thread).cwd;
        return typeof cwd === "string" ? cwd : undefined;
      } : undefined;
      try {
        await authorizeWorkspace(p, method === "thread/start" ? context.managedCodexWorkspace : undefined, readRetainedCwd);
        if (retainedOrchestrationAdmission && !retainedOrchestrationAdmission()) throw Error("Orchestration delegation was revoked");
      } catch { rejectWorkspace(); return false; }
      context.resourceOwner?.assertCurrent();
      return true;
    };
    if (authorizeWorkspace && method && ["thread/start", "command/exec", "process/spawn"].includes(method) &&
        !await checkWorkspace(method === "thread/start" ? context.managedCodexSourceThreadId : undefined)) return;
    if (method === "initialize") {
      this.revokeClient(client);
      this.clients.set(client, {
        evidence: !!object(object(p.capabilities).extensions)[OPENCRAFT_STEER_EVIDENCE_EXTENSION],
        sharedInteractions: !!object(object(p.capabilities).extensions)[SHARED_INTERACTIONS_EXTENSION],
        epoch: ++this.clientEpoch,
      });
    }
    if (method === "runtime/client/disconnect") {
      this.clients.delete(client);
      this.revokeClient(client);
      return this.legacy.send(raw);
    }
    if (method === undefined && typeof frame.id === "string") {
      const threadId = this.humanInteractions.threadForNative(frame.id);
      if (threadId) {
        const identity = this.clients.get(client);
        const subscription = this.subscriptions.get(threadId)?.get(client);
        if (!identity || identity.sharedInteractions || subscription?.mode !== "live" ||
          !this.humanInteractions.wasOffered(frame.id, client) || !("result" in frame))
          throw Error("Interaction subscription required");
        await this.humanInteractions.respondNative(frame.id, `legacy:${identity.epoch}:${frame.id}`, object(frame.result),
          (source, result, assertCurrent) => this.replyToInteraction(threadId, client, identity, context, String(source.id), result, assertCurrent, subscription));
        return;
      }
    }
    if (
      method === undefined &&
      typeof frame.id === "string" &&
      frame.id.startsWith("codex-interaction:") &&
      !this.interactions.has(frame.id)
    )
      throw Error("Interaction subscription required");
    if (method === undefined && typeof frame.id === "string" && this.interactions.has(frame.id)) {
      const interaction = this.interactions.get(frame.id)!;
      if (
        interaction.clients.get(client) !== this.clients.get(client)?.epoch ||
        !this.clients.has(client) ||
        !this.isLiveSubscriber(interaction.threadId, client) ||
        !("result" in frame)
      )
        throw Error("Interaction subscription required");
      await this.gateway.command(interaction.threadId, `interaction:${frame.id}`, "interaction/resolve", {
        interactionId: frame.id,
        result: frame.result,
      });
      this.interactions.delete(frame.id);
      return;
    }
    if (method === "opencraft/thread-pins/set" && typeof p.threadId === "string" && this.gateway.owns(p.threadId)) {
      const native = this.gateway.nativeThread(p.threadId);
      if (!native) throw Error("Bridge thread has no native session yet");
      if (frame.id !== undefined) this.pending.set(JSON.stringify([client, frame.id]), { method, client });
      const pinned = JSON.stringify({ ...frame, params: { ...p, threadId: native } });
      return this.legacy.sendWithContext ? this.legacy.sendWithContext(pinned, context) : this.legacy.send(pinned);
    }
    // The local Host's desktop serves bridge Threads too: it reads the Thread by its native session.
    if (method === OPENCRAFT_DESKTOP_ATTACH && typeof p.threadId === "string" && this.gateway.owns(p.threadId)) {
      if (frame.id !== undefined) this.pending.set(JSON.stringify([client, frame.id]), { method, client });
      return this.legacy.sendWithContext ? this.legacy.sendWithContext(raw, context) : this.legacy.send(raw);
    }
    // Thread orchestration control is a trusted lane of the local Host over Core's orchestration
    // channel, independent of Thread routing: a bridge parent is named by its native session.
    if (typeof method === "string" && method.startsWith("opencraft/orchestration/")) {
      const parent =
        typeof p.threadId === "string" && this.gateway.owns(p.threadId)
          ? this.gateway.nativeThread(p.threadId)
          : undefined;
      if (typeof p.threadId === "string" && this.gateway.owns(p.threadId) && !parent)
        throw Error("Bridge thread has no native session yet");
      const routed = parent ? JSON.stringify({ ...frame, params: { ...p, threadId: parent } }) : raw;
      if (frame.id !== undefined) this.pending.set(JSON.stringify([client, frame.id]), { method, client });
      return this.legacy.sendWithContext ? this.legacy.sendWithContext(routed, context) : this.legacy.send(routed);
    }
    const optIn = method === "thread/start" && p.agentBridge !== undefined;
    const optInRequest = object(p.agentBridge);
    const seed = String(optInRequest.threadId ?? "");
    const threadId = optIn
      ? seed
        ? seed.startsWith("bridge:codex:")
          ? seed
          : `bridge:codex:${seed}`
        : ""
      : String(p.threadId ?? "");
    // A native ID behind a different public bridge ID never reaches the legacy writer; an adopted one is its own public ID.
    const behind = this.gateway.publicThread(threadId);
    if (!optIn && behind !== undefined && behind !== threadId)
      throw Error("Use the bridge thread identity; native owner bypass refused");
    // Collaboration is owned by the local Host and uses the public Thread ID.
    if (method === COLLABORATION_METHOD || method?.startsWith("opencraft/schedules/") || method === "opencraft/turn-recovery/read") {
      if (frame.id !== undefined) this.pending.set(JSON.stringify([client, frame.id]), { method, client });
      return this.legacy.sendWithContext ? this.legacy.sendWithContext(raw, context) : this.legacy.send(raw);
    }
    if (!optIn && method !== undefined) await this.prepareRoute(method, threadId, p.watch);
    const bridged = !optIn && this.gateway.owns(threadId);
    const usesForkPath = method === "thread/fork" && p.path != null && p.path !== "";
    let checkedForkPath = false;
    if (authorizeWorkspace && method === "thread/fork" && (usesForkPath || p.history != null)) {
      try {
        const header = object(object(bridged
          ? await this.gateway.observe(threadId, { view: "thread", includeTurns: false })
          : await this.policy.readUnbridgedForkSource?.(threadId)).thread);
        if (typeof header.cwd !== "string" || !isAbsolute(header.cwd)) throw Error("Fork source is unavailable");
        // Alternative history selectors stay available to ordinary Threads.
        // They cannot transfer custody of a managed cwd or override the admitted source.
        await authorizeWorkspace({ cwd: header.cwd });
        if (usesForkPath) {
          const requested = p.path, source = header.path;
          if (typeof requested !== "string" || typeof source !== "string" || !isAbsolute(source))
            throw Error("Fork rollout is unavailable");
          if (requested !== source && await realpath(requested) !== await realpath(source))
            throw Error("Fork rollout is not the admitted Thread");
          // It names the same authorized rollout. Fork by ID so the native
          // request and environment delivery cannot reselect the source.
          checkedForkPath = true;
          const { path: _verifiedPath, ...byThread } = p;
          p = byThread;
        }
      } catch { rejectWorkspace(); return; }
    }
    if (authorizeWorkspace && method === "thread/resume" && !bridged && p.history != null) {
      rejectWorkspace();
      return;
    }
    // Owned resumes keep the stored cwd and drop all workspace overrides. Other
    // requests can reuse the exact leaf from the admitted Thread's stored header.
    if (authorizeWorkspace && method &&
        (["thread/fork", "thread/settings/update", "turn/start", "turn/steer", "thread/queue/add"].includes(method) ||
          (method === "thread/resume" && !bridged)) && !await checkWorkspace(bridged ? threadId : undefined)) return;
    // Maintenance pauses new work on bridge threads exactly as on legacy ones;
    // steering, reads and approvals of admitted work continue.
    const admission = (optIn || this.gateway.owns(threadId)) && isCodexAdmission(method, p);
    if (releaseWorkBlocked(this.policy, method, p, context)) {
      if (frame.id !== undefined) this.emit({ id: frame.id, error: releaseWorkError() }, client);
      return;
    }
    if (admission && this.policy.admissionPaused?.()) {
      this.rejectedAdmissions++;
      console.warn(
        "[codex-admission-audit]",
        JSON.stringify({
          event: "codex-admission-rejected",
          reason: "maintenance",
          route: "bridge",
          method,
          rejectedAdmissions: this.rejectedAdmissions,
        }),
      );
      if (frame.id !== undefined) this.emit({ id: frame.id, error: codexMaintenanceError() }, client);
      return;
    }
    if (optIn && threadId) this.gateway.reserve(threadId);
    // A fork of a bridge Thread is a new bridge Thread; preserve an admission-assigned or deterministic retry ID when supplied.
    const forkSeed = method === "thread/fork" ? String(object(p.agentBridge).threadId ?? "") : "";
    const forkedId =
      method === "thread/fork" && !optIn && this.gateway.owns(threadId)
        ? forkSeed
          ? forkSeed.startsWith("bridge:codex:") ? forkSeed : `bridge:codex:${forkSeed}`
          : typeof p.clientUserMessageId === "string" && p.clientUserMessageId
            ? `bridge:codex:fork-${createHash("sha256").update(JSON.stringify([threadId, p.clientUserMessageId])).digest("hex").slice(0, 32)}`
            : `bridge:codex:${randomUUID()}`
        : undefined;
    if (forkedId) this.gateway.reserve(forkedId);
    if (!optIn && !this.gateway.owns(threadId)) {
      if (threadId.startsWith("bridge:codex:"))
        throw Error("Bridge thread has no retained owner; native fallback refused");
      if (typeof method === "string" && frame.id !== undefined)
        this.pending.set(JSON.stringify([client, frame.id]), { method, client, params: p });
      // Resume coordinators may echo a rollout path from metadata. Keep the
      // authorized Thread ID as the sole source on opt-in fallback routes.
      const outgoing = authorizeWorkspace && method === "thread/resume"
        ? JSON.stringify({ ...frame, params: { ...p, path: null } })
        : checkedForkPath ? JSON.stringify({ ...frame, params: p }) : raw;
      if (this.legacy.sendWithContext) return this.legacy.sendWithContext(outgoing, context);
      return this.legacy.send(outgoing);
    }
    if (method === undefined) throw Error("Bridge request method required");
    const identity = this.clients.get(client);
    if (!identity || frame.id === undefined) throw Error("Initialized client and request ID required");
    const subscribers = this.subscriptions.get(threadId) ?? new Map<string, BridgeSubscription>();
    const watchedRead = method === "thread/read" && p.watch === true;
    const passive = PASSIVE_THREAD_REQUESTS.has(method);
    let watching = watchedRead ? subscribers.get(client) : undefined;
    if (watchedRead && (!watching || watching.mode === "observing")) {
      watching = { mode: "observing" };
      subscribers.set(client, watching);
    }
    // Execution operations can subscribe before their first event. History
    // reads earn a live subscription only after the route's metadata arrives.
    if (
      optIn ||
      [
        "thread/resume",
        "turn/start",
        "thread/fork",
        "thread/name/set",
        "thread/archive",
        "thread/unarchive",
        "thread/delete",
        "thread/goal/set",
        "thread/goal/clear",
      ].includes(method) ||
      (method.startsWith("thread/queue/") && !passive) ||
      method === "thread/settings/update"
    ) {
      const previous = subscribers.get(client);
      if (!previous || previous.mode === "observing") subscribers.set(client, { mode: "live" });
    }
    if (subscribers.size) this.subscriptions.set(threadId, subscribers);
    if (forkedId) this.subscriptions.set(forkedId, new Map([[client, { mode: "live" }]]));
    if (!subscribers.has(client) && !passive && method !== "thread/read")
      throw Error("Conversation subscription required");
    const requestKey = optIn ? optInRequest.clientRequestId : p.clientUserMessageId;
    const commandId =
      typeof requestKey === "string" && requestKey
        ? bridgeMutationId(threadId, method, requestKey)
        : `bridge-query:${randomUUID()}`;
    const command = (method: string, params: Record<string, unknown>) =>
      this.gateway.command(threadId, commandId, method, params);
    // A verified sender is recorded with the input by the Host that owns attribution; without
    // one, attributed input is refused rather than run unattributed.
    if (context.sender !== null && !(this.policy.senderAttribution?.() && this.policy.prepareInput))
      throw Error("Codex core mode does not support verified sender attribution");
    const prepare = async (input: unknown, clientId: string | undefined, purpose?: "queue-edit") =>
      this.policy.prepareInput && Array.isArray(input)
        ? this.policy.prepareInput(threadId, clientId, input, context, purpose)
        : input;
    const historyRead = ["thread/read", "thread/turns/list", "thread/items/list", "thread/searchOccurrences"].includes(method);
    const execute = async () => {
      let result: unknown;
      let acceptedReplay = false;
      let durableArchiveNotification = false;
      if (!historyRead) await this.gateway.hydrateThread(threadId);
      const assertWrite = method === "thread/archive" || method === "thread/unarchive"
        ? await context.resourceOwner?.authorizeWrite?.() : undefined;
      if (assertWrite) assertWrite();
      else context.resourceOwner?.assertCurrent();
      if (!context.commitExecution && ["turn/start", "turn/steer", "turn/interrupt"].includes(method))
        this.policy.beforeUserInput?.(method, threadId);
      if (optIn && p.cwd == null && p.projectId == null && context.serverProjectId === undefined && this.policy.allocatePrivateWorkspace) {
        if (!threadId || typeof requestKey !== "string" || !requestKey)
          throw Error("Bridge thread and client request identities required");
        const cwd = await this.policy.allocatePrivateWorkspace(commandId);
        context.resourceOwner?.assertCurrent();
        p = { ...p, cwd, runtimeWorkspaceRoots: [cwd] };
      }
      if (typeof p.permissions === "string" && this.policy.resolvePermissions && !method.startsWith("thread/queue/")) {
        try {
          p = { ...p, ...(await this.policy.resolvePermissions(p.permissions, p.cwd)) };
        } catch (error) {
          throw Object.assign(Error(error instanceof Error ? error.message : "Permission mode unavailable"), {
            code: -32602,
            kind: "invalid",
          });
        }
      }
      if (method === SHARED_INTERACTIONS_READ || method === SHARED_INTERACTIONS_RESPOND) {
        result = await this.sharedInteractionRequest(method, threadId, client, identity, p, context);
      } else if (optIn) {
        if (!threadId || typeof requestKey !== "string" || !requestKey)
          throw Error("Bridge thread and client request identities required");
        const { agentBridge: _, ...declared } = p;
        const owned = this.policy.creationTools?.() ?? [];
        const names = new Set(owned.map((tool) => String(tool.name)));
        const native = owned.length
          ? {
              ...declared,
              dynamicTools: [
                ...(Array.isArray(declared.dynamicTools)
                  ? declared.dynamicTools.filter((tool: unknown) => !names.has(String(object(tool).name)))
                  : []),
                ...owned,
              ],
            }
          : declared;
        // A conversation without a workspace gets its own private one, as on the local Host.
        if (native.cwd == null && this.policy.projectlessWorkspace) {
          const cwd = await this.policy.projectlessWorkspace();
          Object.assign(native, { cwd, runtimeWorkspaceRoots: [cwd] });
        }
        // Native can persist an empty paginated Thread before its first input,
        // so the admitted sender's configuration can reload the same Thread.
        if (this.policy.executionGit && native.historyMode == null && native.ephemeral !== true)
          Object.assign(native, { historyMode: "paginated" });
        let creationEnvironment: Awaited<ReturnType<NonNullable<typeof this.policy.prepareEnvironmentCreation>>> | undefined;
        if (this.policy.prepareEnvironmentCreation) {
          try {
            creationEnvironment = await this.policy.prepareEnvironmentCreation(native, context);
          } catch {
            throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
          }
        }
        // The Server Project already scoped the environment. Native Codex has
        // its own project catalog and receives the resolved workspace instead.
        if (context.serverProjectId !== undefined && native.projectId === context.serverProjectId) delete native.projectId;
        try {
          result = await this.gateway.command(threadId, commandId, "session/create", {
            native,
            ...(creationEnvironment?.delivery ? { environmentLaunch: creationEnvironment.delivery, environmentLaunchRequired: true } : {}),
          }, retainedOrchestrationAdmission ? () => {
            if (!retainedOrchestrationAdmission()) throw Object.assign(Error("Orchestration delegation was revoked"), { kind: "explicit-reject" });
          } : undefined);
          const createdNative = this.gateway.nativeThread(threadId);
          if (creationEnvironment?.bind && createdNative) await creationEnvironment.bind(threadId, createdNative);
          void Promise.resolve(creationEnvironment?.settle("launched")).catch(() => {});
        } catch (error) {
          const rejected = ["explicit-reject", "invalid", "stale-target", "unsupported", "frame-too-large"].includes(String(object(error).kind));
          void Promise.resolve(creationEnvironment?.settle(rejected ? "abandoned" : "launched")).catch(() => {});
          throw error;
        }
        this.policy.observeTitle?.("thread/start", native, result);
      } else if (method === "turn/start") {
        if (!requestKey) throw Error("Stable client input identity required");
        const { threadId: _, opencraftExecutionAdmission, opencraftSessionMcp, ...native } = p;
        native.input = await prepare(native.input, String(requestKey));
        result = await this.withUsage(
          threadId,
          String(requestKey),
          "start",
          context,
          async () => {
            const git = this.policy.executionGit;
            const nativeThreadId = this.gateway.nativeThread(threadId);
            let preparation: Awaited<ReturnType<NonNullable<typeof git>["prepare"]>> | undefined;
            if (git) {
              try {
                if (!nativeThreadId) throw Error("Missing Native Thread identity");
                preparation = await git.prepare(nativeThreadId, String(requestKey), context, threadId);
              } catch {
                throw Object.assign(Error("git_execution_unavailable"), { kind: "explicit-reject" });
              }
            }
            let dispatching = false;
            let preparedReleaseSmokeModel = false;
            let started: unknown;
            try {
              let sessionMcp = opencraftSessionMcp;
              if (opencraftExecutionAdmission && preparation?.executionId && this.policy.prepareAdmittedSessionMcp) {
                try {
                  sessionMcp = await this.policy.prepareAdmittedSessionMcp(threadId, String(requestKey), preparation.executionId);
                } catch {
                  throw Object.assign(Error("session_mcp_unavailable"), { kind: "explicit-reject" });
                }
              }
              if (this.policy.prepareReleaseSmokeModel)
                preparedReleaseSmokeModel = await this.prepareReleaseSmokeModel(threadId, nativeThreadId, String(requestKey)).catch(() => {
                  throw Object.assign(Error("release_smoke_model_admission_unavailable"), { kind: "explicit-reject" });
                });
              started = await this.gateway.command(threadId, commandId, "turn/start", {
                native,
                ...(context.maintenanceTurnId ? { maintenanceTurnId: this.gateway.nativeTurn(threadId, context.maintenanceTurnId) } : {}),
                executionSource: opencraftExecutionAdmission,
                ...(sessionMcp !== undefined ? { sessionMcp } : {}),
                ...(preparedReleaseSmokeModel && this.policy.recordAutomationSmoke ? { reportAutomationSmoke: true } : {}),
                ...(preparation ? { gitEnvironment: preparation.environment } : {}),
                ...(preparation?.delivery ? { environmentLaunch: preparation.delivery, environmentLaunchRequired: true } : {}),
              }, () => {
                try {
                  context.resourceOwner?.assertCurrent();
                  if (context.commitExecution && !context.commitExecution()) throw Error("Host execution admission expired");
                } catch {
                  throw Object.assign(Error("Host execution admission expired"), { kind: "explicit-reject" });
                }
                dispatching = true;
              }, {
                ...(context.maintenanceTurnId === undefined && context.collaborationRequestId === undefined && !String(requestKey).startsWith("actor-input:")
                  ? { retryRejectedTurn: true }
                  : {}),
                onAcceptedReplay: () => { acceptedReplay = true; },
              });
            } catch (error) {
              const rejected = !dispatching || ["explicit-reject", "invalid", "stale-target", "unsupported", "frame-too-large"].includes(String(object(error).kind));
              if (rejected && preparedReleaseSmokeModel) await this.retireReleaseSmokeModel(threadId, String(requestKey));
              preparation?.settle(rejected ? "rejected" : "unknown");
              throw error;
            }
            const { opencraftShellCliSmoke, ...publicResult } = object(started);
            if (!acceptedReplay && preparedReleaseSmokeModel && opencraftShellCliSmoke)
              this.policy.recordAutomationSmoke?.(threadId, String(requestKey), object(opencraftShellCliSmoke));
            started = publicResult;
            const turnId = text(object(object(started).turn).id);
            this.bindReleaseSmokeTurn(threadId, String(requestKey), turnId);
            const nativeTurnId = this.nativeTurnOf(threadId, turnId);
            if (acceptedReplay) {
              if (preparedReleaseSmokeModel) await this.retireReleaseSmokeModel(threadId, String(requestKey));
              preparation?.settle("rejected");
            }
            else preparation?.settle(nativeTurnId ? "accepted" : "unknown", nativeTurnId);
            return started;
          },
          (value) => object(object(value).turn).id,
        );
        const nativeThread = this.gateway.nativeThread(threadId);
        if (nativeThread) this.policy.observeTitle?.("turn/start", { ...native, threadId: nativeThread }, result);
      } else if (method === "turn/steer") {
        if (!identity.evidence)
          throw Object.assign(
            Error("This client cannot represent native input admission; use a client with per-input evidence support"),
            { code: -32601 },
          );
        if (!requestKey) throw Error("Stable client input identity required");
        const steerInput = await prepare(p.input, String(requestKey)),
          expectedTurnId = await this.gateway.controlTurn(threadId, p.expectedTurnId);
        result = await this.withUsage(
          threadId,
          String(requestKey),
          "steer",
          context,
          () =>
            command("turn/steer", {
              inputId: requestKey,
              clientRequestId: requestKey,
              expectedTurnId,
              input: steerInput,
            }),
          () => p.expectedTurnId,
        );
        // Existing consumers cannot represent admission-only injection as success.
        result = { ...object(result), disposition: "steered" };
      } else if (method === "turn/interrupt")
        result = await command("turn/stop", { expectedTurnId: await this.gateway.controlTurn(threadId, p.turnId) });
      else if (method === "thread/resume")
        result = await command(
          "session/resume",
          { excludeTurns: p.excludeTurns, native: {
            model: p.model, modelProvider: p.modelProvider, serviceTier: p.serviceTier,
            approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer,
            permissions: p.permissions, sandbox: p.sandbox,
          } },
        );
      else if (method === "thread/read" || method === "thread/turns/list" || method === "thread/items/list")
        result = await observeCodexBridgeHistory({ observe: (id, params) => this.observeHistory(id, params) }, threadId, method, p, watchedRead ? archived => {
          if (!watching || subscribers.get(client) !== watching || this.clients.get(client) !== identity || this.closed) return;
          if (archived) this.archiveSubscriptions(threadId);
          else if (watching.mode === "observing") watching.mode = "live";
        } : undefined, !!this.policy.readNativeHistory);
      else if (method === "thread/searchOccurrences") {
        result = await this.gateway.observe(threadId, { view: "occurrences",
          searchTerm: p.searchTerm, limit: p.limit, cursor: p.cursor });
      } else if (method === "thread/fork") {
        const { threadId: _, agentBridge: _agentBridge, workspaceFork: _workspaceFork, ...declared } = p;
        const owned = this.policy.creationTools?.() ?? [];
        const names = new Set(owned.map((tool) => String(tool.name)));
        const native = owned.length
          ? {
              ...declared,
              dynamicTools: [
                ...(Array.isArray(declared.dynamicTools)
                  ? declared.dynamicTools.filter((tool: unknown) => !names.has(String(object(tool).name)))
                  : []),
                ...owned,
              ],
            }
          : declared;
        let creationEnvironment: Awaited<ReturnType<NonNullable<typeof this.policy.prepareEnvironmentCreation>>> | undefined;
        if (this.policy.prepareEnvironmentCreation) {
          try {
            creationEnvironment = await this.policy.prepareEnvironmentCreation(native, context, {
              publicId: threadId,
              ...(this.gateway.nativeThread(threadId) ? { nativeId: this.gateway.nativeThread(threadId)! } : {}),
            });
          } catch {
            throw Object.assign(Error("environment_launch_unavailable"), { kind: "explicit-reject" });
          }
        }
        try {
          result = await this.gateway.command(forkedId!, commandId, "session/fork", {
            sourceThreadId: threadId,
            native,
            ...(creationEnvironment?.delivery ? { environmentLaunch: creationEnvironment.delivery, environmentLaunchRequired: true } : {}),
          });
          const forkedNative = this.gateway.nativeThread(forkedId!);
          if (creationEnvironment?.bind && forkedNative) await creationEnvironment.bind(forkedId!, forkedNative);
          void Promise.resolve(creationEnvironment?.settle("launched")).catch(() => {});
        } catch (error) {
          const rejected = ["explicit-reject", "invalid", "stale-target", "unsupported", "frame-too-large"].includes(String(object(error).kind));
          void Promise.resolve(creationEnvironment?.settle(rejected ? "abandoned" : "launched")).catch(() => {});
          throw error;
        }
      } else if (method === "thread/name/set") {
        result = await command("session/rename", { name: p.name });
        this.notify(threadId, "thread/name/updated", { threadId, threadName: p.name });
      } else if (method === "thread/archive" || method === "thread/unarchive") {
        const archiving = method === "thread/archive";
        result = await this.gateway.command(threadId, commandId, archiving ? "session/archive" : "session/unarchive", {}, undefined, {
          onDurableArchiveNotification() { durableArchiveNotification = true; },
        });
        if (!durableArchiveNotification) {
          this.notify(threadId, archiving ? "thread/archived" : "thread/unarchived", { threadId });
        }
      } else if (method === "thread/delete") {
        result = await this.gateway.command(threadId, commandId, "session/delete", {}, undefined, {
          queueDiscardOrigin: queueDiscardOrigin(context, frame.id),
        });
        this.notify(threadId, "thread/deleted", { threadId });
      } else if (method === "thread/goal/get") result = await command("goal/get", { native: {} });
      else if (method === "thread/goal/set") {
        const { threadId: _, ...native } = p;
        result = await command("goal/set", { native });
        const goal = object(result).goal;
        if (goal !== undefined) this.notify(threadId, "thread/goal/updated", { threadId, goal });
      } else if (method === "thread/goal/clear") {
        result = await command("goal/clear", { native: {} });
        this.notify(threadId, "thread/goal/cleared", { threadId });
      } else if (method === "thread/settings/update") {
        const { threadId: _, ...native } = p;
        result = await command("session/settings", { native });
      }
      // Bridge history reads have no cancellable in-flight work in this Host.
      else if (method === "thread/history/cancel") result = { cancelled: false };
      else if (method.startsWith("thread/queue/")) {
        if (method === "thread/queue/fail" || method === "thread/queue/start-ready" || method === "thread/queue/start-result")
          throw Object.assign(Error("Method unavailable for this bridge thread"), { code: -32601, kind: "explicit-reject" });
        const { threadId: _, ownerHoldReason: _hold, startReceiptId: _startReceipt, ...params } = p;
        const discardOrigin = method === "thread/queue/delete" ? queueDiscardOrigin(context, frame.id) : undefined;
        const guarded = this.policy.queueGuard
          ? await this.policy
              .queueGuard(
                threadId, method, params, discardOrigin ? { ...context, queueDiscardOrigin: discardOrigin } : context,
                async (by) => {
                  const found = object(
                    this.publicTurns(threadId, await this.gateway.queue(threadId, "thread/queue/find", by)),
                  ).queuedSubmission;
                  return found ? (found as BridgeQueueRow) : null;
                },
                // A retained archive can still prove the exact Turn accepted for this Actor input.
                (row) => readQueuedInputCompletion(row, (turnId, cursor) =>
                  this.gateway.observe(threadId, { turnId, cursor, limit: 100, openArchivedHistory: true }),
                ),
              )
              .catch((error: Error & { code?: number }) => {
                throw Object.assign(error, { kind: "explicit-reject" });
              })
          : null;
        // Clients name public turns; the Host queue records native ones.
        if (typeof params.expectedTurnId === "string" && params.expectedTurnId !== "unknown")
          params.expectedTurnId = this.gateway.nativeTurn(threadId, params.expectedTurnId);
        // The Host sends queued input on its own later, so attachments are staged now.
        if (params.input !== undefined) {
          const editing = method === "thread/queue/update";
          // An edit changes the existing item. The queue owns its message ID and author.
          params.input = await prepare(
            params.input,
            !editing && typeof params.clientUserMessageId === "string" ? params.clientUserMessageId : undefined,
            editing ? "queue-edit" : undefined,
          );
        }
        const retryList = method === "thread/queue/retry" && this.policy.executionGit?.holdQueuedDispatch
          ? object(await this.gateway.queue(threadId, "thread/queue/list", {}))
          : undefined;
        const failedRetry = Array.isArray(retryList?.data) && retryList.data.map(object).some((row) =>
          row.id === params.queuedSubmissionId && row.pausedReason === "delivery-failed");
        if (guarded) result = guarded.result;
        else if ((method === "thread/queue/start" || failedRetry) && this.policy.executionGit?.holdQueuedDispatch) {
          result = this.publicTurns(threadId, await this.withEnvironmentQueue(threadId, () => this.dispatchHeldQueue(threadId, params, false, context)));
        } else {
          const startInAccountEnvironment = method === "thread/queue/add"
            && params.ownerHoldReason !== "steer-only" && this.policy.executionGit?.holdQueuedDispatch;
          if (startInAccountEnvironment) await this.admitHeldQueue(threadId, params, context);
          delete params.gitEnvironment;
          delete params.environmentLaunch;
          delete params.environmentLaunchRequired;
          const queued = await this.gateway.queue(threadId, method, params, discardOrigin);
          result = method === "thread/queue/list" ? queued : this.publicTurns(threadId, queued);
          if (startInAccountEnvironment) this.scheduleEnvironmentQueue(threadId);
        }
      } else if (method === "thread/unsubscribe") {
        this.revokeClient(client, threadId);
        result = {};
      } else if (method === "opencraft/steer/status") {
        const { inputIds } = p;
        if (inputIds !== undefined && (!Array.isArray(inputIds) || !inputIds.every((id) => typeof id === "string")))
          throw Object.assign(Error("Invalid input IDs"), { code: -32602 });
        result = await this.gateway.status(threadId, inputIds);
      } else throw Object.assign(Error("Method unavailable for this bridge thread"), { code: -32601 });
      const rawVisible = historyRead ? result : this.gateway.history(forkedId ?? threadId, result);
      const visible = this.policy.topology
        ? projectThreadTopologyResult(method, rawVisible, this.policy.topology)
        : rawVisible;
      // An accepted operation still belongs to the Thread after its sending client disconnects.
      if (!durableArchiveNotification)
        this.catalog.observeResult(method, { ...p, threadId }, visible);
      this.policy.observeIdentityResult?.(method, { ...p, threadId }, visible, context.sender,
        method === "thread/start" || method === "thread/fork" ? context.threadCreator : undefined);
      if (this.clients.get(client) === identity) {
        this.emit(
          {
            id: frame.id,
            ...(acceptedReplay && p.opencraftExecutionAdmission !== undefined ? { [BRIDGE_ACCEPTED_REPLAY]: true } : {}),
            result:
              this.policy.projectHistory && ["thread/read", "thread/resume", "thread/turns/list", "thread/items/list"].includes(method)
                ? this.policy.projectHistory(method, { ...p, threadId }, visible)
                : visible,
          },
          client,
        );
        // The history reply owns its own result. Approval recovery and
        // subscription retirement are independent of that read.
        const ownsWatch = watchedRead && subscribers.get(client) === watching;
        if (this.isLiveSubscriber(threadId, client) && (method === "thread/resume" || ownsWatch))
          void this.restorePendingInteractions(threadId, client, identity, context).catch(() => {});
      }
    };
    if (admission) this.admissionsInFlight++;
    const task = execute().finally(() => {
      if (admission) this.admissionsInFlight--;
    });
    if (optIn || forkedId) this.creations.add(task);
    try {
      await task;
    } catch (cause) {
      const error = cause as Error & { code?: number; kind?: string; commandId?: string; data?: unknown };
      const size = object(error.data);
      const oversizedHistory = error.kind === "frame-too-large" && historyRead;
      const retryableHistory = historyRead && !oversizedHistory && size.retryable === true;
      if (watchedRead && error.code === -32071 && subscribers.get(client) === watching) this.archiveSubscriptions(threadId);
      const rejected = cause instanceof InteractionResponseNotDispatched ||
        ["explicit-reject", "stale-target", "invalid", "unsupported"].includes(error.kind ?? "") ||
        [-32002, -32601, -32602].includes(error.code ?? 0);
      if (this.clients.get(client) === identity)
        this.emit(
          {
            id: frame.id,
            error: {
              code: cause instanceof InteractionFault ? cause.rpcCode : oversizedHistory ? -32072 : error.code ?? -32005,
              message: error.message,
              data: {
                ...(oversizedHistory ? { code: "HISTORY_RESPONSE_TOO_LARGE" } : {}),
                ...(historyRead && !oversizedHistory && typeof size.code === "string" ? { code: size.code } : {}),
                ...(size.code === "BRIDGE_REQUEST_TOO_LARGE" && typeof size.maxBytes === "number"
                  ? { code: size.code, maxBytes: size.maxBytes } : {}),
                ...(error.message === "cliUnavailable" && typeof size.cliStage === "string"
                  && ["source", "previous-lease", "issue", "reservation", "cancelled", "provider", "native-configuration"].includes(size.cliStage)
                  ? { cliStage: size.cliStage } : {}),
                ...(method === "thread/queue/add" && cause instanceof CollaborationQueueRefusal && cause.beforeQueueAdmission
                  ? { code: "ACTOR_QUEUE_AUTHORIZATION_CHANGED" } : {}),
                ...(cause instanceof InteractionFault ? cause.domainData : {}),
                ...(optIn && method === "thread/start" && error.code === -32006 && error.kind === "explicit-reject"
                  && size.creationOutcome === "not-allocated" ? { creationOutcome: "not-allocated",
                    ...(size.creationRejectionCode === "model_catalog_unavailable" ? { creationRejectionCode: size.creationRejectionCode } : {}) } : {}),
                submissionOutcome: oversizedHistory || retryableHistory || rejected ? "rejected" : "unknown",
                retryable: retryableHistory,
                bridgeErrorKind: error.kind ?? (rejected || retryableHistory ? "explicit-reject" : "unknown-outcome"),
                bridgeCommandId: error.commandId,
              },
            },
          },
          client,
        );
    } finally {
      if (watching?.mode === "observing" && subscribers.get(client) === watching) this.revokeClient(client, threadId);
      this.creations.delete(task);
    }
  }
  async close() {
    for (const abort of this.hostTools.values()) abort.abort();
    this.hostTools.clear();
    this.closed = true;
    this.stopStreamState?.();
    this.stopStreamState = undefined;
    if (this.poll) {
      clearInterval(this.poll);
      this.poll = undefined;
    }
    await this.legacy.close();
    await this.gateway.close();
  }
}
