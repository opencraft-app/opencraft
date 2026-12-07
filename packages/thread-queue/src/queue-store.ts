import { randomUUID } from "node:crypto";
import type { SqlDatabase } from "@opencraft/sql";
import { inputExecutionEnded, type InputDeliveryReceipt } from "@opencraft/appserver-protocol";
import { InputDeliveryStore } from "./delivery-store.js";

export type QueueInitialHold = "server-dispatch" | "steer-only";
export type QueueState = "queued" | "dispatching" | "steering" | "unknown" | "delivered" | "discarded" | "closed";

export interface QueuedSubmission<S> {
  readonly id: string;
  readonly threadId: string;
  readonly clientUserMessageId: string;
  readonly input: readonly unknown[];
  readonly position: number;
  readonly createdAt: number;
  readonly state: QueueState;
  readonly targetTurnId: string | null;
  readonly pausedReason: string | null;
  readonly executionSubmission: S | null;
  readonly delivery?: InputDeliveryReceipt;
}

export interface QueueListPage<S> {
  readonly queued: readonly QueuedSubmission<S>[];
  readonly receipts?: readonly QueuedSubmission<S>[];
  readonly nextCursor: number | null;
}

export type QueueDelivery = Pick<QueuedSubmission<never>,
  "id" | "threadId" | "clientUserMessageId" | "state" | "targetTurnId" | "pausedReason" | "delivery">;

/** What an engine attaches to queued inputs, and which inputs their owner reconciles. */
export interface ThreadQueueOptions<S> {
  /** Convert inputs left mid-dispatch by a previous process to unknown. Default true. */
  readonly recoverPending?: boolean;
  /**
   * Record per-input submission metadata inside the add transaction. `existing` is
   * the earlier row when the same client message is queued again.
   */
  readonly capture?: (
    threadId: string,
    clientId: string,
    submission: S | undefined,
    existing: QueuedSubmission<S> | null,
  ) => void;
  /** Read the metadata `capture` recorded. */
  readonly submission?: (threadId: string, clientId: string) => S | null;
  /**
   * Client message IDs starting with this prefix belong to an owner that
   * reconciles their unknown outcome itself; users cannot retry them and they
   * block reordering while unsettled.
   */
  readonly ownerReconciledPrefix?: string;
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Invalid ${label}`);
  return value;
}

function parseInput(value: unknown): readonly unknown[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((item) => item === null || typeof item !== "object" || Array.isArray(item))
  ) {
    throw new Error("Queued input must be a nonempty array of user input objects");
  }
  return value;
}

/**
 * Durable per-thread input queue with delivery receipts, over the SQL port. The
 * database owner creates `opencraft_host_queue`, `opencraft_input_delivery` and
 * `opencraft_turn_delivery`; this class only reads and writes them and never
 * migrates or closes the connection it borrows.
 */
export class ThreadQueueStore<S = never> {
  readonly deliveries: InputDeliveryStore;
  private readonly owned: string;
  private readonly prefix: string | undefined;

  constructor(
    protected readonly db: SqlDatabase,
    private readonly options: ThreadQueueOptions<S> = {},
  ) {
    const prefix = options.ownerReconciledPrefix;
    // Interpolated into LIKE: letters, digits and separators only, never wildcards.
    if (prefix !== undefined && !/^[A-Za-z0-9.:-]+$/u.test(prefix)) throw new Error("Invalid owner-reconciled prefix");
    this.prefix = prefix;
    this.owned = prefix === undefined ? "0" : `client_id LIKE '${prefix}%'`;
    this.deliveries = new InputDeliveryStore(db);
    if (options.recoverPending !== false)
      this.atomic(() => {
        for (const row of db
          .prepare("SELECT thread_id,client_id FROM opencraft_host_queue WHERE state='dispatching'")
          .all())
          this.deliveries.admission(String(row.thread_id), String(row.client_id), "unknown");
        db.prepare(
          "UPDATE opencraft_host_queue SET state='unknown', paused_reason='steer-delivery-unconfirmed', updated_at_ms=? WHERE state='dispatching'",
        ).run(Date.now());
      });
  }

  private ownerReconciled(clientId: string): boolean {
    return this.prefix !== undefined && clientId.startsWith(this.prefix);
  }

  /** The port's only transaction entry: outermost write transaction, nested savepoints. */
  protected atomic<T>(write: () => T): T {
    return this.db.transaction(write);
  }

  private projectDelivery(row: Record<string, unknown>): QueueDelivery {
    const threadId = requiredText(row.thread_id, "thread id"),
      clientId = requiredText(row.client_id, "client message id");
    const targetTurnId = typeof row.target_turn_id === "string" ? row.target_turn_id : null;
    return {
      id: requiredText(row.id, "queue id"),
      threadId,
      clientUserMessageId: clientId,
      state: row.state as QueueState,
      targetTurnId,
      pausedReason: typeof row.paused_reason === "string" ? row.paused_reason : null,
      delivery: this.deliveries.receipt(threadId, clientId, targetTurnId),
    };
  }

  private project(row: Record<string, unknown>): QueuedSubmission<S> {
    const delivery = this.projectDelivery(row);
    return {
      ...delivery,
      input: parseInput(JSON.parse(requiredText(row.input_json, "queue input"))),
      position: Number(row.position),
      createdAt: Number(row.created_at_ms),
      executionSubmission: this.options.submission?.(delivery.threadId, delivery.clientUserMessageId) ?? null,
    };
  }
  protected row(threadId: string, id: string): QueuedSubmission<S> | null {
    const row = this.db.prepare("SELECT * FROM opencraft_host_queue WHERE thread_id=? AND id=?").get(threadId, id);
    return row ? this.project(row) : null;
  }

  recordInput(threadId: string, clientId: string): void {
    this.deliveries.recorded(threadId, clientId);
  }
  finishTurn(threadId: string, turnId: string, outcome: string): boolean {
    return this.deliveries.finish(threadId, turnId, outcome);
  }
  receipt(threadId: string, clientId: string, targetTurnId: string | null): InputDeliveryReceipt {
    return this.deliveries.receipt(threadId, clientId, targetTurnId);
  }

  find(threadId: string, id: string): QueuedSubmission<S> | null {
    return this.row(threadId, id);
  }

  findByClientId(threadId: string, clientId: string): QueuedSubmission<S> | null {
    const row = this.db
      .prepare("SELECT * FROM opencraft_host_queue WHERE thread_id=? AND client_id=?")
      .get(threadId, clientId);
    return row ? this.project(row) : null;
  }

  add(threadId: string, clientId: string, input: readonly unknown[], submission?: S, hold?: QueueInitialHold): QueuedSubmission<S> {
    return this.atomic(() => {
      requiredText(threadId, "thread id");
      requiredText(clientId, "client message id");
      parseInput(input);
      const existing = this.findByClientId(threadId, clientId);
      if (existing) {
        if (JSON.stringify(existing.input) !== JSON.stringify(input))
          throw new Error("Client message id already belongs to different input");
        this.options.capture?.(threadId, clientId, submission, existing);
        return { ...existing, executionSubmission: this.options.submission?.(threadId, clientId) ?? null };
      }
      this.options.capture?.(threadId, clientId, submission, null);
      const now = Date.now();
      const position =
        Number(
          (
            this.db
              .prepare("SELECT COALESCE(MAX(position), 0) AS position FROM opencraft_host_queue WHERE thread_id=?")
              .get(threadId) as { position: number }
          ).position,
        ) + 1;
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO opencraft_host_queue(id,thread_id,client_id,input_json,position,created_at_ms,updated_at_ms,state,paused_reason) VALUES(?,?,?,?,?,?,?,'queued',?)",
        )
        .run(id, threadId, clientId, JSON.stringify(input), position, now, now, hold ?? null);
      this.deliveries.register(threadId, clientId);
      return this.row(threadId, id)!;
    });
  }

  private scopedRows(threadId: string, states: string, receiptTurnIds?: readonly string[], columns = "*") {
    const select = `SELECT ${columns} FROM opencraft_host_queue WHERE thread_id=? AND state`;
    const closed = receiptTurnIds?.length === 0
      ? " AND paused_reason='delivery-retry-requested'"
      : receiptTurnIds === undefined ? "" : ` AND target_turn_id IN (${receiptTurnIds.map(() => "?").join(",")})`;
    return this.db
      .prepare(`${select} IN (${states}) UNION ALL ${select}='closed' AND paused_reason IS NOT 'delivery-rejected'${closed} ORDER BY position,created_at_ms,id`)
      .all(threadId, threadId, ...(receiptTurnIds ?? []));
  }

  list(threadId: string, receiptTurnIds?: readonly string[]): QueuedSubmission<S>[] {
    return this.scopedRows(threadId, "'queued','dispatching','steering','unknown'", receiptTurnIds)
      .map(row => this.project(row));
  }

  listPage(threadId: string, offset: number, limit: number, receiptTurnIds?: readonly string[]): QueueListPage<S> {
    const statement = `SELECT * FROM opencraft_host_queue WHERE thread_id=? AND (state='queued' OR (state='closed' AND paused_reason='delivery-rejected'))
      ORDER BY state<>'queued',position,created_at_ms,id LIMIT ? OFFSET ?`;
    const rows = this.db.prepare(statement).all(threadId, limit + 1, offset);
    return {
      queued: rows.slice(0, limit).map(row => this.project(row)),
      nextCursor: rows.length > limit ? offset + limit : null,
      ...(offset === 0 ? {
        receipts: this.scopedRows(threadId, "'dispatching','steering','unknown'", receiptTurnIds)
          .map(row => this.project(row)),
      } : {}),
    };
  }

  listReconciliation(threadId: string, receiptTurnIds?: readonly string[]): QueueDelivery[] {
    return this.scopedRows(threadId, "'steering','unknown'", receiptTurnIds,
      "id,thread_id,client_id,target_turn_id,paused_reason,state,position,created_at_ms")
      .map(row => this.projectDelivery(row));
  }

  observationCount(threadId: string): number {
    return Number(
      this.db
        .prepare(
          "SELECT count(*) AS n FROM opencraft_host_queue WHERE thread_id=? AND ((state IN ('queued','dispatching','unknown') AND NOT EXISTS (SELECT 1 FROM opencraft_turn_delivery t WHERE t.thread_id=opencraft_host_queue.thread_id AND t.turn_id=opencraft_host_queue.target_turn_id)) OR (state='closed' AND paused_reason='delivery-retry-requested'))",
        )
        .get(threadId)!.n,
    );
  }

  maintenanceCounts(): { queued: number; inFlightKeys: string[]; unknown: number } {
    const row = this.db
      .prepare(
        "SELECT sum(state='queued') AS queued, sum(state='unknown' OR (state='closed' AND paused_reason='delivery-retry-requested')) AS unknown FROM opencraft_host_queue WHERE NOT EXISTS (SELECT 1 FROM opencraft_turn_delivery t WHERE t.thread_id=opencraft_host_queue.thread_id AND t.turn_id=opencraft_host_queue.target_turn_id) OR (state='closed' AND paused_reason='delivery-retry-requested')",
      )
      .get()!;
    const sending = this.db
      .prepare(
        "SELECT thread_id, client_id FROM opencraft_host_queue WHERE state IN ('dispatching','steering') AND NOT EXISTS (SELECT 1 FROM opencraft_turn_delivery t WHERE t.thread_id=opencraft_host_queue.thread_id AND t.turn_id=opencraft_host_queue.target_turn_id)",
      )
      .all();
    return {
      queued: Number(row.queued),
      unknown: Number(row.unknown),
      inFlightKeys: sending.map((input) => JSON.stringify(["input", input.thread_id, input.client_id])),
    };
  }

  pendingThreads(threadId?: string): string[] {
    const filter = threadId === undefined ? "" : "thread_id=? AND ";
    return this.db
      .prepare(
        `SELECT DISTINCT thread_id FROM opencraft_host_queue WHERE ${filter}((state IN ('queued','dispatching','steering','unknown') AND NOT EXISTS (SELECT 1 FROM opencraft_turn_delivery t WHERE t.thread_id=opencraft_host_queue.thread_id AND t.turn_id=opencraft_host_queue.target_turn_id)) OR (state='closed' AND paused_reason='delivery-retry-requested'))`,
      )
      .all(...(threadId === undefined ? [] : [threadId]))
      .map((row) => requiredText(row.thread_id, "thread id"));
  }

  /** Settled input history for one thread (delivered vs discarded rows). */
  inputOutcomes(threadId: string): { delivered: number; discarded: number } {
    const row = this.db
      .prepare(
        "SELECT coalesce(sum(state='delivered' OR (state='closed' AND paused_reason IS NOT 'delivery-rejected')),0) AS delivered, coalesce(sum(state='discarded'),0) AS discarded FROM opencraft_host_queue WHERE thread_id=?",
      )
      .get(threadId)!;
    return { delivered: Number(row.delivered), discarded: Number(row.discarded) };
  }

  firstUnsettled(threadId: string): QueuedSubmission<S> | null {
    return this.list(threadId, []).find((row) => !inputExecutionEnded(row.delivery)) ?? null;
  }

  firstAwaitingAdmission(threadId: string): QueuedSubmission<S> | null {
    return this.firstAdmission(threadId, false);
  }

  firstDispatchable(threadId: string): QueuedSubmission<S> | null {
    return this.firstAdmission(threadId, true);
  }

  private firstAdmission(threadId: string, dispatchable: boolean): QueuedSubmission<S> | null {
    const row = this.db
      .prepare(
        `SELECT * FROM opencraft_host_queue WHERE thread_id=? AND (state IN ('queued','dispatching') OR (state='unknown' AND COALESCE(paused_reason,'')!='execution-interrupted' AND (${this.owned} OR paused_reason='execution-fault-unconfirmed')))
      AND NOT EXISTS (SELECT 1 FROM opencraft_turn_delivery t WHERE t.thread_id=opencraft_host_queue.thread_id AND t.turn_id=opencraft_host_queue.target_turn_id)
      ${dispatchable ? "AND COALESCE(paused_reason,'') NOT IN ('delivery-failed','delivery-rejected','steer-only')" : ""}
      ORDER BY position,created_at_ms,id LIMIT 1`,
      )
      .get(threadId);
    return row ? this.project(row) : null;
  }

  pause(threadId: string, id: string, reason: string): boolean {
    if (!/^[a-z0-9.-]+$/u.test(reason)) throw new Error("Invalid queue pause reason");
    return this.patchQueued(threadId, id, { reason });
  }

  update(threadId: string, id: string, input: readonly unknown[]): QueuedSubmission<S> | null {
    parseInput(input);
    return this.patchQueued(threadId, id, { input: JSON.stringify(input) }) ? this.row(threadId, id) : null;
  }

  /** One queued-row write: input edits and owner holds share the existing statement. */
  private patchQueued(threadId: string, id: string, patch: { input?: string; reason?: string }): boolean {
    return (
      this.db
        .prepare(
          "UPDATE opencraft_host_queue SET input_json=CASE WHEN ? THEN ? ELSE input_json END,paused_reason=CASE WHEN ? THEN ? ELSE paused_reason END,updated_at_ms=? WHERE thread_id=? AND id=? AND state='queued'",
        )
        .run(
          patch.input === undefined ? 0 : 1,
          patch.input ?? "",
          patch.reason === undefined ? 0 : 1,
          patch.reason ?? "",
          Date.now(),
          threadId,
          id,
        ).changes === 1
    );
  }

  delete(threadId: string, id: string): boolean {
    return (
      this.db
        .prepare(
          "UPDATE opencraft_host_queue SET state='discarded',updated_at_ms=? WHERE thread_id=? AND id=? AND (state='queued' OR (state='closed' AND paused_reason='delivery-rejected'))",
        )
        .run(Date.now(), threadId, id).changes === 1
    );
  }

  reorder(threadId: string, ids: readonly string[]): void {
    const unsettled = this.list(threadId, []);
    if (
      unsettled.some(
        (row) =>
          row.state === "dispatching" ||
          (row.state === "unknown" &&
            (this.ownerReconciled(row.clientUserMessageId) || row.pausedReason === "execution-fault-unconfirmed")),
      )
    )
      throw new Error("Reconcile in-flight delivery before reordering this queue");
    const queued = unsettled.filter((row) => row.state === "queued");
    if (
      ids.length !== queued.length ||
      new Set(ids).size !== ids.length ||
      queued.some((row) => !ids.includes(row.id))
    ) {
      throw new Error("Queue order must contain each queued item exactly once");
    }
    this.atomic(() => {
      const update = this.db.prepare(
        "UPDATE opencraft_host_queue SET position=?,updated_at_ms=? WHERE thread_id=? AND id=? AND state='queued'",
      );
      for (const [index, id] of ids.entries()) update.run(index + 1, Date.now(), threadId, id);
    });
  }

  claim(threadId: string, id: string, targetTurnId: string | null): QueuedSubmission<S> | null {
    return this.atomic(() => {
      if (
        targetTurnId &&
        this.db
          .prepare("SELECT 1 FROM opencraft_turn_delivery WHERE thread_id=? AND turn_id=?")
          .get(threadId, targetTurnId)
      )
        return null;
      const result = this.db
        .prepare(
          "UPDATE opencraft_host_queue SET state='dispatching',target_turn_id=?,paused_reason=CASE WHEN paused_reason='steer-only' THEN paused_reason END,updated_at_ms=? WHERE thread_id=? AND id=? AND state='queued'",
        )
        .run(targetTurnId, Date.now(), threadId, id);
      if (result.changes === 1) this.deliveries.attempting(threadId, this.row(threadId, id)!.clientUserMessageId);
      return result.changes === 1 ? this.row(threadId, id) : null;
    });
  }

  settle(
    threadId: string,
    id: string,
    state: "queued" | "steering" | "unknown" | "delivered" | "discarded" | "rejected",
    reason: string | null = null,
    turnId: string | null = null,
    onDiscard?: (atMs: number) => void,
  ): boolean {
    return this.atomic(() => {
      const row = this.row(threadId, id);
      if (!row || (row.state === "closed" && row.pausedReason === "delivery-rejected")) return false;
      const rejected = state === "rejected";
      // A rejected admission closes the input, not the turn. Never overwrite
      // stronger evidence from a race with native context observation.
      if (rejected && (row.delivery?.nativeAdmission === "accepted" || row.delivery?.context === "recorded")) return false;
      // A definitive steer rejection is final for an input bound to that turn.
      const next = rejected ? "closed" : state === "queued" && row.pausedReason === "steer-only" ? "discarded" : state;
      const atMs = Date.now();
      const changed =
        this.db
          .prepare(
            `UPDATE opencraft_host_queue SET
              state=CASE WHEN state='closed' THEN 'closed' ELSE ? END,
              paused_reason=CASE WHEN ? THEN 'delivery-rejected' WHEN state='closed' THEN NULL
                WHEN ?='unknown' AND paused_reason IN ('execution-fault-unconfirmed','execution-interrupted') THEN paused_reason ELSE ? END,
              target_turn_id=CASE WHEN ? THEN NULL WHEN state='closed' THEN target_turn_id
                WHEN ?='queued' THEN NULL ELSE COALESCE(?,target_turn_id) END,updated_at_ms=?
              WHERE thread_id=? AND id=? AND state IN ('dispatching','steering','unknown','closed')`,
          )
          .run(next, Number(rejected), state, reason, Number(rejected), next, turnId, atMs, threadId, id).changes === 1;
      if (changed && next === "discarded" && row.state !== "closed") onDiscard?.(atMs);
      if (changed && state === "delivered")
        this.db
          .prepare("UPDATE opencraft_host_queue SET state='delivered' WHERE thread_id=? AND id=?")
          .run(threadId, id);
      if (changed && state !== "discarded")
        this.deliveries.admission(
          threadId,
          row.clientUserMessageId,
          state === "steering" || state === "delivered" ? "accepted" : state === "unknown" ? "unknown" : "rejected",
        );
      return changed;
    });
  }

  /** Unknown work is retained. Only confirmed source exit permits later, explicit new inputs. */
  interruptExecution(threadId: string, recovered: boolean): void {
    this.atomic(() => {
      if (!recovered)
        for (const row of this.db
          .prepare(
            "SELECT client_id FROM opencraft_host_queue WHERE thread_id=? AND state IN ('dispatching','steering','unknown')",
          )
          .all(threadId))
          this.deliveries.admission(threadId, String(row.client_id), "unknown");
      if (recovered)
        this.db
          .prepare(
            "UPDATE opencraft_host_queue SET paused_reason='execution-interrupted',updated_at_ms=? WHERE thread_id=? AND state='unknown' AND paused_reason='execution-fault-unconfirmed'",
          )
          .run(Date.now(), threadId);
      else
        this.db
          .prepare(
            "UPDATE opencraft_host_queue SET state='unknown',paused_reason='execution-fault-unconfirmed',updated_at_ms=? WHERE thread_id=? AND state IN ('dispatching','steering','unknown') AND COALESCE(paused_reason,'') NOT IN ('execution-fault-unconfirmed','execution-interrupted')",
          )
          .run(Date.now(), threadId);
    });
  }

  requestRetry(threadId: string, id: string, expectedTurnId: string): boolean {
    return (
      this.db
        .prepare(
          `UPDATE opencraft_host_queue SET paused_reason='delivery-retry-requested',updated_at_ms=? WHERE thread_id=? AND id=? AND state='unknown' AND target_turn_id=? AND NOT (${this.owned}) AND COALESCE(paused_reason,'')!='execution-fault-unconfirmed'`,
        )
        .run(Date.now(), threadId, id, expectedTurnId).changes === 1
    );
  }

  /** Consume an explicit retry only after exact terminal proof and final history absence.
   * The caller performs the history read; the transaction rechecks durable custody. */
  resumeRequestedRetry(threadId: string, id: string): boolean {
    return this.atomic(() => {
      const row = this.row(threadId, id);
      if (!row || row.pausedReason !== "delivery-retry-requested" || this.ownerReconciled(row.clientUserMessageId))
        return false;
      if (row.delivery?.nativeAdmission === "accepted" || row.delivery?.context === "recorded") {
        this.db
          .prepare(
            "UPDATE opencraft_host_queue SET paused_reason=NULL,updated_at_ms=? WHERE thread_id=? AND id=? AND paused_reason='delivery-retry-requested'",
          )
          .run(Date.now(), threadId, id);
        return false;
      }
      if (!inputExecutionEnded(row.delivery)) return false;
      const changed =
        this.db
          .prepare(
            "UPDATE opencraft_host_queue SET state='queued',paused_reason=NULL,target_turn_id=NULL,updated_at_ms=? WHERE thread_id=? AND id=? AND state IN ('closed','unknown') AND paused_reason='delivery-retry-requested'",
          )
          .run(Date.now(), threadId, id).changes === 1;
      if (changed) this.deliveries.attempting(threadId, row.clientUserMessageId);
      return changed;
    });
  }

  discardUnknown(threadId: string, id: string, expectedTurnId: string): boolean {
    return (
      this.db
        .prepare(
          "UPDATE opencraft_host_queue SET state='discarded',updated_at_ms=? WHERE thread_id=? AND id=? AND state='unknown' AND target_turn_id=?",
        )
        .run(Date.now(), threadId, id, expectedTurnId).changes === 1
    );
  }

  discardThread(threadId: string, record?: (id: string, atMs: number) => void): number {
    return this.db.transaction(() => {
      const atMs = Date.now();
      const rows = this.db.prepare(
        `UPDATE opencraft_host_queue SET state='discarded',updated_at_ms=?
          WHERE thread_id=? AND (state IN ('queued','dispatching','unknown')
            OR (state='closed' AND paused_reason IN ('delivery-rejected','delivery-retry-requested')))
            AND NOT EXISTS (SELECT 1 FROM opencraft_input_delivery d
              WHERE d.thread_id=opencraft_host_queue.thread_id AND d.client_id=opencraft_host_queue.client_id
                AND (d.native_admission='accepted' OR d.context_state='recorded'))
          RETURNING id`,
      ).all(atMs, threadId);
      if (record) for (const row of rows) record(String(row.id), atMs);
      return rows.length;
    });
  }
}
