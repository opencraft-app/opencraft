import type { QueueDiscardOrigin } from "@opencraft/appserver-protocol";
import { createHash } from "node:crypto";
import { BRIDGE_ERROR_CODES } from "@opencraft/agent-bridge-protocol";
import {
  dispatchQueuedStart,
  dispatchQueuedSteer,
  reconcileThreadQueue,
  threadQueueRequest,
  QueueRequestError,
  type QueueRequestStore,
  type QueuedSubmission,
} from "@opencraft/thread-queue";
import type { Storage } from "./storage.js";
import { existingSteerInputRefusal, type Receipt } from "./types.js";

/** The Host's view of the shared queue: every operation runs in the storage worker. */
function remoteQueue(storage: Storage): QueueRequestStore<never> {
  const call =
    (method: string) =>
    (...args: unknown[]) =>
      storage.call("queue", { method, args });
  const methods = [
    "listPage",
    "listReconciliation",
    "find",
    "findByClientId",
    "firstAwaitingAdmission",
    "firstDispatchable",
    "pause",
    "claim",
    "settle",
    "resumeRequestedRetry",
    "recordInput",
    "finishTurn",
    "receipt",
    "add",
    "update",
    "delete",
    "reorder",
    "requestRetry",
    "discardUnknown",
  ] as const;
  return Object.fromEntries(methods.map((method) => [method, call(method)])) as unknown as QueueRequestStore<never>;
}

export interface HostQueuePort {
  /** Admit a command through the Host's normal custody and wait for its settlement. */
  command(
    serverId: string,
    threadId: string,
    commandId: string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<Receipt>;
  history(serverId: string, threadId: string, params: Record<string, unknown>): Promise<unknown>;
  canReconcile(route: string): Promise<boolean>;
  /** Bind a route's session again after a Host restart; settles turns that ended unobserved. */
  recover(route: string): Promise<void>;
  isIdle(route: string): Promise<boolean>;
  /** Whether the route's generation can be started without explicit recovery. */
  dispatchable(route: string): Promise<boolean>;
  outboxWritten?(high?: number): void;
}

type HistoryTurn = { id?: string; status?: unknown; items?: unknown };
type HistoryItem = { type?: unknown; clientId?: unknown };
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const turns = (thread: Record<string, unknown>): HistoryTurn[] =>
  Array.isArray(thread.turns) ? (thread.turns as HistoryTurn[]) : [];
const PAUSED = ["delivery-rejected", "delivery-failed", "server-dispatch"];
type PreparedLaunch = {
  gitEnvironment?: Record<string, string>;
  environmentLaunch?: Record<string, unknown>;
  /** `null` clears a previously installed session MCP instead of reusing it. */
  sessionMcp?: Record<string, unknown> | null;
  permissions?: Record<string, unknown>;
};
type StagedStart = {
  readonly result: Promise<unknown>;
  settledAt?: number;
};
const startReceiptKey = (route: string, id: unknown) => JSON.stringify([route, id]);
const STAGED_START_RETENTION_MS = 120_000;
const STAGED_START_LIMIT = 1024;
/** Dispatch and recovery must address the same durable receipt for a queue attempt. */
export function queuedCommandId(
  kind: "start" | "steer",
  route: string,
  row: QueuedSubmission<never>,
  revision = row.delivery?.revision ?? 0,
): string {
  return `queue-${kind}:${createHash("sha256")
    .update(JSON.stringify([route, row.clientUserMessageId, row.targetTurnId, revision]))
    .digest("hex")}`;
}

export function queuedTurnAcknowledgement(response: unknown, expectedTurnId?: string) {
  const result = object(object(response).result);
  const turnId = object(result.turn).id ?? result.turnId;
  if (typeof turnId !== "string" || !turnId || (expectedTurnId !== undefined && turnId !== expectedTurnId))
    return null;
  return { turnId, response: result };
}

/**
 * Queued follow-up input for bridge Threads. Lives in the Engine Host so the
 * next input is sent when a turn ends even while no gateway is attached.
 * Sending goes through the Host's ordinary command custody with a command ID
 * derived from the queued input, so a restart never sends it twice.
 */
export class HostQueue {
  private readonly store: QueueRequestStore<never>;
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly listScopes = new Map<string, Set<string | null>>();
  private closed = false;
  private readonly prepared = new Map<string, PreparedLaunch>();
  private readonly stagedStarts = new Map<string, StagedStart>();
  private readonly stagingRoutes = new Set<string>();
  constructor(
    private readonly storage: Storage,
    private readonly port: HostQueuePort,
    private readonly log: (event: Record<string, unknown>) => void = () => {},
  ) {
    this.store = remoteQueue(storage);
  }
  close(): void {
    this.closed = true;
    this.stagedStarts.clear();
    this.stagingRoutes.clear();
  }

  private exclusive<T>(route: string, work: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(route) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(work);
    this.chains.set(route, next);
    void next
      .finally(() => {
        if (this.chains.get(route) === next) this.chains.delete(route);
      })
      .catch(() => {});
    return next;
  }
  private changed(route: string): void {
    void this.storage
      .call<{ high?: number }>("queueChanged", { route })
      .then((result) => this.port.outboxWritten?.(result?.high), () => {});
  }
  private parts(route: string): [string, string] {
    const [serverId, threadId] = JSON.parse(route) as [string, string];
    return [serverId, threadId];
  }
  private async readHistoryEvidence(route: string) {
    const [serverId, threadId] = this.parts(route);
    const metadata = object(await this.port.history(serverId, threadId, { view: "thread", includeTurns: false }));
    const turnOutcomes = new Map<string, { status?: unknown }>();
    const inputTurns = new Map<string, Set<string | undefined>>();
    const consume = (batch: ReturnType<typeof turns>) => { for (const turn of batch) {
      if (typeof turn?.id === "string" && !turnOutcomes.has(turn.id))
        turnOutcomes.set(turn.id, { status: turn.status });
      if (!Array.isArray(turn?.items)) continue;
      for (const item of turn.items as HistoryItem[]) {
        if (item?.type !== "userMessage" || typeof item.clientId !== "string") continue;
        let targets = inputTurns.get(item.clientId);
        if (!targets) {
          targets = new Set();
          inputTurns.set(item.clientId, targets);
        }
        targets.add(turn.id);
      }
    }
    };
    if (metadata.boundedHistoryVersion === 1 || object(metadata.thread).historyMode === "paginated") {
      const seen = new Set<string>(); let cursor: string | null = null; const deadline = Date.now() + 30_000;
      do {
        if (Date.now() >= deadline) throw Error("Queue history evidence deadline expired");
        const page = object(await this.port.history(serverId, threadId, { cursor, limit: 100, itemsView: "presentation", sortDirection: "desc" }));
        if (!Array.isArray(page.data)) throw Error("Invalid queue history page");
        consume(page.data as ReturnType<typeof turns>);
        cursor = page.nextCursor as string | null;
        if (cursor !== null && (typeof cursor !== "string" || seen.has(cursor))) throw Error("Queue history cursor did not advance");
        if (cursor !== null) seen.add(cursor);
      } while (cursor !== null);
    } else if (turns(object(metadata.thread)).length) {
      consume(turns(object(metadata.thread)));
    } else {
      const reply = object(await this.port.history(serverId, threadId, { view: "thread", includeTurns: true }));
      consume(turns(object(reply.thread)));
    }
    return {
      hasInput: (clientId: string, target: string | null) => {
        const targets = inputTurns.get(clientId);
        return target === null ? targets !== undefined : targets?.has(target) === true;
      },
      turnOutcomes,
    };
  }
  private async reconcile(route: string, receiptTurnIds?: readonly string[]): Promise<void> {
    if (!(await this.port.canReconcile(route))) return;
    let evidence: ReturnType<HostQueue["readHistoryEvidence"]> | undefined;
    const read = () => (evidence ??= this.readHistoryEvidence(route));
    return reconcileThreadQueue(
      this.store,
      route,
      {
        historyHasInput: async (clientId, target) => (await read()).hasInput(clientId, target),
        isIdle: async () => {
          const idle = await this.port.isIdle(route);
          // Retry and terminal proof must observe history after the idle check.
          if (idle) evidence = undefined;
          return idle;
        },
        findTurn: async (target) => (await read()).turnOutcomes.get(target),
        changed: () => this.changed(route),
      },
      receiptTurnIds,
    );
  }
  private scheduleReconciliation(route: string, receiptTurnIds: readonly string[] | undefined): void {
    if (this.closed) return;
    const scope = receiptTurnIds && [...new Set(receiptTurnIds)].sort();
    const key = scope ? JSON.stringify(scope) : null;
    let scopes = this.listScopes.get(route);
    if (!scopes) {
      scopes = new Set();
      this.listScopes.set(route, scopes);
    }
    if (scopes.has(key) || scopes.has(null)) return;
    scopes.add(key);
    const pending = scopes;
    void this.exclusive(route, async () => {
      if (!this.closed) await this.reconcile(route, scope);
    }).catch(error => {
      this.log({ event: "queue-reconciliation-failed", reason: error instanceof Error ? error.message : "unknown" });
    }).finally(() => {
      pending.delete(key);
      if (pending.size === 0) this.listScopes.delete(route);
    });
  }
  private port_(route: string, kind: "start" | "steer", expectedTurnId?: string) {
    const [serverId, threadId] = this.parts(route);
    return {
      refuse: (message: string): never => {
        throw new QueueRequestError(-32600, message);
      },
      prepare: async (row: QueuedSubmission<never>) => {
        const key = `${route}:${row.clientUserMessageId}`;
        const prepared = this.prepared.get(key);
        this.prepared.delete(key);
        return prepared;
      },
      send: async (row: QueuedSubmission<never>, prepared?: PreparedLaunch) => {
        const params =
          kind === "start"
            ? {
                native: {
                  input: row.input,
                  clientUserMessageId: row.clientUserMessageId,
                  ...(prepared?.permissions ?? {}),
                },
                ...(prepared?.gitEnvironment ? { gitEnvironment: prepared.gitEnvironment } : {}),
                ...(prepared?.environmentLaunch
                  ? { environmentLaunch: prepared.environmentLaunch, environmentLaunchRequired: true }
                  : {}),
                ...(prepared && Object.hasOwn(prepared, "sessionMcp") ? { sessionMcp: prepared.sessionMcp } : {}),
              }
            : {
                inputId: row.clientUserMessageId,
                clientRequestId: row.clientUserMessageId,
                expectedTurnId,
                input: row.input,
              };
        const receipt = await this.port.command(
          serverId,
          threadId,
          queuedCommandId(kind, route, row),
          kind === "start" ? "turn/start" : "turn/steer",
          params,
        );
        const response = object(receipt.response);
        if (kind === "start" && receipt.state === "rejected")
          throw Object.assign(new QueueRequestError(-32600, "Queued delivery was not accepted"), {
            settlement: "rejected-delivery",
          });
        if (receipt.state !== "accepted") {
          const error = object(response.error);
          if (kind === "steer" && existingSteerInputRefusal(receipt.response))
            throw Object.assign(Error(String(error.message)), {
              code: BRIDGE_ERROR_CODES.unknownOutcome, kind: "unknown-outcome",
            });
          throw Object.assign(Error(String(error.message ?? "Queued delivery was not accepted")), {
            code: error.code,
            kind: error.kind,
            settlement: receipt.state === "rejected" ? "rejected-delivery" : receipt.state,
          });
        }
        const acknowledgement = queuedTurnAcknowledgement(response, expectedTurnId);
        if (!acknowledgement)
          throw Object.assign(Error("Invalid native acknowledgement"), { settlement: "unknown" });
        return acknowledgement;
      },
      failed: (error: unknown) => {
        const settlement = object(error).settlement;
        if (settlement === "rejected-delivery")
          return { state: "rejected" as const, reason: null, after: () => this.schedule(route) };
        // Local admission refused before there was a command to dispatch.
        if (settlement === "rejected")
          return { state: "queued" as const, reason: "delivery-failed" };
        return { state: "unknown" as const, reason: "steer-delivery-unconfirmed" };
      },
      changed: () => this.changed(route),
    };
  }

  /** Send the queue head when the Thread is idle. Never sends anything whose outcome is unknown. */
  schedule(route: string): void {
    if (this.closed) return;
    void this.exclusive(route, async () => {
      if (this.closed || !(await this.port.dispatchable(route))) return;
      const pending = await this.storage.call<string[]>("queue", { method: "pendingThreads", args: [route] });
      if (pending.length === 0) return;
      // A refused recovery (for example a turn still running natively) is retried on the next trigger.
      try {
        await this.port.recover(route);
      } catch {
        return;
      }
      await this.reconcile(route, []);
      const head = await this.store.firstDispatchable(route);
      if (!head || head.state !== "queued" || PAUSED.includes(head.pausedReason ?? "")) return;
      if (!(await this.port.isIdle(route))) return;
      await dispatchQueuedStart(this.store, route, head.id, this.port_(route, "start"));
    }).catch((error) =>
      this.log({ event: "queue-dispatch-failed", reason: error instanceof Error ? error.message : "unknown" }),
    );
  }
  /** A turn ended natively: record its first terminal outcome and move the queue. */
  async turnClosed(route: string, nativeTurnId: string, status: string): Promise<void> {
    if (await this.store.finishTurn(route, nativeTurnId, status)) this.changed(route);
    this.schedule(route);
  }
  async resume(): Promise<void> {
    for (const route of await this.storage.call<string[]>("queue", { method: "pendingThreads", args: [] })) {
      this.schedule(route);
      const head = await this.store.firstDispatchable(route);
      if (head?.pausedReason === "server-dispatch") this.changed(route);
    }
  }
  async request(route: string, method: string, params: Record<string, unknown>, discardOrigin?: QueueDiscardOrigin): Promise<unknown> {
    if (method === "thread/queue/start-result") {
      const attempt = this.stagedStarts.get(startReceiptKey(route, params.startReceiptId));
      if (!attempt) return { state: "missing" };
      if (attempt.settledAt === undefined) return { state: "pending" };
      try {
        return { state: "accepted", result: await attempt.result };
      } catch (error) {
        const { code, kind, data } = object(error);
        return typeof code === "number" && typeof kind === "string" && error instanceof Error
          ? { state: "refused", error: { code, kind, data, message: error.message } }
          : { state: "unknown" };
      }
    }
    if (method === "thread/queue/start-ready") {
      // Read the Host's custody before the Gateway reserves an execution.
      // Do not queue behind history reconciliation: a busy Thread needs no preparation.
      return {
        ready: await this.port.isIdle(route) && !this.stagingRoutes.has(route),
        retainsStartReceipts: true,
      };
    }
    if (method === "thread/queue/start" && params.startReceiptId !== undefined) {
      const { startReceiptId, ...staged } = params;
      if (typeof startReceiptId !== "string" || !/^[0-9a-f-]{36}$/u.test(startReceiptId) ||
          !object(staged.environmentLaunch).key)
        throw new QueueRequestError(-32602, "Invalid queue start receipt");
      const key = startReceiptKey(route, startReceiptId);
      const previous = this.stagedStarts.get(key);
      if (previous) return previous.result;
      if (this.stagingRoutes.has(route))
        throw new QueueRequestError(-32600, "Queued message is already being dispatched");
      const now = Date.now();
      for (const [key, value] of this.stagedStarts)
        if (value.settledAt !== undefined && value.settledAt + STAGED_START_RETENTION_MS < now)
          this.stagedStarts.delete(key);
      if (this.stagedStarts.size >= STAGED_START_LIMIT)
        throw new QueueRequestError(-32600, "Queue start receipts are busy");
      // Keep the exact operation independent of the HTTP caller. A readback
      // joins this promise; it never reclaims or dispatches the queue row.
      const result = Promise.resolve().then(() => this.request(route, method, staged));
      const attempt: StagedStart = { result };
      this.stagedStarts.set(key, attempt);
      this.stagingRoutes.add(route);
      const settled = () => {
        attempt.settledAt = Date.now();
        this.stagingRoutes.delete(route);
      };
      void result.then(settled, settled);
      return result;
    }
    if (method === "thread/queue/fail") {
      const id = typeof params.queuedSubmissionId === "string" ? params.queuedSubmissionId : "";
      const row = id ? await this.store.find(route, id) : null;
      if (!row || row.pausedReason !== "server-dispatch" || !this.store.pause
        || !(await this.store.pause(route, row.id, "delivery-failed")))
        throw new QueueRequestError(-32600, "Queued message is unavailable");
      this.prepared.delete(`${route}:${row.clientUserMessageId}`);
      this.changed(route);
      return { failed: true };
    }
    const { gitEnvironment, environmentLaunch, sessionMcp, permissions, ...forwarded } = params;
    const staged = gitEnvironment !== undefined || environmentLaunch !== undefined || sessionMcp !== undefined || permissions !== undefined;
    let preparedKey: string | undefined;
    if (staged && method === "thread/queue/start") {
      // Recheck after Gateway staging. The shared dispatch still checks again
      // under the route's exclusive queue operation before sending.
      if (!(await this.port.isIdle(route))) throw new QueueRequestError(-32600, "Thread is not idle");
      const id = typeof forwarded.queuedSubmissionId === "string" ? forwarded.queuedSubmissionId : "";
      const row = id ? await this.store.find(route, id) : await this.store.firstAwaitingAdmission(route);
      if (row) {
        const prepared: PreparedLaunch = {};
        if (gitEnvironment && typeof gitEnvironment === "object" && !Array.isArray(gitEnvironment))
          prepared.gitEnvironment = gitEnvironment as Record<string, string>;
        if (environmentLaunch && typeof environmentLaunch === "object" && !Array.isArray(environmentLaunch))
          prepared.environmentLaunch = environmentLaunch as Record<string, unknown>;
        if (sessionMcp === null || (sessionMcp && typeof sessionMcp === "object" && !Array.isArray(sessionMcp)))
          prepared.sessionMcp = sessionMcp as Record<string, unknown> | null;
        if (permissions && typeof permissions === "object" && !Array.isArray(permissions))
          prepared.permissions = permissions as Record<string, unknown>;
        preparedKey = `${route}:${row.clientUserMessageId}`;
        this.prepared.set(preparedKey, prepared);
      }
    }
    try {
      const store: QueueRequestStore<never> = discardOrigin ? {
        ...this.store,
        delete: (threadId, id) => this.storage.call<boolean>("queue", { method: "delete", args: [threadId, id, discardOrigin] }),
        discardUnknown: (threadId, id, target) => this.storage.call<boolean>("queue", { method: "discardUnknown", args: [threadId, id, target, discardOrigin] }),
      } : this.store;
      return await threadQueueRequest(store, route, method, forwarded, {
      isIdle: () => this.port.isIdle(route),
      historyHasInput: async (clientId, target) => (await this.readHistoryEvidence(route)).hasInput(clientId, target),
      reconcile: (receiptTurnIds) => this.reconcile(route, receiptTurnIds),
      scheduleReconciliation: (receiptTurnIds) => this.scheduleReconciliation(route, receiptTurnIds),
      dispatchStart: (id) => dispatchQueuedStart(this.store, route, id, this.port_(route, "start")),
      dispatchSteer: (id, expectedTurnId) =>
        dispatchQueuedSteer(this.store, route, id, expectedTurnId, this.port_(route, "steer", expectedTurnId), () =>
          this.reconcile(route, []),
        ),
      exclusive: (work) => this.exclusive(route, work),
      changed: () => this.changed(route),
      schedule: () => this.schedule(route),
    });
    } catch (error) {
      if (preparedKey) this.prepared.delete(preparedKey);
      throw error;
    }
  }
}
