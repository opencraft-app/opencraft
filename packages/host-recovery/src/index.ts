import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ScopedSqlDatabase } from "@opencraft/sql";
import { openManagedDatabase, createSchemaValidator, nodeSqlDatabase, type DatabaseOutcome } from "@opencraft/sqlite-node";
import type { TurnRecoveryNotice } from "@opencraft/appserver-protocol";
import { boundedWakeTimer, timeoutWakeClock, type OwnerWakeTimer, type OwnerWakeTimerFactory } from "@opencraft/workspace-host";
export { fenceMaintenanceHostInputs } from "./maintenance-inputs.js";

const schema = `CREATE TABLE interrupted_turns (thread_id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`;
/** Published chain (`host-recovery`); the SQL text is checksummed and must never change. */
export const INTERRUPTED_TURN_RECOVERY_MIGRATIONS = [{ version: 1, name: "interrupted-turn-recovery", sql: schema }] as const;
/** Installation-owned reservation prevents two recovery owners for the same Turn. */
export async function isMaintenanceTurnReserved(directory: string, threadId: string, turnId: string): Promise<boolean> {
  try {
    const active = JSON.parse(await readFile(join(directory, "maintenance-active-turns.json"), "utf8"));
    if (!Array.isArray(active.entries)) throw Error("Invalid maintenance reservation");
    return active.entries.some((row: { threadId: string; turnId: string }) => row.threadId === threadId && row.turnId === turnId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
export const RECOVERY_LIMIT = 3;
export const RECOVERY_PROMPT = "Continue the task interrupted by a service restart. Check the existing results before repeating an interrupted command.";
/** Positive evidence that no execution was accepted, unlike an unknown send. */
export class RecoveryNotSubmitted extends Error {}
export interface RecoveryTurn {
  threadId: string; rootTurnId: string; turnId: string; attempts: number;
  state: "running" | "interrupted" | "preparing" | "dispatching" | "complete" | "handled" | "exhausted" | "unconfirmed";
  inputId: string | null;
  handledReason?: "user_stop" | "user_input" | "execution_fault";
}
export interface TurnRecoveryPort {
  /** lost requires positive evidence that the execution is no longer live. */
  inspect(turn: Readonly<RecoveryTurn>): Promise<"live" | "lost" | "finished" | "handled" | "unknown">;
  /** Run inside the same per-thread serialization boundary as human mutations. */
  serialize<T>(threadId: string, operation: () => Promise<T>): Promise<T>;
  /** admit must run immediately before the first native execution mutation. */
  continue(turn: Readonly<RecoveryTurn>, current: () => boolean, admit: () => boolean): Promise<string | null>;
  changed(threadId: string, notice: TurnRecoveryNotice | null): void;
  stop?(turn: Readonly<RecoveryTurn>): Promise<void>;
}

/** One writer under the engine owner's existing lease; survives process death.
 * Tracking is opt-in at a proven native start, never a scan of failed history.
 * Runtime-neutral domain over the SQL port; the opening owner lends the migrated connection.
 *
 * Owner-driven wake-up (workspace-host-split.md §4.3, as for schedules): a pass is requested by the engine owner
 * (`wake()` after native initialize, reconnect or new evidence) or by a pass that could not settle a row (unknown
 * inspection, failed preparation), which re-checks `delayMs` later on the owner clock. That request is in-memory
 * only; whether a pass is armed at all is decided from durable state (pending rows), and when the single owner
 * wake-up fires the pass again decides every row from durable state, so a stale, late or early wake-up only
 * repeats an idempotent read. A settled pass, never a running one, re-arms. */
export class SqlInterruptedTurnRecovery {
  private readonly timer: OwnerWakeTimer;
  /** Owner-clock time of the requested pass; null when nothing asked for one. */
  private requested: number | null = null;
  private closed = false;
  private flight: Promise<void> | null = null;
  private closing: Promise<void> | null = null;
  private readonly dispatching = new Set<string>();
  constructor(private readonly storage: ScopedSqlDatabase, private readonly port: TurnRecoveryPort, private readonly delayMs = 500,
    private readonly admissionOpen: () => boolean = () => true, private readonly now: () => number = Date.now,
    wakeTimer: OwnerWakeTimerFactory = wake => boundedWakeTimer(timeoutWakeClock(now), wake)) {
    this.timer = wakeTimer(() => this.woken());
  }
  private get(threadId: string): RecoveryTurn | null {
    const row = this.storage.database.prepare("SELECT value FROM interrupted_turns WHERE thread_id=?").get(threadId) as { value: string } | undefined;
    return row ? JSON.parse(row.value) : null;
  }
  private put(turn: RecoveryTurn): void {
    this.storage.database.prepare("INSERT INTO interrupted_turns VALUES (?,?) ON CONFLICT(thread_id) DO UPDATE SET value=excluded.value")
      .run(turn.threadId, JSON.stringify(turn));
    this.port.changed(turn.threadId, this.notice(turn.threadId));
  }
  /** Read-only authoritative root lifecycle; notices deliberately omit several live states. */
  snapshot(threadId: string): Readonly<RecoveryTurn> | null { return this.get(threadId); }
  notice(threadId: string): TurnRecoveryNotice | null {
    const row = this.get(threadId);
    if (!row || row.state === "handled" || row.attempts === 0) return null;
    return { threadId, rootTurnId: row.rootTurnId, turnId: row.turnId, attempts: row.attempts, limit: RECOVERY_LIMIT,
      state: row.state === "exhausted" ? "exhausted" : row.state === "running" || row.state === "complete" ? "continued" : "unconfirmed", sourceKind: "system" };
  }
  started(threadId: string, turnId: string, inputId?: string): void {
    if (this.closed || !threadId || !turnId) return;
    const prior = this.get(threadId);
    if (prior?.turnId === turnId) return;
    if (prior?.state === "handled" && this.dispatching.has(threadId) && (!inputId || inputId === prior.inputId)) {
      this.put({ ...prior, turnId }); return;
    }
    // Native notification may precede the acknowledgement of our owned send.
    if (prior?.state === "dispatching") {
      this.put({ ...prior, turnId, state: "running" }); return;
    }
    this.put({ threadId, rootTurnId: turnId, turnId, attempts: 0, state: "running", inputId: null });
  }
  finished(threadId: string, turnId: string): void {
    if (this.closed) return;
    const row = this.get(threadId);
    // Synthetic failure on connection/process loss is not a native completion.
    if (row?.turnId === turnId && row.state === "running") this.put({ ...row, state: "complete" });
  }
  handled(threadId: string, reason: "user_stop" | "user_input" | "execution_fault" = "user_input"): void {
    if (this.closed) return;
    const row = this.get(threadId);
    if (row) this.put({ ...row, state: "handled", handledReason: reason });
  }
  lost(threadId?: string): void {
    if (this.closed) return;
    if (threadId) {
      const row = this.get(threadId);
      if (row?.state === "running") this.put({ ...row, state: "interrupted" });
      return;
    }
    for (const row of this.pending()) if (row.state === "running") this.put({ ...row, state: "interrupted" });
  }
  /** Read-only lifecycle proof; no change to execution or recovery policy. */
  pendingThreadIds(): string[] { return [...new Set(this.pending().map(row => row.threadId))]; }
  handoffObservation() {
    const rows = this.storage.database.prepare("SELECT value FROM interrupted_turns").all().map(row => JSON.parse(String(row.value)));
    if (rows.some(row => !row || typeof row.threadId !== "string" || !["running", "interrupted", "preparing", "dispatching", "complete", "handled", "exhausted", "unconfirmed"].includes(row.state))) throw new Error("Invalid recovery custody");
    return { flights: this.flight ? 1 : 0, unfinished: rows.filter(row => !["complete", "handled"].includes(row.state)).length };
  }
  private pending(): RecoveryTurn[] {
    return (this.storage.database.prepare("SELECT value FROM interrupted_turns").all() as { value: string }[])
      .map(row => JSON.parse(row.value) as RecoveryTurn).filter(row => ["running", "interrupted", "preparing", "dispatching"].includes(row.state));
  }
  /** Requests a pass `delayMs` from now. An earlier request is kept; a fenced owner ignores it (reopening wakes again). */
  wake(): void {
    if (this.closed || !this.admissionOpen()) return;
    const at = this.now() + this.delayMs;
    // min() also corrects a request made before the owner clock was set back.
    this.requested = this.requested === null ? at : Math.min(this.requested, at);
    this.rearm();
  }
  recover(): Promise<void> {
    if (this.closed || !this.admissionOpen()) return Promise.resolve();
    return this.flight ??= this.run().catch(error => { this.wake(); throw error; })
      .finally(() => { this.flight = null; this.rearm(); });
  }
  private woken(): void {
    if (this.closed) return;
    // A pass already running cannot see evidence that arrived after it read a row: run another once it settles.
    if (this.flight) { this.requested = this.now(); return; }
    this.requested = null;
    void this.recover().catch(() => undefined);
  }
  /** The owner wake-up follows the request only while durable state still has rows a pass could act on. */
  private rearm(): void {
    if (this.closed || this.flight) return;
    let next: number | null;
    try { next = this.requested !== null && this.pending().length ? this.requested : null; }
    catch { next = this.now() + this.delayMs; }
    if (next === null) { this.requested = null; this.timer.cancel(); } else this.timer.arm(next);
  }
  private async run(): Promise<void> {
    for (const candidate of this.pending()) {
      if (this.closed) return;
      await this.port.serialize(candidate.threadId, async () => {
        const row = this.get(candidate.threadId);
        if (!row || !["running", "interrupted", "preparing", "dispatching"].includes(row.state)) return;
        const expected = JSON.stringify(row);
        const current = () => !this.closed && JSON.stringify(this.get(row.threadId)) === expected;
        const state = await this.port.inspect(row);
        if (!current()) return;
        if (state === "live") return;
        if (state === "unknown") { this.wake(); return; }
        if (state === "finished" || state === "handled") { this.put({ ...row, state: state === "finished" ? "complete" : "handled" }); return; }
        // A crash between native acceptance and ACK cannot authorize another send.
        if (row.state === "dispatching") { this.put({ ...row, state: "unconfirmed" }); return; }
        if (row.attempts >= RECOVERY_LIMIT) { this.put({ ...row, state: "exhausted" }); await this.port.stop?.(row); return; }
        const dispatch: RecoveryTurn = { ...row, attempts: row.attempts + 1, state: "preparing", inputId: `restart-recovery:${randomUUID()}` };
        this.put(dispatch);
        this.dispatching.add(row.threadId);
        const canAdmit = () => !this.closed && this.admissionOpen() && this.get(row.threadId)?.inputId === dispatch.inputId && this.get(row.threadId)?.state === "preparing";
        const admit = () => {
          if (!canAdmit()) return false;
          this.put({ ...dispatch, state: "dispatching" }); return true;
        };
        try {
          const turnId = await this.port.continue(dispatch, canAdmit, admit);
          const latest = this.closed ? null : this.get(row.threadId);
          if (!latest || latest.inputId !== dispatch.inputId || latest.state === "handled") return;
          if (turnId) this.put({ ...latest, turnId, state: latest.state === "complete" ? "complete" : "running" });
          else if (latest.state === "preparing") { this.put({ ...latest, state: "interrupted" }); this.wake(); }
          else this.put({ ...latest, state: "unconfirmed" });
        } catch (error) {
          const latest = this.closed ? null : this.get(row.threadId);
          if (latest?.inputId === dispatch.inputId && (latest.state === "preparing" || latest.state === "dispatching" && error instanceof RecoveryNotSubmitted)) {
            this.put({ ...latest, state: "interrupted" }); this.wake();
          } else if (latest?.inputId === dispatch.inputId && latest.state === "dispatching") this.put({ ...latest, state: "unconfirmed" });
        } finally { this.dispatching.delete(row.threadId); }
      }).catch(() => this.wake());
    }
  }
  close(): Promise<void> {
    return this.closing ??= this.dispose();
  }
  private async dispose(): Promise<void> {
    this.closed = true; this.timer.cancel();
    await this.flight?.catch(() => undefined); this.storage.close();
  }
}

/** Node owner: opens `interrupted-turn-recovery.sqlite` under the Host directory and lends it to the domain. */
export class InterruptedTurnRecovery extends SqlInterruptedTurnRecovery {
  readonly outcome: DatabaseOutcome;
  constructor(directory: string, port: TurnRecoveryPort, delayMs?: number, admissionOpen?: () => boolean, now?: () => number,
    wakeTimer?: OwnerWakeTimerFactory) {
    const managed = openManagedDatabase({ schemaId: "host-recovery", path: join(directory, "interrupted-turn-recovery.sqlite"),
      migrations: INTERRUPTED_TURN_RECOVERY_MIGRATIONS, legacyPolicy: "reject-unknown", validateSchema: createSchemaValidator(schema) });
    super({ database: nodeSqlDatabase(managed.database), close: () => managed.database.close() }, port, delayMs, admissionOpen, now, wakeTimer);
    this.outcome = managed.outcome;
  }
}

export { ProviderTurnRetry, SqlProviderTurnRetry, PROVIDER_TURN_RETRY_MIGRATIONS, type ProviderRetry, type ProviderRetryPort } from "./provider-retry.js";
export { codexProviderFailure, pooledRetryAt, providerRetryDecision, PROVIDER_RETRY_LIMIT, type ProviderFailure } from "./provider-retry-policy.js";
