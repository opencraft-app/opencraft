export interface SandboxResources {
  /** Capacity/quota requested from the selected provider, not host CPU affinity. */
  readonly cpuMillis: number;
  readonly memoryBytes: number;
}
export const DEFAULT_SANDBOX_RESOURCES: Readonly<SandboxResources> = Object.freeze({ cpuMillis: 4000, memoryBytes: 8 * 1024 ** 3 });
export interface SandboxPoolPolicy {
  readonly id: string;
  /** Admission budget for this provider, not necessarily this machine's RAM. */
  readonly capacity: SandboxResources;
  readonly defaults?: Partial<SandboxResources>;
  readonly queueLimit?: number;
  /**
   * Weaker guarantees this pool explicitly accepts. Omitted, the pool admits only
   * environments with enforced resources and complete containment.
   */
  readonly accept?: { readonly unenforcedResources?: boolean; readonly bestEffortContainment?: boolean };
}
/**
 * What a provider guarantees for one environment. Absent on an environment, it
 * means the full guarantee this contract has always required.
 */
export interface SandboxEnforcement {
  /** "enforced": the reported CPU/memory limits applied before user code ran. "unenforced": they are an admission reservation only. */
  readonly resources: "enforced" | "unenforced";
  /** "complete": close reclaims every descendant, even one that leaves its group or session. "best-effort": a self-detaching descendant can survive close. */
  readonly containment: "complete" | "best-effort";
}
export const FULL_SANDBOX_ENFORCEMENT: Readonly<SandboxEnforcement> = Object.freeze({ resources: "enforced", containment: "complete" });
export interface SandboxIdentity {
  /** Correlation/idempotency identity; never an OS PID or vendor-specific ID. */
  readonly id: string;
  readonly owner: string;
  readonly backend: string;
}
export interface SandboxCommand {
  readonly command: readonly string[];
  /** Path in the sandbox's filesystem, not implicitly a path on the Host. */
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly terminal?: { readonly cols: number; readonly rows: number };
  /** Connection-scoped lifetime for relay processes (non-terminal only). Loss of an
   * attached process's transport, or its unacknowledged termination, ends only that
   * process: `exited` rejects and `terminate()` rejects with SANDBOX_CLEANUP, but the
   * environment and its other processes stay alive; environment close still reclaims
   * it. Absent: a backend that cannot account for a lost process retires the whole
   * environment (fail closed). Host-side lifetime only; never sent to the guest. */
  readonly attached?: true;
}
export interface SandboxOutput { readonly stream: "stdout" | "stderr"; readonly data: Uint8Array }
export interface SandboxExit { readonly code: number | null; readonly signal?: string }
interface Process {
  readonly id: string;
  readonly exited: Promise<SandboxExit>;
  writeStdin(data: Uint8Array): Promise<void>;
  terminate(): Promise<void>;
}
export type SandboxProcess = (Process & { readonly kind: "process"; closeStdin(): Promise<void> }) | (Process & {
  readonly kind: "terminal";
  resize(size: { cols: number; rows: number }): Promise<void>;
});
/** Secret-free identity of one provider instance, persisted by its WorkspaceHost so a
 * restarted Host can re-attach (`SandboxBackend.attach`) instead of re-creating. */
export interface SandboxReceipt {
  /** The backend id that issued it; another backend never accepts it. */
  readonly backend: string;
  /** Provider instance identity (E2B sandbox id; a static provider's agent incarnation). */
  readonly instanceId: string;
}
/** An opaque filesystem checkpoint. Restoring it creates a new environment. */
export interface SandboxSnapshotRef {
  readonly backend: string;
  readonly id: string;
  readonly image: string;
  readonly takenAt: number;
  readonly expiresAt?: number;
}
/** Why a provider reports an environment lost: its main process exited (`exited`, code 0)
 * or failed (`crashed`, with the exit code when known), or the provider stopped it for
 * another reason (`stopped`: platform stop, idle backstop, host loss). */
export interface SandboxLoss {
  readonly reason: "exited" | "crashed" | "stopped";
  readonly code?: number;
}
export interface SandboxEnvironment {
  /** Present when the backend can re-attach to this exact instance after a Host restart. */
  readonly receipt?: SandboxReceipt;
  /** Optional provider-driven loss notification (e.g. Cloudflare `monitor()`, a container
   * exit event). Settles once, never rejects, and only for a loss the owner did not cause
   * with `close()`; without it, loss is seen only when a process cannot start. The owner
   * still calls `close()` to confirm destruction and return capacity. */
  readonly lost?: Promise<SandboxLoss>;
  /** Effective constraints reported by the backend; absent fields are unclaimed. */
  readonly resources: Readonly<SandboxResources>;
  readonly capabilities: { readonly terminal: boolean };
  readonly processLimits?: { readonly tasks: number; readonly fileDescriptorsPerProcess: number };
  /** A provider that guarantees less than FULL_SANDBOX_ENFORCEMENT must say so here. */
  readonly enforcement?: Readonly<SandboxEnforcement>;
  spawn(command: SandboxCommand, onOutput?: (output: SandboxOutput) => void): Promise<SandboxProcess>;
  /** A failed close may be retried to confirm the same cleanup, without starting new work. */
  readonly retryClose?: true;
  /** Cancel handshakes that have not yet dispatched a process when closing. */
  cancelPendingSpawns?(): void;
  /** Idempotent; resolves only after the environment and its executions are gone. */
  close(): Promise<void>;
}
export interface Sandbox extends SandboxEnvironment {
  readonly identity: SandboxIdentity;
  /** Always resolved, so consumers never present a weaker environment as isolated. */
  readonly enforcement: Readonly<SandboxEnforcement>;
  /** Present when the backend can sleep (`SandboxBackend.sleep`); afterwards the sandbox is closed. */
  sleep?(): Promise<void>;
  /** Capture the current environment's filesystem before retiring it. */
  captureSnapshot?(signal?: AbortSignal): Promise<SandboxSnapshotRef>;
}
export interface SandboxBackend {
  readonly id: string;
  /** Prepare only provider/pool control state; do not provision user environments. */
  initialize(policy: SandboxPoolPolicy, signal: AbortSignal): Promise<void>;
  /** Resources must be applied before user code runs. Do not retry unknown creation. */
  create(identity: SandboxIdentity, resources: SandboxResources, signal: AbortSignal): Promise<SandboxEnvironment>;
  /** Optional: reconnect to the instance a receipt names, with the same effective
   * resources. Never creates or replaces an instance: when the provider cannot prove
   * it is the same instance (gone, restarted, different incarnation) it rejects with
   * SANDBOX_UNAVAILABLE and the owner decides whether to create a new one and recover. */
  attach?(identity: SandboxIdentity, receipt: SandboxReceipt, resources: SandboxResources, signal: AbortSignal): Promise<SandboxEnvironment>;
  captureSnapshot?(environment: SandboxEnvironment, signal: AbortSignal): Promise<SandboxSnapshotRef>;
  /** Same admission, effective resource checks and unknown-outcome handling as create. */
  restoreSnapshot?(identity: SandboxIdentity, snapshot: SandboxSnapshotRef, resources: SandboxResources, signal: AbortSignal): Promise<SandboxEnvironment>;
  /** Optional idle sleep (workspace-host-split §3.7.2): end this Host's processes, then stop
   * the instance while keeping its retained disk. Resolves once the instance is stopped; the
   * environment is closed afterwards. Waking is `attach`/`create` and yields a new incarnation
   * whenever the provider restarts the instance. Without it, the environment stays resident. */
  sleep?(environment: SandboxEnvironment, signal: AbortSignal): Promise<void>;
  /** Optional: remove the instance a receipt names together with its retained cache (volumes).
   * Idempotent (an absent instance resolves). Workspace content is owned by Git (§3.7.1), so
   * nothing here is recoverable afterwards. Never called while the environment is in use. */
  discard?(identity: SandboxIdentity, receipt: SandboxReceipt, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}
export class SandboxFault extends Error {
  constructor(readonly code: "SANDBOX_UNAVAILABLE" | "SANDBOX_POLICY" | "SANDBOX_CAPACITY" | "SANDBOX_CLOSED" | "SANDBOX_START" | "SANDBOX_CLEANUP" | "SANDBOX_CREATION_UNCONFIRMED", message: string, options?: { readonly cause?: unknown }) {
    super(message, options); this.name = "SandboxFault";
  }
}
export class SandboxCreationFault extends SandboxFault {
  constructor(readonly outcome: "not-created" | "unknown", readonly identity?: SandboxIdentity) {
    super(outcome === "unknown" ? "SANDBOX_CREATION_UNCONFIRMED" : "SANDBOX_UNAVAILABLE",
      outcome === "unknown" ? "Sandbox creation outcome is unconfirmed; capacity retained" : "Sandbox creation was rejected before an environment was retained");
  }
}
