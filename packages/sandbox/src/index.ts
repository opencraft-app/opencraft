import { DEFAULT_SANDBOX_RESOURCES, FULL_SANDBOX_ENFORCEMENT, SandboxCreationFault, SandboxFault, type Sandbox, type SandboxBackend, type SandboxCommand, type SandboxEnvironment, type SandboxLoss, type SandboxPoolPolicy, type SandboxReceipt, type SandboxResources, type SandboxSnapshotRef } from "./contract.js";
export * from "./contract.js";
export * from "./endpoint.js";
export * from "./uri.js";
export * from "./workspace.js";
const dimensions = ["cpuMillis", "memoryBytes"] as const;
const fault = (code: ConstructorParameters<typeof SandboxFault>[0], message: string) => new SandboxFault(code, message);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
function budget(input: SandboxResources) {
  if (!input || !dimensions.every(k => positive(input[k]))) throw fault("SANDBOX_POLICY", "Sandbox budgets must be positive safe integers");
  return Object.freeze({ cpuMillis: input.cpuMillis, memoryBytes: input.memoryBytes });
}
function enforcement(input: SandboxEnvironment["enforcement"]) {
  if (input === undefined) return FULL_SANDBOX_ENFORCEMENT;
  if (!input || !["enforced", "unenforced"].includes(input.resources) || !["complete", "best-effort"].includes(input.containment)) throw Error();
  return Object.freeze({ resources: input.resources, containment: input.containment });
}
function command(input: SandboxCommand) {
  if (!input || !input.env || !Array.isArray(input.command)) throw fault("SANDBOX_POLICY", "Invalid sandbox command");
  const entries = Object.entries(input.env);
  if (input.command.length > 4096 || entries.length > 1024
    || input.command.reduce((n, v) => n + (typeof v === "string" ? v.length : 0), 0) > 256 * 1024
    || entries.reduce((n, [k, v]) => n + k.length + (typeof v === "string" ? v.length : 0), 0) > 64 * 1024) {
    throw fault("SANDBOX_POLICY", "Sandbox command or environment exceeds its request budget");
  }
  if (!Array.isArray(input.command) || !input.command.length || !input.command[0] || input.command.some(v => typeof v !== "string" || v.includes("\0"))
    || typeof input.cwd !== "string" || !input.cwd || input.cwd.includes("\0") || !input.env
    || Object.entries(input.env).some(([k, v]) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(k) || typeof v !== "string" || v.includes("\0"))
    || input.terminal && ![input.terminal.cols, input.terminal.rows].every(v => Number.isInteger(v) && v > 0 && v <= 1000)
    || input.attached !== undefined && (input.attached !== true || input.terminal)) {
    throw fault("SANDBOX_POLICY", "Invalid sandbox command, environment or terminal");
  }
  return { command: [...input.command], cwd: input.cwd, env: { ...input.env }, ...(input.terminal ? { terminal: { ...input.terminal } } : {}),
    ...(input.attached ? { attached: true as const } : {}) };
}
/** A provider's loss report, normalized; a malformed report or a rejection is a plain stop. */
const lossOf = (loss: SandboxLoss | undefined): SandboxLoss => Object.freeze({
  reason: loss && ["exited", "crashed", "stopped"].includes(loss.reason) ? loss.reason : "stopped",
  ...(loss && Number.isSafeInteger(loss.code) ? { code: loss.code } : {}) });
const validReceipt = (value: SandboxReceipt | undefined, backend: string) => !!value && value.backend === backend
  && typeof value.instanceId === "string" && value.instanceId.length > 0 && value.instanceId.length <= 256 && !value.instanceId.includes("\0");
function validateSnapshot(value: SandboxSnapshotRef, backend: string): SandboxSnapshotRef {
  if (!value || value.backend !== backend ||
    typeof value.id !== "string" || !value.id || value.id.length > 512 || /[\x00-\x1f\x7f]/u.test(value.id) ||
    typeof value.image !== "string" || !value.image || value.image.length > 1024 || /[\x00-\x1f\x7f]/u.test(value.image) ||
    !positive(value.takenAt) || (value.expiresAt !== undefined && (!positive(value.expiresAt) || value.expiresAt <= value.takenAt)))
    throw fault("SANDBOX_UNAVAILABLE", "Invalid sandbox snapshot reference");
  return Object.freeze({ backend, id: value.id, image: value.image, takenAt: value.takenAt,
    ...(value.expiresAt === undefined ? {} : { expiresAt: value.expiresAt }) });
}
type ProvisionSource = { receipt?: SandboxReceipt; snapshot?: SandboxSnapshotRef };
interface Admission { owner: string; resources?: Partial<SandboxResources>; signal?: AbortSignal }
interface Request {
  owner: string; resources: SandboxResources; receipt?: SandboxReceipt; snapshot?: SandboxSnapshotRef; signal?: AbortSignal; controller: AbortController;
  resolve(sandbox: Sandbox): void; reject(error: unknown): void; cancel(): void;
}
export interface SandboxPool {
  createSandbox(options: { owner: string; resources?: Partial<SandboxResources>; signal?: AbortSignal }): Promise<Sandbox>;
  /** Re-attach to the instance named by a receipt the Host persisted (same admission
   * and budget as create). Rejects SANDBOX_UNAVAILABLE when the backend has no attach,
   * the receipt is another backend's, or the instance cannot be proven the same. */
  attachSandbox(options: { owner: string; receipt: SandboxReceipt; resources?: Partial<SandboxResources>; signal?: AbortSignal }): Promise<Sandbox>;
  restoreSandbox?(options: Admission & { snapshot: SandboxSnapshotRef }): Promise<Sandbox>;
  /** Remove the instance a receipt names and its retained cache (`SandboxBackend.discard`).
   * Rejects SANDBOX_UNAVAILABLE when the backend cannot discard or the receipt is another
   * backend's. The caller closes any sandbox bound to that instance first. */
  discardSandbox?(options: { owner: string; receipt: SandboxReceipt; signal?: AbortSignal }): Promise<void>;
  close(): Promise<void>;
}

/** Provider-neutral admission and lifetime. Linux and remote providers implement the same port. */
export async function createSandboxPool(input: SandboxPoolPolicy, backend: SandboxBackend): Promise<SandboxPool> {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/u.test(input.id) || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(backend.id)
    || input.queueLimit !== undefined && (!Number.isSafeInteger(input.queueLimit) || input.queueLimit < 0)
    || input.accept !== undefined && (!input.accept || typeof input.accept !== "object" || Array.isArray(input.accept)
      || Object.entries(input.accept).some(([k, v]) => !["unenforcedResources", "bestEffortContainment"].includes(k) || typeof v !== "boolean"))) throw fault("SANDBOX_POLICY", "Invalid sandbox pool policy");
  const capacity = budget(input.capacity), defaults = budget({ ...DEFAULT_SANDBOX_RESOURCES, ...input.defaults });
  if (dimensions.some(k => defaults[k] > capacity[k])) throw fault("SANDBOX_POLICY", "Default sandbox exceeds the provider pool budget");
  const policy = Object.freeze({ ...input, capacity, defaults, ...(input.accept ? { accept: Object.freeze({ ...input.accept }) } : {}) });
  const queued: Request[] = [], active = new Set<Sandbox>(), starting = new Map<Request, Promise<void>>();
  const used = { cpuMillis: 0, memoryBytes: 0 };
  let closed = false, closing: Promise<void> | undefined, uncertain = false;
  let initialized = false, initialization: Promise<void> | undefined;
  const initializationController = new AbortController();
  const ready = () => initialization ??= Promise.resolve().then(() => backend.initialize(policy, initializationController.signal)).then(() => { initialized = true; });
  const fits = (r: SandboxResources) => dimensions.every(k => used[k] + r[k] <= capacity[k]);
  const release = (r: SandboxResources) => { for (const k of dimensions) used[k] -= r[k]; drain(); };
  const provision = async (request: Request) => {
    let environment: SandboxEnvironment;
    const identity = Object.freeze({ id: globalThis.crypto.randomUUID().replaceAll("-", ""), owner: request.owner, backend: backend.id });
    try { await ready(); }
    catch (error) {
      if (error instanceof SandboxFault && error.code === "SANDBOX_CLEANUP") uncertain = true;
      release(request.resources); request.reject(fault("SANDBOX_UNAVAILABLE", "Execution environment provider could not initialize")); return;
    }
    if (closed || request.controller.signal.aborted) { release(request.resources); request.reject(fault("SANDBOX_CLOSED", "Sandbox creation was cancelled")); return; }
    if (request.receipt) {
      // Attach allocates nothing: any failure releases the budget and reports the fault.
      try {
        if (!backend.attach || !validReceipt(request.receipt, backend.id)) throw fault("SANDBOX_UNAVAILABLE", "Sandbox backend cannot re-attach this receipt");
        environment = await backend.attach(identity, request.receipt, request.resources, request.controller.signal);
      } catch (error) {
        release(request.resources);
        request.reject(error instanceof SandboxFault ? error : fault("SANDBOX_UNAVAILABLE", "Sandbox instance could not be re-attached"));
        return;
      }
    } else try {
      environment = await (request.snapshot
        ? backend.restoreSnapshot!(identity, request.snapshot, request.resources, request.controller.signal)
        : backend.create(identity, request.resources, request.controller.signal));
    }
    catch (error) {
      if (error instanceof SandboxCreationFault && error.outcome === "not-created") { release(request.resources); request.reject(error); }
      else { uncertain = true; request.reject(new SandboxCreationFault("unknown", identity)); }
      return;
    }
    let effective: Readonly<SandboxResources>, guarantee: ReturnType<typeof enforcement>;
    try {
      effective = budget(environment.resources);
      guarantee = enforcement(environment.enforcement);
      if (environment.receipt !== undefined && !validReceipt(environment.receipt, backend.id)
        || request.receipt && environment.receipt?.instanceId !== request.receipt.instanceId) throw Error();
      if (typeof environment.capabilities?.terminal !== "boolean" || environment.processLimits && (!positive(environment.processLimits.tasks) || !positive(environment.processLimits.fileDescriptorsPerProcess))) throw Error();
    } catch {
      try { await environment.close(); release(request.resources); request.reject(fault("SANDBOX_POLICY", "Sandbox backend returned invalid effective constraints")); }
      catch { uncertain = true; request.reject(fault("SANDBOX_CLEANUP", "Invalid sandbox environment could not be reclaimed")); }
      return;
    }
    let ended = false, cleanup: Promise<void> | undefined;
    const executions = new Set<Promise<unknown>>();
    const sandbox: Sandbox = {
      identity, resources: effective, enforcement: guarantee, capabilities: Object.freeze({ terminal: environment.capabilities.terminal }),
      ...(environment.receipt ? { receipt: Object.freeze({ backend: environment.receipt.backend, instanceId: environment.receipt.instanceId }) } : {}),
      ...(environment.lost ? { lost: Promise.resolve(environment.lost).then(lossOf, () => lossOf(undefined)) } : {}),
      ...(environment.processLimits ? { processLimits: Object.freeze({ tasks: environment.processLimits.tasks, fileDescriptorsPerProcess: environment.processLimits.fileDescriptorsPerProcess }) } : {}),
      async spawn(raw, onOutput) {
        if (closed || ended) throw fault("SANDBOX_CLOSED", "Sandbox is closed");
        const selected = command(raw);
        if (selected.terminal && !environment.capabilities.terminal) throw fault("SANDBOX_UNAVAILABLE", "Selected sandbox backend does not support terminals");
        const launch = environment.spawn(selected, onOutput); executions.add(launch);
        try {
          const child = await launch;
          if (closed || ended) { await child.terminate(); throw fault("SANDBOX_CLOSED", "Sandbox closed during process creation"); }
          if (selected.terminal && child.kind !== "terminal") { await child.terminate(); throw fault("SANDBOX_UNAVAILABLE", "Sandbox backend did not provide the requested terminal"); }
          return child;
        } finally { executions.delete(launch); }
      },
      close() {
        if (cleanup) return cleanup;
        ended = true;
        return cleanup = (async () => {
          environment.cancelPendingSpawns?.();
          await Promise.allSettled([...executions]);
          await environment.close();
          active.delete(sandbox); release(request.resources);
        })().catch(error => {
          if (environment.retryClose) cleanup = undefined;
          throw error;
        });
      },
      // Sleeping ends the binding like close: budget returns once the instance is stopped.
      ...(backend.sleep ? { sleep() {
        if (cleanup) return cleanup;
        ended = true;
        return cleanup = (async () => {
          await Promise.allSettled([...executions]);
          await backend.sleep!(environment, request.controller.signal);
          active.delete(sandbox); release(request.resources);
        })();
      } } : {}),
      ...(backend.captureSnapshot && backend.restoreSnapshot ? { async captureSnapshot(signal?: AbortSignal) {
        if (closed || ended || signal?.aborted) throw fault("SANDBOX_CLOSED", "Sandbox is closed");
        const capture = backend.captureSnapshot!(environment, signal ?? initializationController.signal);
        executions.add(capture);
        try {
          const snapshot = validateSnapshot(await capture, backend.id);
          if (closed || ended || signal?.aborted) throw fault("SANDBOX_CLOSED", "Sandbox closed during snapshot capture");
          return snapshot;
        } finally { executions.delete(capture); }
      } } : {}),
    };
    active.add(sandbox);
    const mismatch = dimensions.some(k => effective[k] !== request.resources[k]);
    // A weaker guarantee is admitted only where the pool policy explicitly accepts it.
    const weaker = guarantee.resources === "unenforced" && policy.accept?.unenforcedResources !== true
      || guarantee.containment === "best-effort" && policy.accept?.bestEffortContainment !== true;
    if (closed || request.controller.signal.aborted || mismatch || weaker) {
      const reason = mismatch ? "Sandbox effective resources differ from the request"
        : weaker ? "Sandbox backend guarantees less than this pool accepts" : "Sandbox creation was cancelled";
      try { await sandbox.close(); request.reject(fault(mismatch || weaker ? "SANDBOX_POLICY" : "SANDBOX_CLOSED", reason)); }
      catch { uncertain = true; request.reject(fault("SANDBOX_CLEANUP", "Late sandbox cleanup is unverified; capacity retained")); }
    } else request.resolve(sandbox);
  };
  const drain = () => {
    while (!closed && queued.length && fits(queued[0]!.resources)) {
      const request = queued.shift()!;
      for (const k of dimensions) used[k] += request.resources[k];
      const operation = provision(request); starting.set(request, operation);
      void operation.finally(() => { starting.delete(request); request.signal?.removeEventListener("abort", request.cancel); }).catch(() => {});
    }
  };
  const admit = (options: Admission, source?: ProvisionSource): Promise<Sandbox> => {
    if (closed) return Promise.reject(fault("SANDBOX_CLOSED", "Sandbox pool is closed"));
    if (typeof options.owner !== "string" || !options.owner.trim() || options.owner.length > 256 || options.owner.includes("\0")) return Promise.reject(fault("SANDBOX_POLICY", "Sandbox requires an execution owner"));
    let selected: SandboxResources;
    try { selected = budget({ ...defaults, ...options.resources }); } catch (e) { return Promise.reject(e); }
    if (dimensions.some(k => selected[k] > capacity[k])) return Promise.reject(fault("SANDBOX_CAPACITY", "Sandbox request exceeds the provider pool budget"));
    if (options.signal?.aborted) return Promise.reject(fault("SANDBOX_CLOSED", "Sandbox creation was cancelled"));
    if ((!fits(selected) || queued.length) && queued.length >= (policy.queueLimit ?? 128)) return Promise.reject(fault("SANDBOX_CAPACITY", "Sandbox admission queue is full"));
    return new Promise<Sandbox>((resolve, reject) => {
      const request: Request = { owner: options.owner, resources: selected, ...source, signal: options.signal, controller: new AbortController(), resolve, reject, cancel() {
        request.controller.abort();
        const i = queued.indexOf(request);
        if (i < 0) return;
        queued.splice(i, 1); options.signal?.removeEventListener("abort", request.cancel);
        reject(fault("SANDBOX_CLOSED", "Sandbox creation was cancelled")); drain();
      } };
      queued.push(request); options.signal?.addEventListener("abort", request.cancel, { once: true }); drain();
    });
  };
  return {
    createSandbox: options => admit(options),
    attachSandbox: options => validReceipt(options.receipt, backend.id) ? admit(options, { receipt: options.receipt })
      : Promise.reject(fault("SANDBOX_UNAVAILABLE", "Sandbox backend cannot re-attach this receipt")),
    ...(backend.captureSnapshot && backend.restoreSnapshot ? { async restoreSandbox(options: Admission & { snapshot: SandboxSnapshotRef }) {
      const snapshot = validateSnapshot(options.snapshot, backend.id);
      return admit(options, { snapshot });
    } } : {}),
    async discardSandbox(options) {
      if (closed) throw fault("SANDBOX_CLOSED", "Sandbox pool is closed");
      if (!backend.discard || !validReceipt(options?.receipt, backend.id)) throw fault("SANDBOX_UNAVAILABLE", "Sandbox backend cannot discard this receipt");
      if (typeof options.owner !== "string" || !options.owner.trim() || options.owner.length > 256 || options.owner.includes("\0")) throw fault("SANDBOX_POLICY", "Sandbox requires an execution owner");
      try { await ready(); } catch { throw fault("SANDBOX_UNAVAILABLE", "Execution environment provider could not initialize"); }
      const identity = Object.freeze({ id: globalThis.crypto.randomUUID().replaceAll("-", ""), owner: options.owner, backend: backend.id });
      await backend.discard(identity, Object.freeze({ backend: options.receipt.backend, instanceId: options.receipt.instanceId }), options.signal ?? initializationController.signal);
    },
    close() {
      if (closing) return closing;
      closed = true;
      initializationController.abort();
      for (const request of queued.splice(0)) { request.signal?.removeEventListener("abort", request.cancel); request.reject(fault("SANDBOX_CLOSED", "Sandbox pool is closed")); }
      for (const request of starting.keys()) request.controller.abort();
      return closing = (async () => {
        await Promise.allSettled([...starting.values()]);
        const results = await Promise.allSettled([...active].map(s => s.close()));
        if (uncertain || results.some(r => r.status === "rejected")) throw fault("SANDBOX_CLEANUP", "Sandbox cleanup is unverified; provider pool retained");
        if (initialized) await backend.close();
      })();
    },
  };
}
export function createSandbox(pool: SandboxPool, options: Parameters<SandboxPool["createSandbox"]>[0]): Promise<Sandbox> { return pool.createSandbox(options); }
