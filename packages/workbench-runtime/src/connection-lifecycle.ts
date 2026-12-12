import type { RecoveryClock } from "./recovery-policy";
import { recoveryNow } from "./recovery-clock";
import { retryDelayMs, wasEstablished } from "./retry-schedule";

export type ConnectionPhase = "idle" | "attempting" | "usable" | "backoff" | "blocked" | "disposed";
export interface ConnectionState<T> {
  readonly phase: ConnectionPhase;
  readonly binding: T | null;
  readonly error: Error | null;
  readonly recovering: boolean;
}
export interface ConnectionAttempt {
  readonly signal: AbortSignal;
  assertCurrent(): void;
  /** Only a new, completed boundary renews the stage budget; never the total budget. */
  progress(stage: string, timeoutMs?: number): void;
  waitForRetry(delayMs: number): void;
}
interface Attempt {
  controller: AbortController;
  promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
  timer: unknown;
  ticket: number;
  deadline: number;
  retryAllowance: number;
  stageDeadline: number;
  stage: string;
  readonly stages: Set<string>;
}

/** One writer for connection admission, revocation, readiness and retry timers.
 * Resource owners retain their own demand, data and source identities. */
export class ConnectionLifecycleOwner<T> {
  private state: ConnectionState<T> = { phase: "idle", binding: null, error: null, recovering: false };
  private attempt: Attempt | null = null;
  private retryTimer: unknown = null;
  private retryTicket = 0;
  private retryAt = Number.POSITIVE_INFINITY;
  private stableTimer: unknown = null;
  private stableTicket = 0;
  private failures = 0;
  /** When the current binding became usable; a lost established route does not escalate. */
  private usableSince: number | null = null;
  private plannedRestartUntil: number | null = null;
  private pendingWake = false;
  private lastHintAt = Number.NEGATIVE_INFINITY;
  constructor(private readonly input: {
    clock: RecoveryClock;
    run(attempt: ConnectionAttempt): Promise<T>;
    valid(binding: T): boolean;
    invalidate(): void;
    changed(): void;
    usable(binding: T): void;
    backoff(attempt: number, delayMs: number): void;
    manual(error: unknown): boolean;
    autoReconnect?: boolean;
    delaysMs?: readonly number[];
    /** Default backoff spreads reconnect storms; explicit schedules stay exact. */
    jitter?: boolean;
    random?: () => number;
    stableMs?: number;
    timeoutMs?: number;
    stageTimeoutMs?: number;
  }) {}
  get snapshot(): ConnectionState<T> { return this.state; }
  get pending(): boolean { return this.attempt !== null; }
  get reconnectAttempt(): number { return this.failures; }
  private now() { return this.input.clock.now?.() ?? recoveryNow(); }
  private cancelRetry() {
    ++this.retryTicket;
    if (this.retryTimer !== null) this.input.clock.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryAt = Number.POSITIVE_INFINITY;
  }
  private cancelStability() {
    ++this.stableTicket;
    if (this.stableTimer !== null) this.input.clock.clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }
  private retire(error: Error, invalidate: () => void): boolean {
    const previous = this.attempt;
    this.attempt = null;
    if (previous) {
      this.input.clock.clearTimeout(previous.timer);
      previous.reject(error);
    }
    // Invalidate child authority before cancellation observers can admit a successor.
    invalidate();
    previous?.controller.abort(error);
    return previous !== null;
  }
  connect(force = false, preempt = false): Promise<void> {
    if (this.state.phase === "disposed") return Promise.reject(new Error("Connection owner is disposed"));
    // Explicit demand can arrive before overdue timers on a resumed page.
    // Retiring may synchronously dispose us or admit a successor via observers.
    if (this.attempt) {
      if (preempt) this.retire(new Error("Connection attempt was superseded"), () => this.input.invalidate());
      else if (this.expired(this.attempt)) this.lost(this.timeoutError(this.attempt));
    }
    if (this.snapshot.phase === "disposed") return Promise.reject(new Error("Connection owner is disposed"));
    if (this.attempt) return this.attempt.promise;
    if (!force && this.state.phase === "usable" && this.state.binding !== null && this.input.valid(this.state.binding)) {
      return Promise.resolve();
    }
    const recovering = force || this.state.phase !== "idle";
    const invalidate = this.state.binding !== null;
    this.cancelRetry();
    this.cancelStability();
    let resolve!: () => void, reject!: (error: unknown) => void;
    const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
    // Internal triggers and observer reentry may not retain the returned promise.
    void promise.catch(() => undefined);
    if (this.pendingWake) this.lastHintAt = this.now();
    this.pendingWake = false;
    const now = this.now();
    const attempt: Attempt = { controller: new AbortController(), promise, resolve, reject, timer: null,
      ticket: 0, retryAllowance: 0, deadline: now + (this.input.timeoutMs ?? 60_000),
      stageDeadline: now + (this.input.stageTimeoutMs ?? 30_000), stage: "start", stages: new Set(["start"]) };
    this.attempt = attempt;
    this.state = { phase: "attempting", binding: null, error: null, recovering };
    const current = () => this.attempt === attempt && !attempt.controller.signal.aborted;
    const assertCurrent = () => {
      if (current() && this.expired(attempt)) this.lost(this.timeoutError(attempt));
      if (!current()) throw attempt.controller.signal.reason ?? new Error("Connection attempt was superseded");
    };
    this.armDeadline(attempt);
    // Ownership and deadline precede all observers and external I/O.
    if (invalidate) this.input.invalidate();
    this.input.changed();
    void Promise.resolve().then(async () => {
      assertCurrent();
      const binding = await this.input.run({ signal: attempt.controller.signal, assertCurrent,
        waitForRetry: delayMs => {
          assertCurrent();
          // One bounded allowance for shared cooldown; repeated notifications
          // cannot renew the network budget indefinitely.
          const allowance = Math.min(75_000, Math.max(0, Number.isFinite(delayMs) ? delayMs : 0));
          const extra = Math.max(0, allowance - attempt.retryAllowance);
          attempt.retryAllowance += extra;
          attempt.deadline += extra;
          attempt.stageDeadline += extra;
          this.armDeadline(attempt);
        },
        progress: (stage, timeoutMs = this.input.stageTimeoutMs ?? 30_000) => {
          assertCurrent();
          if (attempt.stages.has(stage)) return;
          attempt.stages.add(stage);
          attempt.stage = stage;
          attempt.stageDeadline = this.now() + timeoutMs;
          this.armDeadline(attempt);
        },
      });
      assertCurrent();
      if (!this.input.valid(binding)) throw new Error("Connection was lost before readiness commit");
      this.input.clock.clearTimeout(attempt.timer);
      this.attempt = null;
      this.pendingWake = false;
      this.state = { phase: "usable", binding, error: null, recovering };
      this.usableSince = this.now();
      this.plannedRestartUntil = null;
      const ticket = ++this.stableTicket;
      if (this.input.autoReconnect !== false) this.stableTimer = this.input.clock.setTimeout(() => {
        if (ticket !== this.stableTicket || this.state.binding !== binding || this.state.phase !== "usable") return;
        this.stableTimer = null;
        if (this.input.valid(binding)) this.failures = 0;
      }, this.input.stableMs ?? 60_000);
      attempt.resolve();
      this.input.changed();
      if (this.state.phase === "usable" && this.state.binding === binding && this.input.valid(binding)) this.input.usable(binding);
    }).catch(cause => {
      if (current()) this.lost(cause, this.input.manual(cause));
    });
    return promise;
  }
  reconnect(): Promise<void> { return this.connect(true, true); }
  lost(cause: unknown, manual = false, plannedRestart = false): void {
    if (this.state.phase === "disposed") return;
    // Later ordinary close events cannot downgrade an explicit manual block.
    if (this.state.phase === "blocked") return;
    if (this.state.phase === "backoff" && !manual) return;
    const error = cause instanceof Error ? cause : new Error("Connection is unavailable");
    // Losing a route that had been working is not a refusal: restart the
    // schedule. Repeated failures to (re)establish still escalate.
    if (!manual && this.state.phase === "usable" && wasEstablished(this.usableSince, this.now())) this.failures = 0;
    this.usableSince = null;
    this.cancelRetry();
    this.cancelStability();
    const blocked = manual || this.input.autoReconnect === false;
    const state: ConnectionState<T> = { phase: blocked ? "blocked" : "backoff", binding: null, error, recovering: true };
    this.state = state;
    if (blocked) this.pendingWake = false;
    let delayMs = 0;
    if (!blocked) {
      if (plannedRestart && this.plannedRestartUntil === null) this.plannedRestartUntil = this.now() + 30_000;
      delayMs = retryDelayMs(this.failures++, { schedule: this.input.delaysMs, jitter: this.input.jitter, random: this.input.random });
      // Repeated restart responses keep the original window until a Host is usable again.
      if (this.plannedRestartUntil !== null && this.now() < this.plannedRestartUntil) delayMs = Math.min(delayMs, 2_000);
      if (this.pendingWake) delayMs = Math.min(delayMs, Math.max(0, this.lastHintAt + 5_000 - this.now()));
      this.scheduleRetry(delayMs);
    }
    const retryTicket = this.retryTicket;
    // Retry accounting and child revocation precede abort/status observer reentry.
    this.retire(error, () => this.input.invalidate());
    if (this.state !== state) return;
    this.input.changed();
    if (this.state !== state || state.phase !== "backoff") return;
    if (this.retryTicket === retryTicket) this.input.backoff(this.failures, delayMs);
    // A retained foreground signal buys one validation, without resetting failures.
    // Recheck after observers: they may have disposed, blocked or started a retry.
    if (this.state === state && this.pendingWake && this.now() - this.lastHintAt >= 5_000)
      void this.connect(true).catch(() => undefined);
  }
  private scheduleRetry(delayMs: number, retryAt = this.now() + delayMs): void {
    this.cancelRetry();
    this.retryAt = retryAt;
    const ticket = ++this.retryTicket;
    this.retryTimer = this.input.clock.setTimeout(() => {
      if (ticket !== this.retryTicket || this.state.phase !== "backoff") return;
      this.retryTimer = null;
      this.retryAt = Number.POSITIVE_INFINITY;
      void this.connect(true).catch(() => undefined);
    }, delayMs);
  }
  private expired(attempt: Attempt): boolean {
    return this.now() >= Math.min(attempt.deadline, attempt.stageDeadline);
  }
  private timeoutError(attempt: Attempt): Error {
    return new Error(`Connection attempt timed out (${this.now() >= attempt.deadline ? "total" : attempt.stage})`);
  }
  private armDeadline(attempt: Attempt): void {
    if (attempt.timer !== null) this.input.clock.clearTimeout(attempt.timer);
    const ticket = ++attempt.ticket;
    attempt.timer = this.input.clock.setTimeout(() => {
      if (this.attempt !== attempt || attempt.ticket !== ticket) return;
      if (this.input.clock.now === undefined || this.expired(attempt)) this.lost(this.timeoutError(attempt));
      else this.armDeadline(attempt);
    }, Math.max(0, Math.min(attempt.deadline, attempt.stageDeadline) - this.now()));
  }
  admitRecoveryHint(): boolean {
    if (this.state.phase === "disposed" || this.state.phase === "blocked") return false;
    if (this.attempt) {
      this.pendingWake = true;
      // Safari may deliver foreground before overdue timers after a frozen page.
      if (this.expired(this.attempt)) this.lost(this.timeoutError(this.attempt));
      return false;
    }
    const now = this.now();
    if (now - this.lastHintAt < 5_000) {
      if (this.state.phase === "backoff") {
        this.pendingWake = true;
        const eligibleAt = this.lastHintAt + 5_000;
        if (eligibleAt < this.retryAt) {
          const delayMs = eligibleAt - now;
          this.scheduleRetry(delayMs, eligibleAt);
          this.input.backoff(this.failures, delayMs);
        }
      }
      return false;
    }
    this.lastHintAt = now;
    return true;
  }
  dispose(): void {
    if (this.state.phase === "disposed") return;
    this.cancelRetry();
    this.cancelStability();
    this.pendingWake = false;
    this.state = { phase: "disposed", binding: null, error: null, recovering: false };
    this.retire(new Error("Connection owner is disposed"), () => this.input.invalidate());
    this.input.changed();
  }
}
