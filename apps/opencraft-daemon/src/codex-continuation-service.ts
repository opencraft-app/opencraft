import { randomUUID } from "node:crypto";
import {
  codexProviderFailure,
  InterruptedTurnRecovery,
  pooledRetryAt,
  ProviderTurnRetry,
  RecoveryNotSubmitted,
  type ProviderFailure,
} from "@opencraft/host-recovery";
import { TURN_RECOVERY_EXTENSION } from "@opencraft/appserver-protocol";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";
import { codexClearedPermissionStart, codexInitiatorPermissionSelection } from "./codex-permission-start.js";
import type { CodexHostService, CodexHostServiceClients } from "./codex-host-services.js";

type Value = Record<string, unknown>;
const object = (value: unknown): Value =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Value) : {};
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Client inputs and stops that take a Thread out of the Host's hands, as the local Host treated them. */
const USER_MUTATIONS = new Set([
  "turn/start",
  "turn/steer",
  "turn/interrupt",
  "thread/archive",
  "thread/delete",
  "thread/goal/set",
  "thread/goal/clear",
  "thread/settings/update",
  "thread/queue/add",
  "thread/queue/steer",
  "thread/queue/start",
  "thread/queue/retry",
]);

export interface CodexContinuationOptions {
  /** The Codex data directory: the same durable records the local Host kept, so they carry over. */
  readonly directory: string;
  readonly clients: CodexHostServiceClients;
  /** False while maintenance pauses new Codex work. */
  readonly admissionOpen: () => boolean;
  readonly maintenanceReserves?: (threadId: string, turnId: string) => Promise<boolean>;
  /** Routing facts of the account pool, for when a rate-limited Thread may run again. */
  readonly accounts?: () => Promise<unknown>;
  /** Optional native reader + identity map to rediscover active goals across Host restarts. */
  readonly native?: { request(method: string, params: Value): Promise<unknown> };
  readonly identities?: { toPublic(nativeId: string): string | undefined };
  /**
   * When account environment delivery is on, continuation must run as the
   * interrupted Turn's initiator. `null` means that Turn had no Human principal.
   * Throw `{ permanent: true }` to refuse; any other throw is retried.
   */
  readonly executionContext?: {
    forTurn(threadId: string, turnId: string): Promise<TransportSubmissionContext | null>;
  };
}

export interface CodexContinuationService extends CodexHostService {
  counts(): { capacityRetries: number; activeGoals: number };
  snapshot(threadId: string): ReturnType<InterruptedTurnRecovery["snapshot"]>;
}

/**
 * Host duties that continue a Thread by themselves, for every Thread on the
 * provider bridge: a turn interrupted by a restart is continued, a turn failed
 * by provider capacity is retried when capacity returns, and an active goal is
 * resumed after a clean turn. Each acts through Thread routing as the Host's
 * own client, so the bridge's admission, queue and ledger apply as to anyone.
 */
export function codexContinuationService(options: CodexContinuationOptions): CodexContinuationService {
  const { clients } = options;
  const order = new Map<string, Promise<unknown>>();
  const serialize = <T>(threadId: string, work: () => Promise<T>): Promise<T> => {
    const next = (order.get(threadId) ?? Promise.resolve()).catch(() => undefined).then(work);
    order.set(threadId, next);
    void next.finally(() => order.get(threadId) === next && order.delete(threadId)).catch(() => undefined);
    return next;
  };
  const request = (method: string, params: Value, context?: TransportSubmissionContext) =>
    clients.request(method, params, undefined, context);
  const permanent = (error: unknown) => object(error).permanent === true;
  const thread = async (threadId: string) =>
    object(object(await request("thread/read", { threadId, includeTurns: false })).thread);
  const idle = (value: Value) => ["idle", "notLoaded", undefined].includes(object(value.status).type as string);
  const handledThread = (value: Value) =>
    value.ephemeral === true || value.archived === true || value.canAcceptDirectInput === false;
  /** Input someone queued runs instead of a continuation. */
  const queued = async (threadId: string) => {
    const list = object(await request("thread/queue/list", { threadId }));
    return (
      (Array.isArray(list.data) && list.data.length > 0) || (Array.isArray(list.steering) && list.steering.length > 0)
    );
  };
  const latestTurn = async (threadId: string) => {
    const page = object(
      await request("thread/turns/list", { threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded" }),
    );
    return object(Array.isArray(page.data) ? page.data[0] : null);
  };
  /** A continuation is an empty start: native Codex continues where the Thread stopped. */
  const continueThread = async (threadId: string, priorTurnId: string, inputId: string, admit: () => boolean) => {
    let context: TransportSubmissionContext | undefined;
    if (options.executionContext) {
      try {
        context = (await options.executionContext.forTurn(threadId, priorTurnId)) ?? undefined;
      } catch (error) {
        if (permanent(error)) {
          recovery.handled(threadId, "execution_fault");
          retry.handled(threadId);
          return null;
        }
        throw new RecoveryNotSubmitted();
      }
      if (!context) {
        recovery.handled(threadId, "execution_fault");
        retry.handled(threadId);
        return null;
      }
    }
    if (!admit()) return null;
    try {
      const selection = codexInitiatorPermissionSelection(context);
      const result = object(await request("turn/start", {
        threadId, input: [], clientUserMessageId: inputId,
        ...(selection ? { permissions: selection } : codexClearedPermissionStart()),
      }, context));
      return text(object(result.turn).id) || null;
    } catch (error) {
      if (object(object(error).data).submissionOutcome === "rejected") throw new RecoveryNotSubmitted();
      throw error;
    }
  };
  const retryAt = async (failure: ProviderFailure) => {
    if (failure.kind !== "rate-limit") return failure;
    try {
      return { ...failure, retryAt: pooledRetryAt(await options.accounts?.(), Date.now()) };
    } catch {
      return failure;
    }
  };

  const activeGoals = new Set<string>();
  const goalTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let closed = false;
  const cancelGoalTimer = (threadId: string) => {
    const timer = goalTimers.get(threadId);
    if (!timer) return;
    clearTimeout(timer);
    goalTimers.delete(threadId);
  };
  const notifyRecovery = (threadId: string) =>
    clients.broadcast("opencraft/turn-recovery/updated", {
      threadId,
      recovery: retry.notice(threadId) ?? recovery.notice(threadId) ?? null,
    });

  const recovery = new InterruptedTurnRecovery(
    options.directory,
    {
      serialize,
      inspect: async (turn) => {
        if (await options.maintenanceReserves?.(turn.threadId, turn.turnId)) return "handled";
        const current = await thread(turn.threadId);
        if (handledThread(current)) return "handled";
        if (!idle(current)) return "live";
        if (await queued(turn.threadId)) return "handled";
        const goal = object(object(await request("thread/goal/get", { threadId: turn.threadId })).goal);
        if (goal.status === "active") {
          activeGoals.add(turn.threadId);
          resumeGoal(turn.threadId);
          return "handled";
        }
        const latest = await latestTurn(turn.threadId);
        if (!latest.id) return "unknown";
        if (latest.id !== turn.turnId) return "handled";
        if (latest.status === "completed" || latest.status === "failed") return "finished";
        return latest.status === "interrupted" || latest.status === "inProgress" ? "lost" : "unknown";
      },
      continue: (turn, current, admit) =>
        current() ? continueThread(turn.threadId, turn.turnId, turn.inputId!, admit) : Promise.resolve(null),
      changed: (threadId) => notifyRecovery(threadId),
    },
    500,
    options.admissionOpen,
  );
  const retry = new ProviderTurnRetry(
    options.directory,
    {
      serialize,
      inspect: async (turn) => {
        if (await queued(turn.threadId)) return "handled";
        const current = await thread(turn.threadId);
        if (handledThread(current)) return "handled";
        if (!idle(current)) return "live";
        const latest = await latestTurn(turn.threadId);
        if (!latest.id) return "unknown";
        if (latest.id !== turn.turnId) return "handled";
        if (latest.status === "completed") return "finished";
        if (latest.status !== "failed") return "unknown";
        // The receipt's classification belongs to this exact failed turn; a running successor has none.
        const failure = await retryAt(
          Object.hasOwn(latest, "error") && latest.error
            ? codexProviderFailure(latest.error)
            : turn.state === "running"
              ? { kind: "permanent" }
              : turn.failure,
        );
        if (failure.kind === "permanent" || (failure.kind === "rate-limit" && failure.retryAt === undefined))
          return "handled";
        return { failure };
      },
      continue: (turn, current, admit) =>
        current() ? continueThread(turn.threadId, turn.turnId, turn.inputId!, admit) : Promise.resolve(null),
      changed: (threadId) => notifyRecovery(threadId),
    },
    Date.now,
    Math.random,
    options.admissionOpen,
  );

  /** Goal continuation belongs to the Host, not to a window: after a clean turn an active goal runs on. */
  function resumeGoal(threadId: string, turnId?: string): void {
    if (closed || !activeGoals.has(threadId) || goalTimers.has(threadId)) return;
    const timer = setTimeout(() => {
      goalTimers.delete(threadId);
      if (closed) return;
      void serialize(threadId, async () => {
        if (closed || !options.admissionOpen() || recovery.snapshot(threadId)?.handledReason === "execution_fault") return;
        if (!activeGoals.has(threadId) || (await queued(threadId)) || !idle(await thread(threadId))) return;
        const prior = turnId || text((await latestTurn(threadId)).id);
        if (prior && await options.maintenanceReserves?.(threadId, prior)) return;
        const goal = object(object(await request("thread/goal/get", { threadId })).goal);
        if (goal.status !== "active") {
          activeGoals.delete(threadId);
          return;
        }
        if (options.executionContext) {
          if (!prior) return;
          try {
            const context = await options.executionContext.forTurn(threadId, prior);
            if (!context) {
              activeGoals.delete(threadId);
              return;
            }
            const selection = codexInitiatorPermissionSelection(context);
            await request("turn/start", {
              threadId, input: [], clientUserMessageId: `goal-continuation:${randomUUID()}`,
              ...(selection ? { permissions: selection } : codexClearedPermissionStart()),
            }, context);
            return;
          } catch (error) {
            if (permanent(error)) activeGoals.delete(threadId);
            return;
          }
        }
        await request("thread/goal/set", { threadId, status: "active" });
      }).catch((error) =>
        console.warn(
          "[codex-host-services]",
          JSON.stringify({
            event: "goal-continuation-failed",
            reason: error instanceof Error ? error.message : "unknown",
          }),
        ),
      );
    }, 150);
    timer.unref?.();
    goalTimers.set(threadId, timer);
  }
  const noteGoal = (threadId: string, goal: unknown) => {
    if (!threadId) return;
    if (object(goal).status === "active") activeGoals.add(threadId);
    else {
      activeGoals.delete(threadId);
      cancelGoalTimer(threadId);
    }
  };

  async function discoverActiveGoals(): Promise<void> {
    if (!options.native) return;
    let cursor: string | null = null;
    for (let page = 0; page < 100 && !closed; page++) {
      const response = object(
        await options.native.request("thread/list", {
          limit: 100,
          useStateDbOnly: true,
          ...(cursor ? { cursor } : {}),
        }),
      );
      if (!Array.isArray(response.data)) return;
      for (const entry of response.data) {
        if (closed) return;
        const nativeId = text(object(entry).id);
        const threadId = options.identities?.toPublic(nativeId) ?? nativeId;
        if (!threadId) continue;
        const result = object(await request("thread/goal/get", { threadId }).catch(() => null));
        noteGoal(threadId, result.goal);
        if (activeGoals.has(threadId)) resumeGoal(threadId);
      }
      if (response.nextCursor == null) return;
      if (typeof response.nextCursor !== "string" || response.nextCursor === cursor) return;
      cursor = response.nextCursor;
    }
  }

  // Durable rows from before a restart (or left by the local Host) continue once routing answers.
  recovery.wake();
  retry.wake(1000);
  if (options.native) void discoverActiveGoals().catch(() => {});

  return {
    handles: (method) => method === "opencraft/turn-recovery/read",
    request: (_method, raw) => {
      const threadId = text(object(raw).threadId);
      return { recovery: retry.notice(threadId) ?? recovery.notice(threadId) ?? null };
    },
    capabilities: () => ({ [TURN_RECOVERY_EXTENSION]: { version: 1 }, "opencraft/capacity-retry": { version: 1 } }),
    storage: () => [
      { name: "interrupted-turn-recovery", outcome: recovery.outcome },
      { name: "provider-turn-retry", outcome: retry.outcome },
    ],
    beforeRoute: (method, params) => {
      const threadId = text(params.threadId);
      if (!threadId || !USER_MUTATIONS.has(method)) return;
      cancelGoalTimer(threadId);
      if (
        method === "thread/goal/clear" ||
        method === "thread/archive" ||
        method === "thread/delete" ||
        (method === "thread/goal/set" && params.status !== "active")
      ) {
        activeGoals.delete(threadId);
      }
      recovery.handled(threadId, method === "turn/interrupt" ? "user_stop" : "user_input");
      retry.handled(threadId);
    },
    observe: (method, params, result) => {
      if (method === "thread/goal/set" || method === "thread/goal/get")
        noteGoal(text(params.threadId), object(result).goal);
    },
    notification: (method, params) => {
      const threadId = text(params.threadId),
        turn = object(params.turn),
        turnId = text(turn.id);
      if (!threadId) return;
      if (method === "turn/started" && turnId) {
        cancelGoalTimer(threadId);
        recovery.started(threadId, turnId);
        retry.started(threadId, turnId);
      } else if (method === "provider/recovery" && params.kind === "restartRecommended") {
        recovery.lost(threadId);
        recovery.wake();
      } else if (method === "turn/completed" && turnId) {
        if (turn.status === "interrupted") {
          // A stop someone asked for was marked handled first; otherwise the execution was lost.
          if (recovery.snapshot(threadId)?.turnId === turnId) {
            recovery.lost(threadId);
            recovery.wake();
          }
          return;
        }
        recovery.finished(threadId, turnId);
        retry.finished(threadId, turnId);
        if (turn.status === "failed" || turn.error)
          void retryAt(codexProviderFailure(object(turn.error))).then((failure) =>
            retry.failed(threadId, turnId, failure),
          );
        else resumeGoal(threadId, turnId);
      } else if (method === "thread/goal/updated") noteGoal(threadId, params.goal);
      else if (method === "thread/goal/cleared") noteGoal(threadId, null);
      else if (method === "thread/archived" || method === "thread/deleted") {
        noteGoal(threadId, null);
        recovery.handled(threadId);
        retry.handled(threadId);
      }
    },
    counts: () => ({ capacityRetries: retry.pendingThreadIds().length, activeGoals: activeGoals.size }),
    snapshot: (threadId: string) => recovery.snapshot(threadId),
    close: async () => {
      closed = true;
      for (const timer of goalTimers.values()) clearTimeout(timer);
      goalTimers.clear();
      await Promise.all([recovery.close(), retry.close()]);
    },
  };
}
