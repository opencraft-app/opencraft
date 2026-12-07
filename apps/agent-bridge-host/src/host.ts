import type { QueueDiscardOrigin } from "@opencraft/appserver-protocol";
import { parseQueueDiscardOrigin } from "./queue-discard-origin.js";
import { readNativeConfigurationDiagnostic } from "./codex-configuration-diagnostic.js";
import { isAbsolute } from "node:path";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import {
  createSandbox,
  createSandboxPool,
  type SandboxBackend,
  type SandboxPoolPolicy,
  type SandboxPool,
  SandboxCreationFault,
} from "@opencraft/sandbox";
import {
  BRIDGE_ERROR_CODES,
  BRIDGE_GRAMMAR_RANGE,
  BRIDGE_MAX_COMMAND_BYTES,
  BRIDGE_OUTBOX_PAGE_BYTES,
  BRIDGE_PROTOCOL_VERSION,
  isBridgeCommand,
  assertMethodAllowed,
  negotiateHandshake,
  type BridgeInitializeResult,
  type BridgeWireMessage,
} from "@opencraft/agent-bridge-protocol";
import { Storage, StorageRefusal } from "./storage.js";
import { Peer, successful } from "./peer.js";
import {
  object, identifier, isArchiveCommand, oversizedBridgeRequest, routeKey,
  type BridgeHistorySelection, type BridgeStreamMessage, type Command, type ConfirmedArchiveState, type EphemeralEvent, type EphemeralEventPage, type Generation, type Receipt,
} from "./types.js";
import { HostQueue } from "./queue.js";
import { rolloutArchiveState } from "./codex-archive-state.js";
const CODEX_RECONNECT_DELAY_MS = 1_000;
type CliFailureStage = "source" | "previous-lease" | "issue" | "reservation" | "cancelled" | "provider" | "native-configuration";
class CodexAttachmentUnavailable extends Error {
  constructor() {
    super("Codex provider attachment is unavailable");
  }
}
/** Error kinds that are definitive refusals before any native write. */
const REFUSED_BRIDGE_ERRORS = new Set([
  "auth",
  "explicit-reject",
  "frame-too-large",
  "invalid",
  "quota",
  "stale-target",
  "unsupported",
]);
/** Deterministic object encoding makes the digest independent of JSON key order. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + stable(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
function hostRefusal(command: Command, message: string): Error & { code: number; kind: string; commandId: string } {
  return Object.assign(Error(message), { code: -32602, kind: "invalid", commandId: command.commandId });
}

/**
 * A typed provider error that deterministically refuses the command means the
 * native mutation was not performed. Only an ambiguous transport/timeout or
 * an explicit `unknown-outcome` keeps custody unknown; treating stale/invalid
 * refusals as unknown would block Thread release forever.
 */
export function dispatchSettlement(response: BridgeWireMessage): "accepted" | "rejected" | "unknown" {
  if (successful(response)) return "accepted";
  if ("error" in response) return REFUSED_BRIDGE_ERRORS.has(response.error.kind) ? "rejected" : "unknown";
  return "unknown";
}

export interface ExecutionCliLease {
  environment: Readonly<Record<string, string>>;
  revoke(): Promise<void>;
  rejectBeforeStart?(): Promise<ExecutionCliLease>;
}
/** Configured by trusted Server/Host composition, never by command arguments. */
export interface ExecutionCliPort {
  reserve?(scope: { serverId: string; threadId: string }): Promise<ExecutionCliLease>;
  forward?(token: string, body: unknown): Promise<{ status: number; body: unknown }>;
  issue(source: { serverId: string; threadId: string; credential: string }): Promise<ExecutionCliLease>;
}
export interface HostOptions {
  automation?: { hostId: string; environment: string };
  executionCli?: ExecutionCliPort;
  path: string;
  policy: SandboxPoolPolicy;
  backend: SandboxBackend;
  maxSpoolBytes?: number;
  requestTimeoutMs?: number;
  startup?: {
    generations?: readonly Generation[];
    activate?: string;
    cutoverCodex?: boolean;
  };
}
interface RetainedRoute {
  generation: string | null;
  epoch: number;
  archiveState: ConfirmedArchiveState | "unconfirmed" | null;
  archivePending: boolean;
  archiveRevision: number;
  nativeId: string | null;
  queueActive?: boolean;
}
function archiveEvidence(reply: BridgeWireMessage): { state?: ConfirmedArchiveState; detached: boolean } {
  const data = "error" in reply && reply.error.kind === "explicit-reject"
    ? reply.error.data as { archiveState?: unknown; detached?: unknown } | undefined : undefined;
  const state = data?.archiveState;
  return state === "archived" || state === "active" ? { state, detached: data?.detached === true } : { detached: false };
}
interface PendingCliIssue {
  readonly commandId: string;
  cancelled?: "stop" | "session-ended";
  failedCleanup?: ExecutionCliLease;
}
export class BridgeHost {
  private readonly cliGenerations = new Map<string, string>();
  private readonly cliPending = new Map<string, PendingCliIssue>();
  private readonly cliClosedTurns = new Map<string, string>();
  private readonly cliReservations = new Map<string, { generation: string; lease: ExecutionCliLease }>();
  private readonly cliStarts = new Map<string, { observed: boolean; commandId: string }>();
  private readonly cliLeases = new Map<string, ExecutionCliLease>();
  private readonly cliRevocations = new WeakMap<ExecutionCliLease, { pending?: Promise<void> }>();
  private storage: Storage;
  private pool!: SandboxPool;
  private diagnosticPeers = new Map<string, Peer>();
  private peers = new Map<string, Promise<Peer>>();
  private readonly reconnectAfter = new Map<string, number>();
  private capabilities = new Map<string, BridgeInitializeResult["effectiveCapabilities"]>();
  private admissions = new Set<Promise<Receipt>>();
  private tasks = new Set<Promise<void>>();
  private closing = false;
  private retainedAfterCrash = new Set<string>();
  /** Native sessions a new provider process has not bound yet. */
  private readonly rebinding = new Set<string>();
  private readonly rebinds = new Map<string, { peer: Peer; operation: Promise<boolean> }>();
  /**
   * A provider that adopts released native sessions can also take back its own
   * recorded sessions after a Host restart: the native session outlived the
   * provider process. Others still require explicit native recovery.
   */
  private recoverable(id: string): boolean {
    return this.generations.get(id)?.provider.capabilities.adoption === true;
  }
  private generations = new Map<string, Generation>();
  /**
   * Generations every route has moved away from whose outbox still held
   * unacknowledged events at that moment. They are retired once an
   * acknowledgement drains them. Not durable: after a Host restart their
   * provider is never started again, so only the storage row stays.
   */
  private readonly draining = new Set<string>();
  private streamSeq = 0;
  private ephemeralBytes = 0;
  private readonly ephemeralBuffer: { event: EphemeralEvent; bytes: number }[] = [];
  private readonly streamListeners = new Set<{
    onMessage(message: BridgeStreamMessage): void;
    onClose(): void;
  }>();
  private readonly commandWaiters = new Map<string, Set<() => void>>();
  readonly incarnation = randomUUID();
  readonly queue: HostQueue;
  private publishEphemeral(raw: { route: string; generation: string; afterSeq: number; payload: unknown }): void {
    const event: EphemeralEvent = {
      streamSeq: ++this.streamSeq,
      afterSeq: raw.afterSeq,
      route: raw.route,
      generation: raw.generation,
      payload: raw.payload,
    };
    const bytes = Buffer.byteLength(JSON.stringify(raw.payload)) + raw.route.length + raw.generation.length + 64;
    this.ephemeralBuffer.push({ event, bytes });
    this.ephemeralBytes += bytes;
    while (
      this.ephemeralBuffer.length > 2048 ||
      (this.ephemeralBuffer.length > 1 && this.ephemeralBytes > 4 * 1024 * 1024)
    ) {
      const evicted = this.ephemeralBuffer.shift();
      if (evicted) this.ephemeralBytes -= evicted.bytes;
    }
    const message: BridgeStreamMessage = { kind: "ephemeral", event };
    for (const listener of this.streamListeners) {
      try { listener.onMessage(message); } catch { /* isolated subscriber */ }
    }
  }
  private notifyOutbox(high?: number): void {
    const message: BridgeStreamMessage = high === undefined ? { kind: "outbox", high: 0 } : { kind: "outbox", high };
    for (const listener of this.streamListeners) {
      try { listener.onMessage(message); } catch { /* isolated subscriber */ }
    }
  }
  private notifyCommand(commandId: string): void {
    const waiters = this.commandWaiters.get(commandId);
    if (waiters) {
      this.commandWaiters.delete(commandId);
      for (const wake of waiters) wake();
    }
    const message: BridgeStreamMessage = { kind: "command", commandId };
    for (const listener of this.streamListeners) {
      try { listener.onMessage(message); } catch { /* isolated subscriber */ }
    }
  }
  private waitForCommand(commandId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      let waiters = this.commandWaiters.get(commandId);
      if (!waiters) {
        waiters = new Set();
        this.commandWaiters.set(commandId, waiters);
      }
      const finish = () => {
        clearTimeout(timer);
        const current = this.commandWaiters.get(commandId);
        current?.delete(finish);
        if (current && current.size === 0) this.commandWaiters.delete(commandId);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      waiters.add(finish);
    });
  }
  private async settleCommand(args: {
    id: string;
    state: "accepted" | "rejected" | "unknown";
    response?: unknown;
    interactionId?: unknown;
    localStop?: boolean;
    archiveEvidence?: { state: ConfirmedArchiveState; revision: number };
    codexArchive?: boolean;
    queueDiscardOrigin?: QueueDiscardOrigin;
  }): Promise<Receipt | null> {
    const settled = await this.storage.call<Receipt | null>("settle", args);
    this.notifyCommand(args.id);
    if (
      settled && (args.archiveEvidence !== undefined || settled.response?.archiveNotificationDurable === true ||
        args.state === "accepted" && ["interaction/resolve", "session/close", "session/delete", "turn/stop"].includes(settled.method))
    ) {
      this.notifyOutbox();
    }
    return settled;
  }
  private constructor(private options: HostOptions) {
    this.storage = new Storage(options.path, "host", () => {
      this.closing = true;
      for (const waiters of this.commandWaiters.values()) for (const wake of waiters) wake();
      this.commandWaiters.clear();
      for (const listener of [...this.streamListeners]) listener.onClose();
      this.streamListeners.clear();
      if (this.pool) void this.pool.close().catch(() => {}); // retained cleanup promise is rechecked by close()
    });
    this.queue = new HostQueue(this.storage, {
      outboxWritten: (high) => this.notifyOutbox(high),
      command: async (serverId, threadId, commandId, method, params) => {
        try {
          await this.accept({ commandId, serverId, threadId, method, params });
        } catch (error) {
          // Only a refusal from admission proves this attempt never reached dispatch.
          if (error instanceof Error && REFUSED_BRIDGE_ERRORS.has((error as Error & { kind?: string }).kind ?? ""))
            throw Object.assign(error, { settlement: "rejected" });
          throw error;
        }
        for (const deadline = Date.now() + 35_000; Date.now() < deadline; ) {
          const wait = this.waitForCommand(commandId, 250);
          const receipt = await this.query(commandId);
          if (receipt && ["accepted", "rejected", "unknown"].includes(receipt.state)) return receipt;
          await wait;
        }
        throw Error("Queued delivery outcome unknown");
      },
      history: (serverId, threadId, params) => this.observe({ serverId, threadId, method: "history/read", params }, true),
      canReconcile: async (route) => (await this.queueRoute(route)).queueActive,
      recover: (route) => this.recoverRoute(route),
      isIdle: async (route) => await this.storage.call<boolean>("routeIdle", { route, forQueue: true }) && !this.cliPending.has(route),
      dispatchable: async (route) => {
        const { generation, queueActive } = await this.queueRoute(route);
        return (
          !this.closing &&
          queueActive &&
          !!generation &&
          this.generations.has(generation) &&
          (!this.retainedAfterCrash.has(generation) || this.recoverable(generation))
        );
      },
    });
  }
  static async open(options: HostOptions): Promise<BridgeHost> {
    const host = new BridgeHost(options);
    try {
      await host.storage.ready;
      host.pool = await createSandboxPool(options.policy, options.backend);
      const snapshot = await host.storage.call("snapshot");
      for (const row of snapshot.generations) if (!row.retired) host.generations.set(row.id, row.config);
      for (const generation of options.startup?.generations ?? []) await host.add(generation);
      const target = options.startup?.activate;
      let routes = snapshot.routes;
      let activeRecovery: { peer: Peer; routes: string[] } | undefined;
      if (options.startup?.cutoverCodex) {
        const provider = target && host.generations.get(target)?.provider;
        if (!target || !provider || provider.providerId !== "codex" || !provider.capabilities.adoption)
          throw Error("Codex startup cutover requires a Codex generation that supports adoption");
        // No queue or API can start the old adapter. Probe the replacement first,
        // then switch all bindings before any command or history read is admitted.
        const peer = await host.peer(target);
        if (!host.capabilities.get(target)?.adoption)
          throw Error("Codex startup cutover requires negotiated adoption");
        const replacement = await host.storage.call("activate", { id: target, expected: snapshot.current, cutoverCodex: true });
        routes = replacement.routes;
        activeRecovery = { peer, routes: replacement.activeRoutes };
      } else if (target) {
        // Preserve the restart fence for other providers during their probe.
        for (const row of routes) host.retainedAfterCrash.add(row.generation);
        await host.activate(target, snapshot.current);
      }
      for (const row of routes) {
        host.retainedAfterCrash.add(row.generation);
        host.rebinding.add(row.route);
      }
      if (activeRecovery?.routes.length)
        host.restoreActiveCodex(activeRecovery.peer, activeRecovery.routes, snapshot.epoch);
      await host.queue.resume();
      return host;
    } catch (error) {
      if (host.pool) await host.close().catch(() => {});
      else await host.storage.close().catch(() => {});
      throw error;
    }
  }
  private restoreActiveCodex(peer: Peer, routes: readonly string[], epoch: number): void {
    const task = (async () => {
      for (const route of routes) {
        if (this.closing) return;
        // Try one at a time. A failed attachment stays in rebinding for the
        // next access (or queue reconciliation) to retry.
        await this.bound(peer, route, epoch).catch(() => undefined);
      }
    })();
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
  }
  async add(config: Generation): Promise<void> {
    if (this.closing) throw Error("Host closing");
    config = structuredClone(config);
    identifier(config.id);
    identifier(config.digest);
    if (!/^[a-f0-9]{64}$/.test(config.digest) || !isAbsolute(config.artifact))
      throw Error("Absolute pinned bundle and SHA-256 required");
    const negotiation = negotiateHandshake(
      { protocolVersion: BRIDGE_PROTOCOL_VERSION, grammarRange: BRIDGE_GRAMMAR_RANGE },
      config.provider,
    );
    if (!negotiation.ok) throw Error(negotiation.error.message);
    await this.storage.call("add", config);
    this.generations.set(config.id, config);
  }
  async activate(id: string, expected: string): Promise<void> {
    if (this.closing) throw Error("Host closing");
    await this.peer(id); // no new default until sandbox and negotiation succeeded
    await this.storage.call("activate", { id, expected });
  }
  private lostCodexAttachment(id: string, peer = this.diagnosticPeers.get(id)): boolean {
    const diagnostic = peer?.diagnostic();
    return (
      this.generations.get(id)?.provider.providerId === "codex" &&
      this.recoverable(id) &&
      diagnostic?.failure === "transport" &&
      (diagnostic.nativeFault === null || diagnostic.nativeFault === "codex-native-fault:unknown:connection")
    );
  }
  private peer(id: string): Promise<Peer> {
    const pending = this.peers.get(id);
    if (pending) {
      return pending.then((peer) => {
        if (!this.lostCodexAttachment(id, peer)) {
          if (peer.diagnostic().failed && this.generations.get(id)?.provider.providerId === "codex")
            throw new CodexAttachmentUnavailable();
          return peer;
        }
        const current = this.peers.get(id);
        if (current && current !== pending) return current;
        if (this.closing || current !== pending || Date.now() < (this.reconnectAfter.get(id) ?? 0))
          throw new CodexAttachmentUnavailable();
        return this.openPeer(id, { peer, pending });
      });
    }
    return this.openPeer(id);
  }
  private openPeer(id: string, previous?: { peer: Peer; pending: Promise<Peer> }): Promise<Peer> {
    const config = this.generations.get(id);
    if (this.retainedAfterCrash.has(id) && !this.recoverable(id))
      return Promise.reject(
        Error("Retained generation requires explicit native recovery; automatic replacement refused"),
      );
    if (!config) return Promise.reject(Error("Pinned generation unavailable"));
    const launch = (async () => {
      if (previous) {
        // Drain the previous attachment before binding a new sandbox to the
        // independently owned native writer.
        await previous.peer.close();
        if (this.closing || this.generations.get(id) !== config) throw new CodexAttachmentUnavailable();
        const routes = await this.storage.call<string[]>("restorableRoutes", { generation: id });
        for (const route of routes) this.rebinding.add(route);
      }
      if (
        createHash("sha256")
          .update(await readFile(config.artifact))
          .digest("hex") !== config.digest ||
        !config.launch.command.includes(config.artifact)
      )
        throw Error("Pinned bridge artifact digest mismatch");
      const peer: Peer = new Peer(
        config,
        async (callbackId, method, params) => {
          const committed = await this.storage.call<{
            high: number;
            structuralWritten: boolean;
            attachmentDetached?: boolean;
            ephemeral: readonly { route: string; generation: string; afterSeq: number; payload: unknown }[];
          }>("callback", { generation: id, id: callbackId, method, params: object(params) });
          const p = object(params);
          const route = String(p.threadId);
          if (committed.attachmentDetached) this.rebinding.add(route);
          if (committed.structuralWritten) this.notifyOutbox(committed.high);
          for (const item of committed.ephemeral) this.publishEphemeral(item);
          // A retried legacy adoption can attach a route retained at startup.
          // Recovery already in progress clears its marker after it settles.
          if (method === "thread/identity" && !this.rebinds.has(route) && !peer.diagnostic().failed)
            this.rebinding.delete(route);
          if (method === "thread/notification" && p.method === "thread/unarchived" && committed.structuralWritten) {
            this.queue.schedule(route);
          }
          const deltas = method === "thread/delta" && Array.isArray(p.deltas) ? p.deltas : [];
          const sessionEnded = deltas.some(delta => delta.op === "session.ended");
          if (sessionEnded) await this.cancelPendingCliIssue(route, "session-ended");
          if (deltas.some(delta => delta.op === "turn.open")) {
            const start = this.cliStarts.get(route);
            if (start) start.observed = true;
          }
          const closed = deltas.find(delta => delta.op === "turn.close") as
            { nativeTurnId?: string; status?: string } | undefined;
          if (closed?.nativeTurnId) {
            void this.queue.turnClosed(route, closed.nativeTurnId, String(closed.status ?? "completed")).catch(() => {});
          }
          const terminal = sessionEnded ? "session.ended"
            : closed?.nativeTurnId && "turn.close:" + closed.nativeTurnId;
          if (terminal && this.cliClosedTurns.get(route) !== terminal) {
            this.cliClosedTurns.set(route, terminal);
            const active = this.cliLeases.get(route);
            const reserved = sessionEnded ? this.cliReservations.get(route)?.lease : undefined;
            // A durable callback does not wait for lease filesystem cleanup.
            // Keep each lease registered until its own revocation confirms.
            for (const lease of [active, reserved]) {
              if (lease) this.trackCliCleanup(this.revokeRouteLease(route, lease).catch(error => peer.abort(error, "lease-cleanup")));
            }
          }
        },
        this.options.requestTimeoutMs,
        () => {
          for (const [route, reserved] of this.cliReservations)
            if (reserved.generation === id) this.trackCliCleanup(this.revokeRouteLease(route, reserved.lease));
          for (const [route, lease] of this.cliLeases)
            if (this.cliGenerations.get(route) === id) this.trackCliCleanup(this.revokeRouteLease(route, lease));
        },
      );
      this.diagnosticPeers.set(id, peer);
      try {
        await peer.start(this.pool);
        const reply = await peer.request(`host-init:${randomUUID()}`, "initialize", {
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          grammarRange: BRIDGE_GRAMMAR_RANGE,
        });
        if (!successful(reply)) throw Error("Bridge initialize rejected");
        const result = object(reply.result);
        peer.supportsRetainedArchives = config.provider.providerId === "codex" && result.retainedArchiveRoutes === true;
        const expected = negotiateHandshake(
          { protocolVersion: BRIDGE_PROTOCOL_VERSION, grammarRange: BRIDGE_GRAMMAR_RANGE },
          config.provider,
        );
        if (
          !expected.ok ||
          result.protocolVersion !== expected.result.protocolVersion ||
          result.grammarVersion !== expected.result.grammarVersion ||
          result.approvalExecutor !== expected.result.approvalExecutor
        )
          throw Error("Invalid bridge negotiation");
        // Probe is narrowing-only; validate it against the registered upper bound.
        const caps = object(result.effectiveCapabilities);
        const upper = expected.result.effectiveCapabilities;
        for (const key of [
          "model",
          "reasoning",
          "history",
          "usage",
          "approval",
          "cliExecutable",
          "forkCheckpoint",
          "skills",
          "installation",
        ] as const)
          if (typeof caps[key] !== "boolean" || (caps[key] && !upper[key])) throw Error("Bridge widened capabilities");
        // Added later: an older bridge artifact omits them, which means unsupported.
        for (const key of ["lifecycle", "goals", "settings", "adoption"] as const) {
          caps[key] ??= false;
          if (typeof caps[key] !== "boolean" || (caps[key] && !upper[key])) throw Error("Bridge widened capabilities");
        }
        const steer = object(caps.steer);
        for (const key of ["deliveryMethods", "evidenceKinds"] as const)
          if (
            !Array.isArray(steer[key]) ||
            !(steer[key] as unknown[]).every((v) => (upper.steer[key] as readonly unknown[]).includes(v))
          )
            throw Error("Bridge widened steer capability");
        if (
          !Array.isArray(caps.inputContentTypes) ||
          !caps.inputContentTypes.every((v) => upper.inputContentTypes.includes(v))
        )
          throw Error("Invalid input types");
        const limits = object(steer.contentLimits);
        if (
          !Number.isSafeInteger(limits.maxBytes) ||
          Number(limits.maxBytes) < 1 ||
          Number(limits.maxBytes) > upper.steer.contentLimits.maxBytes ||
          !Array.isArray(limits.allowedContentTypes) ||
          !limits.allowedContentTypes.every((v) => upper.steer.contentLimits.allowedContentTypes.includes(v)) ||
          !Number.isSafeInteger(steer.maxPendingWithoutNativeId) ||
          Number(steer.maxPendingWithoutNativeId) < 1 ||
          Number(steer.maxPendingWithoutNativeId) > upper.steer.maxPendingWithoutNativeId ||
          ![upper.steer.withdrawal, "none"].includes(steer.withdrawal as any) ||
          ![upper.steer.fallbackPolicy, "reject-unknown"].includes(steer.fallbackPolicy as any)
        )
          throw Error("Invalid steer limits or policy");
        this.capabilities.set(id, {
          ...(result.effectiveCapabilities as BridgeInitializeResult["effectiveCapabilities"]),
          cliExecutable: !!this.options.executionCli && caps.cliExecutable === true,
        });
        return peer;
      } catch (error) {
        await peer.close();
        throw error;
      }
    })();
    const pending = previous
      ? launch.then(
          (peer) => {
            this.reconnectAfter.delete(id);
            return peer;
          },
          () => {
            if (this.peers.get(id) === pending) {
              this.diagnosticPeers.set(id, previous.peer);
              this.peers.set(id, previous.pending);
              this.reconnectAfter.set(id, Date.now() + CODEX_RECONNECT_DELAY_MS);
            }
            throw new CodexAttachmentUnavailable();
          },
        )
      : launch;
    this.peers.set(id, pending);
    return pending;
  }
  accept(raw: unknown): Promise<Receipt> {
    const admission = this.admit(raw);
    this.admissions.add(admission);
    void admission.finally(() => this.admissions.delete(admission)).catch(() => {});
    return admission;
  }
  private async admit(raw: unknown): Promise<Receipt> {
    if (this.closing) throw Error("Host closing");
    const { retryRejectedTurn, queueDiscardOrigin: discardOrigin, ...body } = structuredClone(object(raw));
    const command = body as unknown as Command;
    identifier(command.commandId);
    identifier(command.serverId);
    identifier(command.threadId);
    object(command.params);
    if (
      !isBridgeCommand(command.method) ||
      (command.method as string) === "initialize" ||
      command.method === "session/release"
    )
      throw Error("Unsupported command");
    // An adopted session keeps its identity: the public Thread is the native session it names.
    if (command.method === "session/adopt") {
      if (command.params.providerThreadId !== command.threadId)
        throw hostRefusal(command, "An adopted session keeps its own Thread ID");
      if (command.params.recoverActive !== undefined)
        throw hostRefusal(command, "Only the Host can recover a retained execution");
    }
    if (retryRejectedTurn !== undefined) {
      const native = object(command.params.native);
      const inputId = identifier(native.clientUserMessageId);
      const id = createHash("sha256").update(JSON.stringify([command.threadId, command.method, inputId])).digest("hex");
      if (retryRejectedTurn !== true || command.method !== "turn/start" || command.commandId !== `bridge-mutation:${id}`)
        throw hostRefusal(command, "Invalid rejected Turn retry");
    }
    const { gitEnvironment, environmentLaunch, ...legacyParams } = command.params;
    if (gitEnvironment !== undefined && (
      command.method !== "turn/start" || typeof gitEnvironment !== "object" || gitEnvironment === null ||
      Array.isArray(gitEnvironment) || Object.entries(gitEnvironment).some(([name, value]) =>
        !/^(PATH|BASH_ENV|OPENCRAFT_GIT_[A-Z0-9_]+)$/u.test(name) || typeof value !== "string" || value.includes("\0"))
    )) throw hostRefusal(command, "Invalid Git execution environment");
    if (environmentLaunch !== undefined) {
      const launch = object(environmentLaunch), locator = launch.locator;
      if (
        !["session/create", "session/fork", "turn/start"].includes(command.method) ||
        command.params.environmentLaunchRequired !== true ||
        Object.keys(launch).length !== 2 || !Object.hasOwn(launch, "key") || !Object.hasOwn(launch, "locator") ||
        typeof launch.key !== "string" || launch.key.length > 512 || launch.key.includes("\0") ||
        !locator || typeof locator !== "object" || Array.isArray(locator) ||
        Buffer.byteLength(JSON.stringify(locator)) > 4096 || JSON.stringify(locator).includes("\0")
      ) throw hostRefusal(command, "Invalid execution environment launch");
    }
    if (command.params.environmentLaunchRequired !== undefined && command.params.environmentLaunchRequired !== true)
      throw hostRefusal(command, "Invalid execution environment launch");
    // The session MCP configuration, Git seal and opaque ENV launch reference are
    // launch material. They are never persisted or mixed into idempotency: a
    // replay after custody loss cannot reuse a lease-bound staged capsule.
    const { sessionMcp: _sessionMcp, ...turnParams } = legacyParams;
    const durableParams = retryRejectedTurn === true ? turnParams : legacyParams;
    const durableCommand = { ...command, params: durableParams };
    const serialized = stable(durableCommand);
    if (Buffer.byteLength(gitEnvironment === undefined && durableParams === legacyParams ? serialized : stable(command)) > BRIDGE_MAX_COMMAND_BYTES) throw oversizedBridgeRequest(BRIDGE_MAX_COMMAND_BYTES);
    const digest = createHash("sha256").update(serialized).digest("hex");
    const legacyDigest = retryRejectedTurn === true
      ? createHash("sha256").update(stable({ ...command, params: legacyParams })).digest("hex")
      : undefined;
    const route = routeKey(command.serverId, command.threadId);
    const queueDiscardOrigin = command.method === "session/delete"
      ? parseQueueDiscardOrigin(discardOrigin, command.commandId) : undefined;
    if (command.method === "session/fork") {
      const source = routeKey(command.serverId, identifier(command.params.sourceThreadId));
      const { generation } = await this.retainedRoute(source);
      if (generation && this.generations.get(generation)?.provider.providerId === "codex") await this.migrate(source);
    }
    if (command.method === "session/resume") {
      const state = await this.storage.call<{ nativeSession: { native_id: string; restorable: number } | null }>(
        "threadState",
        { route },
      );
      const native = state.nativeSession;
      const requested = command.params?.providerThreadId ?? command.params?.nativeSessionId;
      if (!native) throw hostRefusal(command, "Thread has no recorded native session");
      if (native.restorable !== 1) throw hostRefusal(command, "Recorded native session is not restorable");
      if (requested !== undefined && native.native_id !== requested)
        throw hostRefusal(command, "Resume id does not match the recorded restorable native session");
    }
    // Archive changes address the retained rollout on its current generation.
    if (isArchiveCommand(command.method) || command.method === "turn/start" || this.rebinding.has(route))
      await this.migrate(route);
    const result = await this.storage.call<{ receipt: Receipt; fresh: boolean }>("admit", {
      command: durableCommand,
      digest,
      legacyDigest,
      retryRejectedTurn,
      route,
      maxSpoolBytes: this.options.maxSpoolBytes ?? 64 * 1024 ** 2,
    }).catch((error: unknown) => {
      if (error instanceof StorageRefusal) throw hostRefusal(command, error.message);
      throw error;
    });
    if (result.fresh) {
      const task = this.dispatch({ ...command, commandId: result.receipt.commandId }, result.receipt, queueDiscardOrigin).finally(() => {
        if (!this.closing && (isArchiveCommand(command.method) || command.method === "session/delete"))
          this.queue.schedule(route);
      });
      this.tasks.add(task);
      void task.finally(() => this.tasks.delete(task)).catch(() => {});
    }
    return result.receipt; // admission is durable, never waits for native response
  }
  /**
   * After replacing a provider, bind a route's recorded native session in the new
   * process before using the live session. A detached archive keeps its marker
   * until unarchive and a later active use can restore execution.
   */
  private bound(peer: Peer, route: string, epoch: number, admittingArchive = false): Promise<boolean> {
    if (!this.rebinding.has(route)) return Promise.resolve(true);
    const pending = this.rebinds.get(route);
    if (pending?.peer === peer) {
      if (!admittingArchive) return pending.operation;
      return pending.operation.then(bound => bound || this.bound(peer, route, epoch, admittingArchive));
    }
    const operation = (async () => {
      const codex = peer.config.provider.providerId === "codex";
      const retained = codex ? await this.retainedRoute(route) : undefined;
      if (retained && (retained.archiveState !== "active" || (retained.archivePending && !admittingArchive))) return false;
      const state = await this.storage.call<{
        state: { openTurns?: Record<string, unknown> };
        nativeSession: { native_id: string; restorable: number } | null;
      }>("threadState", { route });
      const native = state.nativeSession;
      if (native && native.restorable === 1) {
        // Turns this Host still holds open ended natively while no provider process watched them.
        const openTurns = Object.keys(state.state.openTurns ?? {});
        const reply = await peer.request(`host-recover:${randomUUID()}`, "session/adopt", {
          threadId: route,
          providerThreadId: native.native_id,
          openTurns,
          ...(codex ? { recoverActive: true } : {}),
          executionEpoch: epoch,
        });
        if (retained && archiveEvidence(reply).state === "archived") {
          const high = await this.storage.call<number | undefined>("reconcileRetainedArchive", {
            route, generation: peer.config.id, revision: retained.archiveRevision, state: "archived",
          });
          if (high !== undefined) this.notifyOutbox(high);
          return false;
        }
        if (!successful(reply))
          throw Object.assign(
            Error(`Native session recovery was refused: ${"error" in reply ? reply.error.message : "no result"}`),
            { code: -32006, kind: "explicit-reject" },
          );
      }
      if (retained && (await this.retainedRoute(route)).archiveState !== "active") return false;
      if (!peer.diagnostic().failed) this.rebinding.delete(route);
      return true;
    })().finally(() => {
      if (this.rebinds.get(route)?.operation === operation) this.rebinds.delete(route);
    });
    this.rebinds.set(route, { peer, operation });
    return operation;
  }
  private readonly migrations = new Map<string, { operation: Promise<void>; archivedOnly: boolean }>();
  /**
   * Move an idle route from an older generation to the current one, so provider
   * updates reach existing Threads: the old provider releases the native
   * session (nothing ends), the current one adopts it, then the binding moves.
   * Both generations must declare adoption. Any refusal leaves the route where
   * it is; it simply runs on its generation and is tried again at its next turn.
   */
  private migrate(route: string, archivedOnly = false): Promise<void> {
    const pending = this.migrations.get(route);
    if (pending) {
      if (archivedOnly || !pending.archivedOnly) return pending.operation;
      return pending.operation.then(() => this.migrate(route));
    }
    const operation = (async () => {
      type Candidate = { generation: string | null; current: string; archiveState?: ConfirmedArchiveState | "unconfirmed"; nativeId: string | null; busy: boolean };
      let state = await this.storage.call<Candidate>("migration", { route });
      if (archivedOnly && state.archiveState === "active") return;
      // Reads and resumes the window sends just before a turn settle quickly; wait for them, not for work.
      for (let attempt = 0; state.archiveState === "active" && state.busy && state.generation !== state.current && attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        state = await this.storage.call<Candidate>("migration", { route });
      }
      if (state.busy && state.generation !== state.current) process.stderr.write("host-migration-skipped:busy\n");
      const from = state.generation,
        to = state.current;
      if (
        !from ||
        !to ||
        from === to ||
        state.busy ||
        this.cliPending.has(route) ||
        !state.nativeId ||
        !this.recoverable(from) ||
        !this.recoverable(to)
      )
        return;
      if (state.archiveState !== "active") {
        if (this.generations.get(from)?.provider.providerId !== "codex") return;
        const target = await this.peer(to);
        if (!target.supportsRetainedArchives) return;
        await this.storage.call("beginArchiveMigration", { route, from, to });
        try {
          const inspected = await target.request(`host-migrate:${randomUUID()}`, "history/read", {
            threadId: route, view: "thread", includeTurns: false, retainedNativeSessionId: state.nativeId,
          });
          if (!successful(inspected)) return;
          const inspectedThread = object(object(inspected.result).thread);
          if (inspectedThread.id !== state.nativeId) return;
          const notification = await this.storage.call<{ high: number; active: boolean } | undefined>(
            "rebindRoute", {
              route, from, to, detachedArchive: true, inspectedThread,
              inspectedState: rolloutArchiveState(inspectedThread),
            },
          );
          this.rebinding.add(route);
          if (notification) {
            this.notifyOutbox(notification.high);
            if (notification.active) this.queue.schedule(route);
          }
        } finally {
          await this.storage.call("endArchiveMigration", { route });
        }
        if (!(await this.retireUnused(from))) this.draining.add(from);
        return;
      }
      const previous = this.peers.get(from);
      const old = previous ? await previous.catch(() => undefined) : undefined;
      const restarted = this.rebinding.has(route);
      // A provider that never bound it in this process (Host restart) has nothing to release.
      if (old && !restarted) {
        const released = await old.request(`host-migrate:${randomUUID()}`, "session/release", { threadId: route });
        if (!successful(released)) {
          process.stderr.write(`host-migration-skipped:release:${"error" in released ? released.error.message : ""}\n`);
          return;
        }
      }
      const readopt = async () => {
        if (old && !restarted)
          await old
            .request(`host-migrate:${randomUUID()}`, "session/adopt", {
              threadId: route,
              providerThreadId: state.nativeId,
              openTurns: [],
            })
            .catch(() => undefined);
      };
      // The binding moves first: the adopting provider's identity callback must come from the owner.
      try {
        await this.storage.call("rebindRoute", { route, from, to });
      } catch {
        await readopt();
        return;
      }
      const current = await this.peer(to);
      const adopted = await current
        .request(`host-migrate:${randomUUID()}`, "session/adopt", {
          threadId: route,
          providerThreadId: state.nativeId,
          openTurns: [],
          executionEpoch: (await this.storage.call<{ epoch: number }>("observationRoute", { route })).epoch,
        })
        .catch(() => undefined);
      if (!adopted || !successful(adopted)) {
        process.stderr.write(
          `host-migration-skipped:adopt:${adopted && "error" in adopted ? adopted.error.message : "no answer"}\n`,
        );
        // Back to where it was; a failed hand-back is recovered on the route's next use.
        await this.storage.call("rebindRoute", { route, from: to, to: from }).catch(() => undefined);
        await readopt();
        return;
      }
      this.rebinding.delete(route);
      if (!(await this.retireUnused(from))) this.draining.add(from);
    })()
      .catch((error) => {
        process.stderr.write(
          `host-migration-skipped:${error instanceof Error ? error.message.slice(0, 200) : "unknown"}\n`,
        );
      })
      .finally(() => {
        this.migrations.delete(route);
        return this.drain();
      });
    this.migrations.set(route, { operation, archivedOnly });
    return operation;
  }
  private queueRoute(route: string): Promise<{ generation: string | null; epoch: number; queueActive: boolean }> {
    return this.storage.call("observationRoute", { route, forQueue: true });
  }
  private retainedRoute(route: string, forQueue = false, forHistory = false): Promise<RetainedRoute> {
    return this.storage.call("observationRoute", { route, forQueue, forHistory, includeNative: true });
  }
  /** Restore a native attachment before the queue judges whether the route is idle. */
  private async recoverRoute(route: string): Promise<void> {
    if (this.rebinding.has(route)) await this.migrate(route);
    const binding = await this.storage.call<{ generation: string | null; epoch: number }>("observationRoute", {
      route,
    });
    if (!binding.generation || (!this.rebinding.has(route) && !this.lostCodexAttachment(binding.generation))) return;
    if (!(await this.bound(await this.peer(binding.generation), route, binding.epoch)))
      throw Error("Thread archive state prevents queue recovery");
  }
  private async cancelPendingCliIssue(route: string, reason: NonNullable<PendingCliIssue["cancelled"]>): Promise<void> {
    const pending = this.cliPending.get(route);
    if (!pending) return;
    if (!pending.cancelled || reason === "session-ended") pending.cancelled = reason;
    // The command has not been dispatched. Its receipt can settle before
    // the separate responsibility to reclaim the in-flight lease.
    await this.rejectCliCommand(pending.commandId, "cancelled");
  }
  private rejectCliCommand(commandId: string, cliStage: CliFailureStage): Promise<Receipt | null> {
    return this.settleCommand({
      id: commandId,
      state: "rejected",
      response: {
        jsonrpc: "2.0",
        id: "host-command:" + commandId,
        error: { code: -32001, kind: "unsupported", message: "cliUnavailable", data: { cliStage } },
      },
    });
  }
  private trackCliCleanup(task: Promise<void>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task)).catch(() => {});
  }
  private revokeCliLease(lease: ExecutionCliLease): Promise<void> {
    const revocation = this.cliRevocations.get(lease) ?? {};
    this.cliRevocations.set(lease, revocation);
    return revocation.pending ??= Promise.resolve().then(() => lease.revoke()).catch(error => {
      revocation.pending = undefined;
      throw error;
    });
  }
  private async revokeRouteLease(route: string, lease: ExecutionCliLease): Promise<void> {
    await this.revokeCliLease(lease);
    if (this.cliLeases.get(route) === lease) {
      this.cliLeases.delete(route);
      this.cliGenerations.delete(route);
    }
    if (this.cliReservations.get(route)?.lease === lease) this.cliReservations.delete(route);
  }
  private finishPendingCliIssue(route: string, pending: PendingCliIssue, peer?: Peer): void {
    if (pending.failedCleanup || this.cliPending.get(route) !== pending) return;
    this.cliPending.delete(route);
    // A stopped pre-dispatch start has no native terminal event to wake the queue.
    if (pending.cancelled === "stop" && !this.closing && !peer?.diagnostic().failed)
      this.queue.schedule(route);
  }
  private async revokeUnsentCliLease(pending: PendingCliIssue, lease: ExecutionCliLease): Promise<void> {
    try { await this.revokeCliLease(lease); }
    catch (error) { pending.failedCleanup = lease; throw error; }
  }
  private async retryUnsentCliCleanup(route: string, pending: PendingCliIssue, peer?: Peer): Promise<void> {
    const lease = pending.failedCleanup;
    if (!lease) return;
    await this.revokeCliLease(lease);
    pending.failedCleanup = undefined;
    this.finishPendingCliIssue(route, pending, peer);
  }
  private async discardUnsentCliLease(receipt: Receipt, pending: PendingCliIssue, peer: Peer, lease: ExecutionCliLease): Promise<void> {
    const canRestore = () => pending.cancelled === "stop" && !this.closing && !peer.diagnostic().failed;
    if (!lease.rejectBeforeStart || !canRestore()) return this.revokeUnsentCliLease(pending, lease);
    let reserved: ExecutionCliLease;
    try { reserved = await lease.rejectBeforeStart(); }
    catch { return this.revokeUnsentCliLease(pending, lease); }
    if (canRestore()) this.cliReservations.set(receipt.route, { generation: receipt.generation, lease: reserved });
    else await this.revokeUnsentCliLease(pending, reserved);
  }
  private async dispatch(command: Command, receipt: Receipt, queueDiscardOrigin?: QueueDiscardOrigin): Promise<void> {
    let dispatched = false;
    const recordDispatch = async () => {
      await this.storage.call("dispatch", { id: command.commandId });
      dispatched = true;
    };
    try {
      let peer: Peer;
      try {
        peer = await this.peer(receipt.generation);
      } catch (error) {
        if (!(error instanceof CodexAttachmentUnavailable)) throw error;
        // Attachment negotiation failed before this command was sent.
        await this.settleCommand({
          id: command.commandId,
          state: "rejected",
          response: {
            jsonrpc: "2.0",
            id: `host-command:${command.commandId}`,
            error: { code: -32006, kind: "explicit-reject", message: error.message },
          },
        });
        return;
      }
      const admission = assertMethodAllowed(this.capabilities.get(receipt.generation)!, command.method);
      if (!admission.ok) {
        await this.settleCommand({ id: command.commandId, state: "rejected" });
        return;
      }
      if (command.params.environmentLaunchRequired === true && command.params.environmentLaunch === undefined) {
        // Recovery must never silently run a Human creation/Turn without the
        // lease-bound delivery that was deliberately excluded from durability.
        await this.settleCommand({
          id: command.commandId,
          state: "rejected",
          response: {
            jsonrpc: "2.0",
            id: `host-command:${command.commandId}`,
            error: { code: -32084, kind: "explicit-reject", message: "Execution environment unavailable" },
          },
        });
        return;
      }
      const codex = peer.config.provider.providerId === "codex";
      const codexArchive = codex && isArchiveCommand(command.method);
      const forkSource = command.method === "session/fork"
        ? routeKey(command.serverId, identifier(command.params.sourceThreadId)) : undefined;
      if (codex && forkSource !== undefined) {
        const source = await this.retainedRoute(forkSource);
        if (source.generation !== receipt.generation || source.archiveState !== "active" || source.archivePending ||
          !(await this.bound(peer, forkSource, source.epoch)))
          throw Error("Fork source execution is unavailable");
      }
      const retainedDelete = peer.supportsRetainedArchives && command.method === "session/delete"
        ? await this.retainedRoute(receipt.route) : undefined;
      const detachedDeleteId = retainedDelete?.archiveState === "archived" ? retainedDelete.nativeId : null;
      let archiveRoute: RetainedRoute | undefined;
      if (codexArchive && peer.supportsRetainedArchives) {
        // Archive changes operate on the recorded rollout before any live
        // recovery. Let a recovery that already started settle first.
        await this.rebinds.get(receipt.route)?.operation.catch(() => undefined);
        archiveRoute = await this.retainedRoute(receipt.route);
      } else if (!detachedDeleteId && !["session/create", "session/fork", "session/adopt"].includes(command.method)) {
        try {
          if (!(await this.bound(peer, receipt.route, receipt.epoch, codexArchive)))
            throw Error("Thread archive state prevents session recovery");
        } catch (error) {
          // Nothing was sent for this command: the session was not bound.
          await this.settleCommand({
            id: command.commandId,
            state: "rejected",
            response: {
              jsonrpc: "2.0",
              id: `host-command:${command.commandId}`,
              error: {
                code: -32006,
                kind: "explicit-reject",
                message: error instanceof Error ? error.message : "Session recovery refused",
              },
            },
          });
          return;
        }
      }
      if (command.method === "turn/stop" && command.params.expectedTurnId === undefined && command.params.turnId === undefined) {
        const pending = this.cliPending.get(receipt.route);
        if (pending &&
            await this.storage.call<boolean>("routeIdle", { route: receipt.route, excludingCommandId: pending.commandId }) &&
            this.cliPending.get(receipt.route) === pending) {
          await this.cancelPendingCliIssue(receipt.route, "stop");
          try { await this.retryUnsentCliCleanup(receipt.route, pending, peer); }
          catch { await this.rejectCliCommand(command.commandId, "previous-lease"); return; }
          await this.settleCommand({
            id: command.commandId,
            state: "accepted",
            localStop: true,
            response: { jsonrpc: "2.0", id: "host-command:" + command.commandId, result: { stopped: true } },
          });
          return;
        }
      }
      let cliEnvironment: Readonly<Record<string, string>> | undefined;
      let issuedTurnCli = false;
      if (
        ["session/create", "session/fork", "session/adopt"].includes(command.method) &&
        this.options.executionCli?.reserve &&
        this.capabilities.get(receipt.generation)?.cliExecutable
      ) {
        try {
          const lease = await this.options.executionCli.reserve({
            serverId: command.serverId,
            threadId: command.threadId,
          });
          if (this.closing || peer.diagnostic().failed) {
            await this.revokeCliLease(lease);
            throw Error("CLI owner unavailable");
          }
          this.cliReservations.set(receipt.route, { generation: receipt.generation, lease });
          cliEnvironment = lease.environment;
        } catch {
          await this.rejectCliCommand(command.commandId, "reservation");
          return;
        }
      }
      // The Host's own queue delivery carries no execution-CLI credential (signed credentials are
      // never persisted): it runs as an ordinary turn without the CLI rather than being refused.
      // Every other turn/start still requires its credential and fails closed without it.
      const queuedWithoutSource =
        command.commandId.startsWith("queue-start:") && command.params.executionSource === undefined;
      if (
        command.method === "turn/start" &&
        this.options.executionCli &&
        this.capabilities.get(receipt.generation)?.cliExecutable &&
        !queuedWithoutSource
      ) {
        const pending: PendingCliIssue = { commandId: command.commandId };
        let cliStage: CliFailureStage = "source";
        try {
          const credential = command.params.executionSource;
          if (typeof credential !== "string" || credential.length > 4096) throw Error("cliUnavailable");
          cliStage = "previous-lease";
          const reserved = this.cliReservations.get(receipt.route)?.lease;
          if (this.cliLeases.has(receipt.route) || this.cliPending.has(receipt.route) ||
              (reserved && this.cliRevocations.has(reserved))) throw Error("cliUnavailable");
          this.cliPending.set(receipt.route, pending);
          cliStage = "issue";
          const lease = await this.options.executionCli.issue({
            serverId: command.serverId,
            threadId: command.threadId,
            credential,
          });
          cliStage = "cancelled";
          if (this.cliReservations.get(receipt.route)?.lease === reserved) this.cliReservations.delete(receipt.route);
          const mayDispatch = () => !pending.cancelled && !this.closing && !peer.diagnostic().failed;
          let ready = false;
          try {
            if (mayDispatch()) {
              await recordDispatch();
              ready = mayDispatch();
            }
          } finally {
            if (!ready) await this.discardUnsentCliLease(receipt, pending, peer, lease);
          }
          if (!ready) throw Error("cliUnavailable");
          this.cliLeases.set(receipt.route, lease);
          this.cliGenerations.set(receipt.route, receipt.generation);
          cliEnvironment = lease.environment;
          issuedTurnCli = true;
        } catch {
          await this.rejectCliCommand(command.commandId, cliStage);
          return;
        } finally {
          this.finishPendingCliIssue(receipt.route, pending, peer);
        }
      }
      const {
        executionSource: _executionSource, gitEnvironment, environmentLaunch, environmentLaunchRequired: _environmentLaunchRequired,
        retainedNativeSessionId: _retainedNativeSessionId, ...providerParams
      } = command.params;
      if (gitEnvironment !== undefined) {
        if (this.generations.get(receipt.generation)?.provider.providerId !== "codex") {
          await this.rejectCliCommand(command.commandId, "provider");
          return;
        }
        const git = gitEnvironment as Record<string, string>;
        // Preserve the Thread CLI shim and the Git interceptor in the same
        // shell PATH. Both authorities supply absolute paths.
        const paths = [git.OPENCRAFT_GIT_BIN, cliEnvironment?.PATH, git.PATH];
        const path = [...new Set(paths.flatMap(value => value?.split(":") ?? []))].join(":");
        cliEnvironment = { ...cliEnvironment, ...git, ...(path ? { PATH: path } : {}) };
      }
      if (forkSource !== undefined) providerParams.sourceThreadId = forkSource;
      // Recovery treats only committed dispatches as potentially sent.
      if (!dispatched) await recordDispatch();
      const start = command.method === "turn/start" ? { observed: false, commandId: command.commandId } : undefined;
      if (start) this.cliStarts.set(receipt.route, start);
      const retainedNativeSessionId = archiveRoute?.nativeId ?? detachedDeleteId ?? undefined;
      let response = await peer.request(`host-command:${command.commandId}`, command.method, {
        ...providerParams,
        ...(retainedNativeSessionId !== undefined ? { retainedNativeSessionId } : {}),
        ...(cliEnvironment ? { cliEnvironment } : {}),
        ...(environmentLaunch !== undefined ? { environmentLaunch } : {}),
        ...(cliEnvironment || command.params.sessionMcp !== undefined || environmentLaunch !== undefined
          ? {
              cliPreparationDeadlineMs: (() => {
                const requestTimeoutMs = this.options.requestTimeoutMs ?? 30000;
                return (
                  Date.now() +
                  (requestTimeoutMs <= 10000
                    ? Math.max(1, Math.floor(requestTimeoutMs / 2))
                    : Math.min(25000, requestTimeoutMs - 5000))
                );
              })(),
            }
          : {}),
        threadId: receipt.route,
        executionEpoch: receipt.epoch,
      });
      if (command.method === "turn/start" && "error" in response) {
        const legacyCliError = response.error.message === "cliUnavailable";
        const data = response.error.data;
        const nativeConfiguration = this.generations.get(receipt.generation)?.provider.providerId === "codex" &&
          (legacyCliError || response.error.code === -32084) &&
          data && typeof data === "object" && "nativeConfiguration" in data
          ? readNativeConfigurationDiagnostic(data.nativeConfiguration) : undefined;
        if (legacyCliError || nativeConfiguration) {
          const { data: _raw, ...error } = response.error;
          const cliStage: CliFailureStage | undefined = legacyCliError && issuedTurnCli ? "native-configuration" : undefined;
          response = { ...response, error: {
            ...error,
            message: legacyCliError && !issuedTurnCli ? "Execution configuration unavailable" : error.message,
            ...(cliStage || nativeConfiguration ? { data: {
              ...(cliStage ? { cliStage } : {}), ...(nativeConfiguration ? { nativeConfiguration } : {}),
            } } : {}),
          } };
          if (nativeConfiguration)
            console.warn("[codex-native]", JSON.stringify({ event: "turn-configuration-rejected", ...nativeConfiguration }));
        }
      }
      let state = dispatchSettlement(response);
      if (start && this.cliStarts.get(receipt.route) === start) this.cliStarts.delete(receipt.route);
      if (state === "rejected" && start?.observed) state = "unknown";
      const evidence = codexArchive && state === "rejected" ? archiveEvidence(response) : undefined;
      if (codexArchive && "result" in response &&
        (response.result as { attachmentDetached?: unknown } | null)?.attachmentDetached === true) {
        const { attachmentDetached: _, ...result } = object(response.result);
        response = { ...response, result };
        this.rebinding.add(receipt.route);
      }
      if (evidence?.detached) this.rebinding.add(receipt.route);
      const sessionClosed = state === "accepted" && (command.method === "session/close" || command.method === "session/delete");
      if (sessionClosed) this.rebinding.delete(receipt.route);
      if (sessionClosed) await this.cancelPendingCliIssue(receipt.route, "session-ended");
      await this.settleCommand({
        id: command.commandId,
        response,
        state,
        interactionId: command.params.interactionId,
        archiveEvidence: evidence?.state !== undefined && archiveRoute ? { state: evidence.state, revision: archiveRoute.archiveRevision } : undefined,
        codexArchive,
        queueDiscardOrigin,
      });
      if (
        (["session/create", "session/fork", "session/adopt"].includes(command.method) && state === "rejected") ||
        sessionClosed
      ) {
        const reserved = this.cliReservations.get(receipt.route);
        if (reserved) await this.revokeRouteLease(receipt.route, reserved.lease);
      }
      if (state === "rejected" && ["session/create", "session/fork", "session/adopt"].includes(command.method)) {
        const failure =
          "error" in response ? (response.error.data as { failure?: unknown } | undefined)?.failure : undefined;
        // Only failures that leave no resumable native session release the
        // fresh route binding. pending/exists/locked/orphaned keep it so the
        // client can resume or explicitly recover the same native session.
        if (failure === "invalid" || failure === "unavailable" || failure === "orphaned") {
          await this.storage.call("abandon", { route: receipt.route, id: command.commandId }).catch(() => {});
        }
      }
      if (
        (state === "rejected" && command.method === "turn/start" && cliEnvironment !== undefined) ||
        (command.method === "turn/stop" && state === "accepted") ||
        sessionClosed
      ) {
        const lease = this.cliLeases.get(receipt.route);
        if (lease) {
          if (state === "rejected" && command.method === "turn/start" && lease.rejectBeforeStart && !this.cliRevocations.has(lease)) {
            const reserved = await lease.rejectBeforeStart();
            if (this.closing || peer.diagnostic().failed) {
              await this.revokeCliLease(reserved);
              throw Error("CLI owner unavailable");
            }
            this.cliReservations.set(receipt.route, { generation: receipt.generation, lease: reserved });
            if (this.cliLeases.get(receipt.route) === lease) {
              this.cliLeases.delete(receipt.route);
              this.cliGenerations.delete(receipt.route);
            }
          } else await this.revokeRouteLease(receipt.route, lease);
        }
      }
    } catch {
      if (this.cliStarts.get(receipt.route)?.commandId === command.commandId) this.cliStarts.delete(receipt.route);
      await this.settleCommand(dispatched ? { id: command.commandId, state: "unknown" } : {
        id: command.commandId,
        state: "rejected",
        response: {
          jsonrpc: "2.0",
          id: "host-command:" + command.commandId,
          error: { kind: "explicit-reject", code: BRIDGE_ERROR_CODES.explicitReject, message: "Bridge Host could not dispatch the command" },
        },
      });
    }
  }
  scriptCapabilities() {
    return this.options.automation
      ? { ...this.options.automation, permissionProfile: "sandbox-policy:" + this.options.policy.id }
      : null;
  }
  async script(raw: unknown): Promise<unknown> {
    const body = object(raw),
      capabilities = this.scriptCapabilities();
    if (
      this.closing ||
      !capabilities ||
      body.hostId !== capabilities.hostId ||
      body.environment !== capabilities.environment ||
      body.permissionProfile !== capabilities.permissionProfile
    )
      throw Error("Automation sandbox authority unavailable");
    if (
      Object.keys(body).some(
        (key) => !["key", "hostId", "environment", "permissionProfile", "cwd", "argv"].includes(key),
      )
    )
      throw Error("Invalid script fields");
    const key = identifier(body.key);
    const bounded = (value: unknown) => {
      if (typeof value !== "string" || value.length > 4096 || value.includes("\0"))
        throw Error("Invalid script argument");
      return value;
    };
    const cwd = bounded(body.cwd);
    if (!isAbsolute(cwd)) throw Error("Absolute script cwd required");
    if (!Array.isArray(body.argv) || body.argv.length < 1 || body.argv.length > 64) throw Error("Invalid script argv");
    const argv = body.argv.map(bounded);
    if (!argv[0]) throw Error("Script executable required");
    const digest = createHash("sha256")
      .update(JSON.stringify([capabilities, cwd, argv]))
      .digest("hex");
    const receipt = await this.storage.call("scriptAdmit", { key, digest });
    if (receipt.fresh) {
      const task = this.runScript(key, cwd, argv);
      this.tasks.add(task);
      void task.finally(() => this.tasks.delete(task)).catch(() => {});
    }
    return receipt;
  }
  private async runScript(key: string, cwd: string, argv: string[]): Promise<void> {
    let sandbox: Awaited<ReturnType<typeof createSandbox>> | undefined;
    let state = "unknown",
      result: unknown,
      started = false;
    try {
      await this.storage.call("scriptSettle", { key, state: "running" });
      sandbox = await createSandbox(this.pool, { owner: "automation:" + key });
      let stdout = "",
        stderr = "",
        bytes = 0,
        truncated = false;
      const process = await sandbox.spawn({ command: argv, cwd, env: {} }, (output) => {
        const remaining = Math.max(0, 64 * 1024 - bytes),
          data = Buffer.from(output.data);
        const text = data.subarray(0, remaining).toString("utf8");
        bytes += Math.min(remaining, data.length);
        if (data.length > remaining) truncated = true;
        if (output.stream === "stdout") stdout += text;
        else stderr += text;
      });
      started = true;
      if (process.kind === "process") await process.closeStdin();
      const exit = await process.exited;
      state = exit.code === 0 ? "completed" : "failed";
      result = { stdout, stderr, exit, truncated };
    } catch (error) {
      const code = (error as { code?: string }).code;
      const refused =
        !started &&
        (["ENOENT", "EACCES", "SANDBOX_POLICY", "SANDBOX_UNAVAILABLE"].includes(code ?? "") ||
          (error instanceof SandboxCreationFault && error.outcome === "not-created"));
      state = refused ? "failed" : "unknown";
      result = { reason: state === "failed" ? "sandbox_preparation_refused" : "script_outcome_unknown" };
    }
    try {
      await sandbox?.close();
    } catch {
      state = "unknown";
      result = { reason: "script_cleanup_unconfirmed" };
    }
    await this.storage.call("scriptSettle", { key, state, result });
  }
  scriptResult(key: string): Promise<unknown> {
    return this.storage.call("scriptShow", { key: identifier(key) });
  }
  async cli(token: string, body: unknown) {
    if (this.closing || !this.options.executionCli?.forward) throw Error("cliUnavailable");
    return this.options.executionCli.forward(token, body);
  }
  /** Read-only observations have no mutation receipt or replay custody. */
  async observe(raw: unknown, forQueue = false): Promise<unknown> {
    if (this.closing) throw Error("Host closing");
    const body = object(raw);
    if (body.method !== "history/read") throw Error("Unsupported observation");
    const { openArchivedHistory, retainedNativeSessionId: _retainedNativeSessionId, ...params } = structuredClone(object(body.params));
    if (openArchivedHistory !== undefined && openArchivedHistory !== true)
      throw Object.assign(Error("Invalid archive history intent"), { code: -32602, kind: "invalid" });
    if (Buffer.byteLength(stable(params)) > 512 * 1024) throw Error("Observation too large");
    const route = routeKey(identifier(body.serverId), identifier(body.threadId));
    const metadataOnly = params.view === "thread" && params.includeTurns !== true;
    const forHistory = openArchivedHistory !== true && !metadataOnly;
    const readBinding = () => this.retainedRoute(route, forQueue, forHistory);
    const assertReadable = ({ archiveState, queueActive }: Awaited<ReturnType<typeof readBinding>>) => {
      if (forQueue && !queueActive) throw Error("Thread archive state prevents queue observation");
      if (!forHistory) return;
      if (archiveState === "archived")
        throw Object.assign(Error("Thread is archived"), {
          code: -32071, kind: "explicit-reject", data: { code: "THREAD_ARCHIVED" },
        });
      if (archiveState === "unconfirmed")
        throw Object.assign(Error("Thread archive state is unconfirmed"), { code: -32000, kind: "explicit-reject" });
    };
    let binding = await readBinding();
    if ((this.rebinding.has(route) || binding.archiveState === "archived" || binding.archiveState === "unconfirmed")
      && !binding.archivePending) {
      const codex = binding.generation !== null && this.generations.get(binding.generation)?.provider.providerId === "codex";
      await this.migrate(route, metadataOnly && codex);
      binding = await readBinding();
    }
    assertReadable(binding);
    if (!binding.generation) throw Error("Thread has no retained owner");
    const peer = await this.peer(binding.generation);
    const admission = assertMethodAllowed(this.capabilities.get(binding.generation)!, "history/read");
    if (!admission.ok || this.closing) throw Error("History unavailable");
    const current = await readBinding();
    assertReadable(current);
    if (this.closing || current.generation !== binding.generation || current.epoch !== binding.epoch)
      throw Error("Observation owner changed");
    const codex = peer.config.provider.providerId === "codex";
    const passiveMetadata = metadataOnly && peer.supportsRetainedArchives;
    let retainedNativeId = codex && (passiveMetadata || current.archiveState !== "active" || current.archivePending)
      ? current.nativeId : null;
    if (retainedNativeId === null && this.rebinding.has(route)) {
      const recovered = await this.bound(peer, route, binding.epoch);
      const latest = await readBinding();
      assertReadable(latest);
      if (this.closing || latest.generation !== binding.generation || latest.epoch !== binding.epoch)
        throw Error("Observation owner changed");
      if (!recovered) retainedNativeId = latest.nativeId;
    }
    const response = await peer.request(`host-observation:${randomUUID()}`, "history/read", {
      ...params,
      ...(retainedNativeId !== null ? { retainedNativeSessionId: retainedNativeId } : {}),
      threadId: route,
      executionEpoch: binding.epoch,
    });
    const result = "result" in response ? response.result : undefined;
    const thread = (result as { thread?: unknown } | null)?.thread;
    if (passiveMetadata && (current.archiveState === "active" || current.archiveState === "archived") &&
      !current.archivePending && current.nativeId !== null && thread && typeof thread === "object" && !Array.isArray(thread)) {
      const inspected = object(thread);
      const state = inspected.id === current.nativeId ? rolloutArchiveState(inspected) : undefined;
      if (state !== undefined && state !== current.archiveState) {
        const high = await this.storage.call<number | undefined>("reconcileRetainedArchive", {
          route, generation: binding.generation, revision: current.archiveRevision, state, inspectedThread: inspected,
        });
        if (high !== undefined) {
          if (state === "archived") this.rebinding.add(route);
          this.notifyOutbox(high);
          if (state === "active") this.queue.schedule(route);
        }
      }
    }
    const after = await readBinding();
    assertReadable(after);
    if (this.closing || after.generation !== binding.generation || after.epoch !== binding.epoch)
      throw Error("Observation owner changed");
    if ("error" in response) throw Object.assign(Error(response.error.message), response.error);
    if (!("result" in response)) throw Error("Invalid observation response");
    if (params.view === "thread" && (after.archiveState === "archived" || metadataOnly && after.archiveState === "active") &&
      thread && typeof thread === "object" && !Array.isArray(thread))
      return { ...result as object, thread: { ...thread, archived: after.archiveState === "archived" } };
    return result;
  }
  /** thread/queue/* for a bridge Thread; the queue is Host state, never a provider command. */
  queueRequest(raw: unknown): Promise<unknown> {
    if (this.closing) throw Error("Host closing");
    const body = object(raw);
    return this.queue.request(
      routeKey(identifier(body.serverId), identifier(body.threadId)),
      String(body.method),
      object(body.params),
      body.method === "thread/queue/delete" ? parseQueueDiscardOrigin(body.queueDiscardOrigin) : undefined,
    );
  }
  /** Inputs the Host still holds, for maintenance draining (all servers). */
  async maintenance(): Promise<{ queued: number; unknown: number; inFlight: number }> {
    const counts = await this.storage.call<{ queued: number; unknown: number; inFlightKeys: string[] }>("queue", {
      method: "maintenanceCounts",
      args: [],
    });
    return { queued: counts.queued, unknown: counts.unknown, inFlight: counts.inFlightKeys.length };
  }
  threadState(serverId: string, threadId: string): Promise<any> {
    return this.storage.call("threadState", { route: routeKey(serverId, threadId) });
  }
  diagnostics(): unknown {
    return [...this.diagnosticPeers].map(([generation, peer]) => ({ generation, ...peer.diagnostic() }));
  }
  query(id: string): Promise<Receipt | null> {
    return this.storage.call("query", { id });
  }
  async snapshot(adoptionOwnership = false): Promise<any> {
    return { ...(await this.storage.call("snapshot", { adoptionOwnership })), databaseOutcome: await this.storage.ready };
  }
  events(cursor: number, limit = 256, fenced = false, fragmentOffset?: number): Promise<any> {
    return this.storage.call("events", { cursor, limit, fenced, fragmentOffset });
  }
  ephemeralEvents(afterStreamSeq = 0, limit = 512): EphemeralEventPage {
    if (!Number.isSafeInteger(afterStreamSeq) || afterStreamSeq < 0) throw Error("Invalid ephemeral cursor");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2048) throw Error("Invalid ephemeral page limit");
    if (afterStreamSeq > this.streamSeq) {
      return { streamId: this.incarnation, highStreamSeq: this.streamSeq, reset: true, events: [] };
    }
    const firstRetained = this.ephemeralBuffer[0]?.event.streamSeq;
    const reset = afterStreamSeq > 0 && (
      firstRetained === undefined ? this.streamSeq > afterStreamSeq : firstRetained > afterStreamSeq + 1
    );
    const events: EphemeralEvent[] = [];
    let bytes = 512;
    for (const entry of this.ephemeralBuffer) {
      if (entry.event.streamSeq <= afterStreamSeq) continue;
      if (events.length && bytes + entry.bytes > BRIDGE_OUTBOX_PAGE_BYTES) break;
      events.push(entry.event);
      bytes += entry.bytes;
      if (events.length >= limit || bytes >= BRIDGE_OUTBOX_PAGE_BYTES) break;
    }
    return { streamId: this.incarnation, highStreamSeq: this.streamSeq, reset, events };
  }
  subscribeStream(listener: { onMessage(message: BridgeStreamMessage): void; onClose(): void }): () => void {
    if (this.closing) {
      listener.onClose();
      return () => {};
    }
    this.streamListeners.add(listener);
    return () => {
      this.streamListeners.delete(listener);
    };
  }
  historyIdentities(serverId: string, threadId: string, after: number, through?: number, selection?: BridgeHistorySelection): Promise<unknown> {
    return this.storage.call("historyIdentities", { route: routeKey(serverId, threadId), after, through, selection });
  }
  async ack(cursor: number, outboxId?: string): Promise<void> {
    await this.storage.call("ack", { cursor, outboxId });
    await this.drain();
  }
  /** Retries draining generations; a migration in flight may still hand its route back to one. */
  private async drain(): Promise<void> {
    if (this.migrations.size || this.closing) return;
    for (const id of [...this.draining]) await this.retireUnused(id);
  }
  /** Retires a non-current generation nothing is bound to and whose events are acknowledged. */
  private async retireUnused(id: string): Promise<boolean> {
    if (!(await this.storage.call<boolean>("retireUnused", { id }).catch(() => false))) return false;
    const retired = this.peers.get(id);
    this.peers.delete(id);
    this.generations.delete(id);
    this.reconnectAfter.delete(id);
    this.draining.delete(id);
    if (retired) await (await retired.catch(() => undefined))?.close().catch(() => undefined);
    return true;
  }
  releaseThread(serverId: string, threadId: string): Promise<void> {
    const route = routeKey(serverId, threadId);
    if (this.cliPending.has(route)) return Promise.reject(Error("Thread still has work or unknown custody"));
    return this.storage.call("releaseRoute", { route });
  }
  async retire(id: string): Promise<void> {
    await this.storage.call("retire", { id }); // refuse before touching a busy peer
    const peer = this.peers.get(id);
    this.peers.delete(id);
    this.generations.delete(id);
    this.reconnectAfter.delete(id);
    this.draining.delete(id);
    if (peer) await (await peer).close();
  }
  async close(): Promise<void> {
    this.closing = true;
    for (const waiters of this.commandWaiters.values()) for (const wake of waiters) wake();
    this.commandWaiters.clear();
    for (const listener of [...this.streamListeners]) listener.onClose();
    this.streamListeners.clear();
    this.queue.close();
    await Promise.allSettled([...this.admissions]);
    const cleanup = await Promise.allSettled([
      this.pool.close(),
      ...[...this.cliLeases.values()].map((lease) => this.revokeCliLease(lease)),
      ...[...this.cliReservations.values()].map((value) => this.revokeCliLease(value.lease)),
      ...[...this.peers.values()].map(async (pending) => {
        const peer = await pending.catch(() => undefined);
        if (peer) await peer.close();
      }),
    ]);
    await Promise.allSettled([...this.tasks]);
    const lateCliCleanup = await Promise.allSettled(
      [...this.cliPending].map(([route, pending]) => this.retryUnsentCliCleanup(route, pending)),
    );
    const storage = await Promise.allSettled([this.storage.close()]);
    const failures = [...cleanup, ...lateCliCleanup, ...storage].filter((result) => result.status === "rejected");
    if (failures.length)
      throw new AggregateError(
        failures.map((result) => (result as PromiseRejectedResult).reason),
        "Bridge owner cleanup unconfirmed",
      );
  }
}
