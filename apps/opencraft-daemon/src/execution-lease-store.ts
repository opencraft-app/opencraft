import { readFileSync } from "node:fs";
import type { SqlDatabase } from "@opencraft/sql";
import { sqlPort, type SqlConnection } from "./sql-connection.js";
import { randomUUID } from "node:crypto";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";

export type ExecutionPrincipal = NonNullable<TransportSubmissionContext["executionPrincipal"]> & {
  /** Captured only from the verified Human context; legacy records stay unknown. */
  readonly actorId?:string;readonly actorGeneration?:number;
  /** Permission mode captured with a queued input. Empty means the initiator chose none. */
  readonly permissionSelection?: string;
  readonly provenanceOnly?: true;
};
export interface ExecutionHuman {
  readonly actorId: string;
  readonly generation: number;
}
export type ExecutionInputKind = "start" | "queue" | "steer" | "system";
export interface ExecutionSubmission {
  readonly principal: ExecutionPrincipal | null;
  readonly human?: ExecutionHuman;
  readonly personalCredentials?: boolean;
  readonly permissionSelection?: string;
  readonly ownership: "human" | "unowned" | "unknown";
}
export interface ExecutionLease extends ExecutionSubmission {
  readonly threadId: string;
  readonly inputId: string;
  readonly executionId: string;
  readonly generation: number;
  readonly turnId: string | null;
  readonly engineIncarnation: string | null;
  readonly admittedAtMs: number;
  readonly endedAtMs: number | null;
}
export type ExecutionLeaseResolution =
  | { readonly status: "active" | "expired" | "unowned"; readonly lease: ExecutionLease }
  | { readonly status: "unknown" };

/** Native original input IDs exclude both the dedicated steer item and Pi's
 * userMessage projection of steering. Displayed authors are never consulted. */
export function originalExecutionInputIds(turn: { items?: readonly unknown[] }): string[] {
  return (turn.items ?? []).flatMap(value => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if (item.type !== "userMessage" || item.__opencraftMessageKind === "steering") return [];
    const id = item.clientId ?? item.clientUserMessageId ?? item.client_id;
    return typeof id === "string" && id ? [id] : [];
  });
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 512) throw new Error("Invalid execution identity");
  return value;
}
export function snapshotExecutionSubmission(context: TransportSubmissionContext): ExecutionSubmission {
  const actor = context.actorContext;
  const human = actor?.credentialId === null && actor.actorId.startsWith("human://")
    ? Object.freeze({ actorId: text(actor.actorId), generation: actor.generation })
    : undefined;
  if (human && (!Number.isSafeInteger(human.generation) || human.generation < 1
    || !Number.isSafeInteger(actor!.expiresAt) || actor!.expiresAt <= Date.now()
    || (context.validUntil !== undefined && (!Number.isFinite(context.validUntil) || context.validUntil <= Date.now()))))
    throw Error("Execution Actor expired");
  const binding = !context.automatedExecution && human && context.executionBinding?.isCurrent()
    ? context.executionBinding
    : undefined;
  const candidate = context.automatedExecution ? undefined : context.executionPrincipal ?? binding;
  let principal: ExecutionPrincipal | null = null;
  if (candidate && Number.isFinite(context.validUntil) && context.validUntil! > Date.now()) {
    try {
      principal = Object.freeze({
        provider: text(candidate.provider),
        subject: text(candidate.subject),
        ...("loginName" in candidate && candidate.loginName ? { loginName: text(candidate.loginName) } : {}),
        ...(candidate === binding ? { provenanceOnly: true as const } : {}),
        ...(human ? { actorId: human.actorId, actorGeneration: human.generation } : {}),
      });
    } catch (error) {
      if (!human) throw error;
    }
  } else if (candidate && !human) throw Error("Execution identity expired");
  return Object.freeze({
    principal,
    ownership: human || principal ? "human" : context.sender ? "unknown" : "unowned",
    ...(human ? { human, personalCredentials: !context.automatedExecution } : {}),
    ...(context.permissionSelection !== undefined ? { permissionSelection: context.permissionSelection } : {}),
  });
}

/** The historical column keeps the Actor epoch of old rows. A missing
 * credential marker does not establish that the run was a direct Human input. */
export function executionSubmissionFromRow(row: Record<string, unknown>): ExecutionSubmission {
  const record = row.principal_json === null ? null : JSON.parse(String(row.principal_json));
  const human = typeof record?.actorId === "string" && Number.isSafeInteger(record.actorGeneration)
    ? Object.freeze({ actorId: record.actorId, generation: record.actorGeneration })
    : undefined;
  const principal = typeof record?.provider === "string" && typeof record.subject === "string"
    ? Object.freeze({
        provider: record.provider, subject: record.subject,
        ...(typeof record.loginName === "string" ? { loginName: record.loginName } : {}),
        ...(typeof record.permissionSelection === "string" ? { permissionSelection: record.permissionSelection } : {}),
        ...(record.provenanceOnly === true ? { provenanceOnly: true as const } : {}),
        ...(human ? { actorId: human.actorId, actorGeneration: human.generation } : {}),
      })
    : null;
  return {
    principal,
    ownership: row.ownership as ExecutionSubmission["ownership"],
    ...(human ? { human, personalCredentials: record.personalCredentials === true } : {}),
    ...(typeof record?.permissionSelection === "string" ? { permissionSelection: record.permissionSelection } : {}),
  };
}
export const executionLeaseSelect = `SELECT l.*,s.principal_json,s.ownership,s.admission FROM execution_leases l
  JOIN execution_submissions s ON s.thread_id=l.thread_id AND s.input_id=l.input_id`;
export function executionLeaseFromRow(row: Record<string, unknown>): ExecutionLease {
  return Object.freeze({ ...executionSubmissionFromRow(row), threadId: String(row.thread_id), inputId: String(row.input_id),
    executionId: String(row.execution_id), generation: Number(row.generation), turnId: row.turn_id as string | null,
    engineIncarnation: row.engine_incarnation as string | null, admittedAtMs: Number(row.admitted_at_ms),
    endedAtMs: row.ended_at_ms === null ? null : Number(row.ended_at_ms) });
}
function resolution(row: Record<string, unknown> | undefined): ExecutionLeaseResolution {
  if (!row || row.state === "pending" || row.state === "unknown" || row.ownership === "unknown" || row.admission !== "accepted") return { status: "unknown" };
  const value = executionLeaseFromRow(row);
  if (row.state !== "active") return { status: "expired", lease: value };
  return { status: row.ownership === "unowned" ? "unowned" : "active", lease: value };
}

/** Boot-relative clock of the machine whose broker attests native job ancestry. `null` when unavailable: rows then
 * carry no boot evidence and readers fall back to strict wall-clock matching. */
export type ExecutionBootClock = () => { bootId: string; at: number } | null;
/** Linux boot-relative clock shares the broker's /proc startTicks time base.
 * Its 10ms quantization is included in strict reader boundary checks. */
export const linuxBootClock: ExecutionBootClock = () => {
  if (process.platform !== "linux") return null;
  try {
    const bootId=readFileSync("/proc/sys/kernel/random/boot_id","utf8").trim();
    const at=Number(readFileSync("/proc/uptime","utf8").split(" ")[0])*1000;
    return bootId && Number.isFinite(at) && at>=0 ? {bootId,at} : null;
  } catch { return null; }
};

/** Read-only broker port. The caller selects a trusted Host DB, never a Renderer path. */
export class ExecutionLeaseReader {
  readonly originClock = "boot-monotonic-v1" as const;
  protected readonly db: SqlDatabase;
  /** Borrows the owner's SQL port. The boot clock is a fact of the machine running the engine; Node defaults to
   * this machine's Linux clock, another host (a WorkspaceHost Durable Object) supplies the container's. */
  constructor(database: SqlConnection, protected readonly bootClock: ExecutionBootClock = linuxBootClock) { this.db = sqlPort(database); }
  resolve(input: { threadId: string; executionId: string; generation?: number }): ExecutionLeaseResolution {
    const row = this.db.prepare(`${executionLeaseSelect} WHERE l.thread_id=? AND l.execution_id=?`).get(text(input.threadId), text(input.executionId));
    if (row && input.generation !== undefined && row.generation !== input.generation) return { status: "unknown" };
    return resolution(row);
  }
  /** Timestamp and incarnation MUST come from the broker's attested native job ancestry.
   * A whole uncertainty interval must fit exactly one execution; boundaries fail closed.
   * This does not authorize arbitrary same-UID callers or a supplied thread string. */
  resolveJobOrigin(input: { threadId: string; engineIncarnation: string; startedAtMs: number; uncertaintyMs: number; bootId?:string; startedAtBootMs?:number }): ExecutionLeaseResolution {
    const { startedAtMs: at, uncertaintyMs: error } = input;
    text(input.threadId); text(input.engineIncarnation);
    if (!Number.isFinite(at) || !Number.isFinite(error) || error < 0 || error > 1000) return { status: "unknown" };
    if (input.bootId !== undefined || input.startedAtBootMs !== undefined) {
      const birth=input.startedAtBootMs;
      if (!input.bootId || !Number.isFinite(birth) || birth! < 0) return {status:"unknown"};
      // Include the stored clock's own /proc/uptime quantization. Old rows and
      // another machine boot cannot silently downgrade to wall-clock matching.
      const margin=error+10;
      const candidates=this.db.prepare(`${executionLeaseSelect} WHERE l.thread_id=? AND l.boot_id=? AND l.state!='rejected'
        AND l.admitted_at_boot_ms<=? AND (l.ended_at_boot_ms IS NULL OR l.ended_at_boot_ms>=?)`)
        .all(input.threadId,input.bootId,birth!+margin,birth!-margin);
      if (candidates.length!==1) return {status:"unknown"};
      const candidate=candidates[0]!;
      if (candidate.engine_incarnation!==input.engineIncarnation || candidate.admitted_at_boot_ms===null
        || Number(candidate.admitted_at_boot_ms)>=birth!-margin
        || candidate.ended_at_boot_ms!==null && Number(candidate.ended_at_boot_ms)<=birth!+margin
        || candidate.ended_at_ms!==null && candidate.ended_at_boot_ms===null) return {status:"unknown"};
      return resolution(candidate);
    }
    const rows = this.db.prepare(`${executionLeaseSelect} WHERE l.thread_id=? AND l.state!='rejected' AND l.admitted_at_ms<=?
      AND (l.ended_at_ms IS NULL OR l.ended_at_ms>=?)`).all(input.threadId, at + error, at - error);
    if (rows.length !== 1) return { status: "unknown" };
    const row = rows[0]!;
    if (row.engine_incarnation !== input.engineIncarnation || Number(row.admitted_at_ms) >= at - error
      || (row.ended_at_ms !== null && Number(row.ended_at_ms) <= at + error)) return { status: "unknown" };
    return resolution(row);
  }
}

/** Borrows the Host owner's managed connection; never migrates/closes it. */
export class ExecutionLeaseStore extends ExecutionLeaseReader {
  capture(threadId: string, inputId: string, value: ExecutionSubmission, admission: "pending" | "accepted" = "accepted", kind: ExecutionInputKind = "start"): void {
    text(threadId); text(inputId);
    const human = value.human ?? (value.principal?.actorId && value.principal.actorGeneration !== undefined
      ? { actorId: value.principal.actorId, generation: value.principal.actorGeneration }
      : undefined);
    if (!["human", "unowned", "unknown"].includes(value.ownership)
      || (value.ownership === "human") !== Boolean(value.principal || human))
      throw Error("Invalid execution ownership");
    if (value.principal) { text(value.principal.provider); text(value.principal.subject); }
    if ((value.principal?.actorId !== undefined || value.principal?.actorGeneration !== undefined)
      && (!human || human.actorId !== value.principal.actorId || human.generation !== value.principal.actorGeneration))
      throw Error("Invalid execution Actor");
    if (human && (!/^human:\/\/[^/]+\/[^/]+$/u.test(human.actorId)
      || !Number.isSafeInteger(human.generation) || human.generation < 1))
      throw Error("Invalid execution Actor");
    const selection = value.permissionSelection ?? value.principal?.permissionSelection;
    const existing = this.getSubmission(threadId, inputId);
    if (existing) {
      if (existing.ownership !== value.ownership
        || (this.inputKind(threadId, inputId) === "steer") !== (kind === "steer"))
        throw Error("Submission execution ownership is immutable");
      if (existing.human && human) {
        if (existing.human.actorId !== human.actorId || existing.human.generation !== human.generation)
          throw Error("Submission execution Actor is immutable");
      } else if (existing.principal?.provider !== value.principal?.provider
        || existing.principal?.subject !== value.principal?.subject) {
        throw Error("Submission execution principal is immutable");
      }
      if (selection !== undefined && selection !== (existing.permissionSelection ?? ""))
        throw Error("Submission permission selection is immutable");
      return;
    }
    const record = value.principal || human ? {
      ...value.principal,
      ...(human ? { actorId: human.actorId, actorGeneration: human.generation,
        ...(value.personalCredentials !== undefined ? { personalCredentials: value.personalCredentials } : {}) } : {}),
      ...(selection !== undefined ? { permissionSelection: selection } : {}),
    } : null;
    this.db.prepare(`INSERT INTO execution_submissions(thread_id,input_id,principal_json,ownership,submitted_at_ms,admission,input_kind,admission_token) VALUES(?,?,?,?,?,?,?,?)`)
      .run(threadId, inputId, record ? JSON.stringify(record) : null, value.ownership, Date.now(), admission, kind, admission === "pending" ? randomUUID() : null);
  }
  private inputKind(threadId: string, inputId: string): ExecutionInputKind | null {
    const row = this.db.prepare("SELECT input_kind FROM execution_submissions WHERE thread_id=? AND input_id=?").get(threadId, inputId);
    return row ? row.input_kind as ExecutionInputKind : null;
  }
  /** Held dispatch must preserve queue semantics across public/native route binding. */
  captureHeldQueue(threadId: string, inputId: string, value: ExecutionSubmission): void {
    const kind = this.inputKind(threadId, inputId);
    if (kind !== null && kind !== "queue") throw Error("Input is already recorded for a different execution intent");
    this.capture(threadId, inputId, value, "accepted", "queue");
  }
  heldQueueSubmission(threadId: string, inputId: string): ExecutionSubmission | null {
    return this.inputKind(threadId, inputId) === "queue" ? this.getSubmission(threadId, inputId) : null;
  }
  getSubmission(threadId: string, inputId: string): ExecutionSubmission | null {
    const row = this.db.prepare("SELECT * FROM execution_submissions WHERE thread_id=? AND input_id=?").get(threadId, inputId);
    return row ? executionSubmissionFromRow(row) : null;
  }
  /** Human provenance of one Turn, including after that Turn has ended. */
  humanSubmissionForTurn(threadId: string, turnId: string): { inputId: string; submission: ExecutionSubmission } | null {
    text(threadId); text(turnId);
    const row = this.db.prepare(`${executionLeaseSelect} WHERE l.thread_id=? AND l.turn_id=? AND s.ownership='human' AND s.admission='accepted' ORDER BY l.generation DESC LIMIT 1`).get(threadId, turnId);
    return row ? { inputId: String(row.input_id), submission: executionSubmissionFromRow(row) } : null;
  }
  begin(threadId: string, inputId: string, engineIncarnation?: string): string {
    text(threadId); text(inputId);
    // Explicit internal starts have no employee authority. No last-sender lookup.
    if (!this.getSubmission(threadId, inputId)) this.capture(threadId, inputId, { principal: null, ownership: "unowned" }, "accepted", "system");
    if (this.inputKind(threadId, inputId) === "steer") throw new Error("A steer cannot acquire an execution lease");
    const pending = this.db.prepare("SELECT execution_id FROM execution_leases WHERE thread_id=? AND input_id=? AND (state='pending' OR turn_id IS NOT NULL) ORDER BY generation LIMIT 1").get(threadId, inputId);
    if (pending) return String(pending.execution_id);
    const executionId = randomUUID(), clock=this.bootClock();
    this.db.prepare(`INSERT INTO execution_leases(execution_id,thread_id,input_id,generation,state,admitted_at_ms,engine_incarnation,boot_id,admitted_at_boot_ms)
      VALUES(?,?,?,(SELECT COALESCE(MAX(generation),0)+1 FROM execution_leases WHERE thread_id=?),'pending',?,?,?,?)`)
      .run(executionId, threadId, inputId, threadId, Date.now(), engineIncarnation ?? null, clock?.bootId ?? null, clock?.at ?? null);
    return executionId;
  }
  started(threadId: string, turnId: string, inputId?: string, engineIncarnation?: string): void {
    if (!threadId || !turnId) return;
    if (!inputId) { this.observedStart(threadId, turnId, engineIncarnation); return; }
    if (this.inputKind(threadId, inputId) === "steer") return;
    this.db.transaction(() => this.bindExactInput(threadId, turnId, inputId, engineIncarnation));
  }
  /** A successful Host start reply identifies the exact admitted attempt.
   * History and notifications name only the input, so they cannot use this path. */
  acknowledgeStart(threadId: string, turnId: string, inputId: string, executionId: string, incarnation: string): void {
    if (!threadId || !turnId || !inputId || !executionId || !incarnation || this.inputKind(threadId, inputId) !== "queue") return;
    this.db.transaction(() => this.bindExactInput(threadId, turnId, inputId, incarnation, executionId));
  }
  private bindExactInput(threadId: string, turnId: string, inputId: string, incarnation?: string, executionId?: string): void {
    let existing = this.db.prepare("SELECT * FROM execution_leases WHERE thread_id=? AND turn_id=?").get(threadId, turnId);
    const placeholder = existing?.input_id === `native:${turnId}`;
    if (executionId && existing?.engine_incarnation && existing.engine_incarnation !== incarnation) return;
    incarnation ??= typeof existing?.engine_incarnation === "string" ? existing.engine_incarnation : undefined;
    if (existing && !placeholder) {
      if (executionId && existing.execution_id !== executionId) return;
      if (existing.input_id !== inputId) { this.outcome(threadId, inputId, true); return; }
      if (incarnation && existing.engine_incarnation !== null && existing.engine_incarnation !== incarnation) { this.suspend(threadId); return; }
      this.db.prepare("UPDATE execution_leases SET state=CASE WHEN ended_at_ms IS NULL THEN 'active' ELSE state END,engine_incarnation=COALESCE(engine_incarnation,?) WHERE execution_id=?")
        .run(incarnation ?? null, existing.execution_id!);
      return;
    }
    const pending = this.db.prepare(`SELECT l.*, (? IS NOT NULL AND EXISTS (
        SELECT 1 FROM execution_leases later WHERE later.thread_id=l.thread_id
        AND later.generation>l.generation AND later.turn_id!=?
      )) AS later_turn
      FROM execution_leases l WHERE l.thread_id=? AND l.input_id=? AND l.turn_id IS NULL
      AND l.ended_at_ms IS NULL AND l.state IN ('pending','unknown') ORDER BY l.generation`)
      .all(executionId ?? null, turnId, threadId, inputId);
    if (!executionId && pending.length > 1) return; // No guess between uncertain attempts.
    let target: (typeof pending)[number] | undefined = executionId
      ? pending.find(row => row.execution_id === executionId && row.state === "pending" && row.engine_incarnation === incarnation)
      : pending[0];
    if (executionId && !target) return;
    // Queue provenance identifies the message sender, not the running Turn's
    // launcher. Mid-turn queue delivery has no new execution admission. Only a
    // lease admitted before Native observed this Turn may resolve its origin.
    if (this.inputKind(threadId, inputId) === "queue") {
      if (!target) {
        // An independently owned engine queue starts its next Turn itself, so
        // no OpenCraft lease precedes it. Only a submission carrying that
        // engine's own admission nonce, recorded before Native observed this
        // Turn (insertion order, not a clock), may resolve the placeholder; a
        // managed queue message delivered into a running Turn never does.
        if (!placeholder || !this.nativeQueueAdmittedBefore(threadId, inputId, existing!)) return;
        target = existing;
      } else if (placeholder) {
        const observed = existing!;
        // The persisted per-thread generation also proves ordering when both
        // clocks tie (or realtime moves backward). A later lease cannot launch it.
        const admittedGeneration = Number(target.generation), observedGeneration = Number(observed.generation);
        if (!Number.isSafeInteger(admittedGeneration) || admittedGeneration < 1
          || !Number.isSafeInteger(observedGeneration) || observedGeneration < 1
          || admittedGeneration >= observedGeneration) return;
        const sameBoot = target.boot_id !== null && target.boot_id === observed.boot_id
          && target.admitted_at_boot_ms !== null && observed.admitted_at_boot_ms !== null;
        if (sameBoot ? Number(target.admitted_at_boot_ms) > Number(observed.admitted_at_boot_ms)
          : Number(target.admitted_at_ms) > Number(observed.admitted_at_ms)) return;
      }
    }
    if (!target) {
      if (!placeholder) {
        const id = this.begin(threadId, inputId, incarnation);
        target = this.db.prepare("SELECT * FROM execution_leases WHERE execution_id=?").get(id);
        if (target?.turn_id !== null) return;
      } else target = existing;
    }
    if (!target || (incarnation && target.engine_incarnation !== null && target.engine_incarnation !== incarnation)) return;
    const endedAt = existing?.ended_at_ms ?? null;
    // A late ACK cannot reactivate an earlier turn or retire a successor.
    if (executionId && endedAt === null && target.later_turn) return;
    if (placeholder && existing!.execution_id !== target.execution_id) {
      // Retire an unbound observation, retaining the original pre-send lease,
      // generation, incarnation and process-birth interval across Gateway loss.
      this.db.prepare("UPDATE execution_leases SET turn_id=NULL,state='rejected',ended_at_ms=admitted_at_ms,ended_at_boot_ms=admitted_at_boot_ms WHERE execution_id=?")
        .run(existing!.execution_id!);
    }
    const clock=this.bootClock();
    if (!executionId || endedAt === null) this.db.prepare("UPDATE execution_leases SET state='ended',ended_at_ms=?,ended_at_boot_ms=? WHERE thread_id=? AND execution_id!=? AND turn_id IS NOT NULL AND state IN ('active','unknown') AND ended_at_ms IS NULL")
      .run(Date.now(), clock?.at ?? null, threadId, target.execution_id!);
    this.db.prepare("UPDATE execution_leases SET input_id=?,turn_id=?,engine_incarnation=COALESCE(engine_incarnation,?),state=?,ended_at_ms=?,ended_at_boot_ms=? WHERE execution_id=?")
      .run(inputId, turnId, incarnation ?? null, endedAt === null ? "active" : "ended", endedAt, existing?.ended_at_boot_ms ?? null, target.execution_id!);
  }
  private nativeQueueAdmittedBefore(threadId: string, inputId: string, observed: Record<string, unknown>): boolean {
    // Submissions are append-only, so rowid order proves the queue admission
    // was recorded before the placeholder observation even when clocks tie.
    const row = this.db.prepare(`SELECT q.admission AS admission FROM execution_submissions q JOIN execution_submissions o
      ON o.thread_id=q.thread_id AND o.input_id=? WHERE q.thread_id=? AND q.input_id=? AND q.input_kind='queue'
      AND q.admission_token IS NOT NULL AND q.rowid<o.rowid`).get(String(observed.input_id), threadId, inputId);
    return row !== undefined && row.admission !== "unknown";
  }
  queueAdmissionToken(threadId:string,inputId:string):string|null {
    const row=this.db.prepare("SELECT admission_token FROM execution_submissions WHERE thread_id=? AND input_id=?").get(threadId,inputId);
    return typeof row?.admission_token === "string" ? row.admission_token : null;
  }
  confirmQueued(threadId: string, inputId: string, token: unknown): void {
    // The Host must echo the nonce of the original native admission. A clock
    // timestamp cannot distinguish a historical duplicate after an NTP jump.
    const expected=this.queueAdmissionToken(threadId,inputId);
    this.db.prepare("UPDATE execution_submissions SET admission=? WHERE thread_id=? AND input_id=? AND admission='pending'")
      .run(expected && token === expected ? "accepted" : "unknown",threadId,inputId);
  }
  bindQueue(threadId: string, queueId: string, inputId: string): void {
    const existing = this.db.prepare("SELECT input_id FROM execution_queue_inputs WHERE thread_id=? AND queue_id=?").get(threadId, queueId);
    if (existing && existing.input_id !== inputId) throw new Error("Queue submission identity is immutable");
    this.db.prepare("INSERT OR IGNORE INTO execution_queue_inputs(thread_id,queue_id,input_id) VALUES(?,?,?)").run(text(threadId), text(queueId), text(inputId));
  }
  queuedInput(threadId: string, queueId: string): string | null {
    const row = this.db.prepare("SELECT input_id FROM execution_queue_inputs WHERE thread_id=? AND queue_id=?").get(threadId, queueId);
    return row ? String(row.input_id) : null;
  }
  observedStart(threadId: string, turnId: string, incarnation?: string): void {
    const existing = this.db.prepare("SELECT * FROM execution_leases WHERE thread_id=? AND turn_id=?").get(threadId, turnId);
    if (existing) {
      if (existing.input_id !== `native:${turnId}`) this.started(threadId, turnId, String(existing.input_id), incarnation);
      else if (incarnation && existing.engine_incarnation === null)
        this.db.prepare("UPDATE execution_leases SET engine_incarnation=? WHERE execution_id=?").run(incarnation, existing.execution_id!);
      return;
    }
    // A notification does not identify which start/queue won admission. Never
    // match a Turn to a pending request merely because it is the only one.
    const inputId = `native:${turnId}`;
    this.capture(threadId, inputId, { principal: null, ownership: "unknown" }, "accepted", "system");
    const id = this.begin(threadId, inputId, incarnation);
    this.db.prepare("UPDATE execution_leases SET turn_id=? WHERE execution_id=? AND state='pending'").run(turnId, id);
  }
  observedInput(threadId: string, turnId: string, inputId: string): void {
    const kind = this.inputKind(threadId, inputId);
    if (kind === "steer") return;
    if (!kind) this.capture(threadId, inputId, { principal: null,
      ownership: /^(schedule:|goal:|recovery:)/u.test(inputId) ? "unowned" : "unknown" }, "accepted", "system");
    this.started(threadId, turnId, inputId);
  }
  outcome(threadId: string, inputId: string, rejected: boolean): void {
    this.db.prepare("UPDATE execution_leases SET state=?,ended_at_ms=?,ended_at_boot_ms=? WHERE thread_id=? AND input_id=? AND state='pending'")
      .run(rejected ? "rejected" : "unknown", rejected ? Date.now() : null, rejected ? this.bootClock()?.at ?? null : null, threadId, inputId);
  }
  suspend(threadId?: string): void {
    this.db.prepare(`UPDATE execution_leases SET state='unknown' WHERE ended_at_ms IS NULL AND state IN ('active','pending')${threadId ? " AND thread_id=?" : ""}`)
      .run(...(threadId ? [threadId] : []));
  }
  unsettledThreads(): string[] {
    return this.db.prepare("SELECT DISTINCT thread_id FROM execution_leases WHERE ended_at_ms IS NULL AND state IN ('active','pending','unknown')").all().map(row => String(row.thread_id));
  }
  unsettledTargets(threadId: string): readonly { turnId: string | null; inputId: string }[] {
    return this.db.prepare("SELECT turn_id,input_id FROM execution_leases WHERE thread_id=? AND ended_at_ms IS NULL AND state IN ('active','pending','unknown')")
      .all(threadId).map(row => ({ turnId: row.turn_id as string | null, inputId: String(row.input_id) }));
  }
  reconcile(threadId: string, turns: readonly { id: string; status: string; items?: readonly unknown[] }[], engineIncarnation?: string): void {
    for (const turn of turns) {
      const inputs = originalExecutionInputIds(turn);
      if (turn.status === "inProgress" || inputs.length) {
        this.observedStart(threadId, turn.id, engineIncarnation);
        // Only the original native user input can resolve an admission gap.
        if (inputs.length) this.observedInput(threadId, turn.id, inputs[0]!);
      }
      if (["completed", "interrupted", "failed"].includes(turn.status)) this.finished(threadId, turn.id);
    }
  }
  finished(threadId: string, turnId: string): void {
    this.db.prepare("UPDATE execution_leases SET state='ended',ended_at_ms=?,ended_at_boot_ms=? WHERE thread_id=? AND turn_id=? AND state IN ('active','unknown','pending')")
      .run(Date.now(), this.bootClock()?.at ?? null, threadId, turnId);
  }
}

export type NativeExecutionState = "active" | "finished" | "unknown";
export type JobOriginQuery = Parameters<ExecutionLeaseReader["resolveJobOrigin"]>[0];

/** Personal credentials require current native execution evidence as well as
 * persisted identity. A missed completion during Gateway downtime is not a lease. */
export class LiveExecutionLeaseReader {
  readonly originClock = "boot-monotonic-v1" as const;
  constructor(private readonly reader: ExecutionLeaseReader,
    private readonly inspect: (lease: ExecutionLease) => Promise<NativeExecutionState>) {}
  async resolveJobOrigin(input: JobOriginQuery): Promise<ExecutionLeaseResolution> {
    if (this.reader.originClock !== this.originClock) return {status:"unknown"};
    const before = this.reader.resolveJobOrigin(input);
    if (before.status !== "active") return before;
    let state: NativeExecutionState;
    try { state = await this.inspect(before.lease); } catch { return { status: "unknown" }; }
    if (state === "unknown") return { status: "unknown" };
    if (state === "finished") return { status: "expired", lease: before.lease };
    // Re-read after the asynchronous boundary. Never follow a successor Turn,
    // changed process origin or a lease closed while the native read was pending.
    const after = this.reader.resolveJobOrigin(input);
    if (after.status !== "active") return after;
    return after.lease.executionId === before.lease.executionId && after.lease.generation === before.lease.generation
      ? after : { status: "unknown" };
  }
}
