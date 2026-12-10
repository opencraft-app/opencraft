import { isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import type { CodexExecutionEnvironmentLaunch } from "@opencraft/codex-execution";
import { isHumanInteraction } from "@opencraft/appserver-protocol";
import {
  BRIDGE_ERROR_CODES,
  negotiateHandshake,
  type BridgeDelta,
  type BridgeWireMessage,
  type BridgeRequest,
  type BridgeInitializeParams,
  type BridgeErrorKind,
} from "@opencraft/agent-bridge-protocol";
import { CodexBridge, CodexBridgeError, CodexExistingSteerInput, NativeConfigurationFailure, type CodexOwnerPort } from "./codex.js";
import { EXISTING_STEER_INPUT } from "./types.js";
import { codexDeclaration } from "./codex-declaration.js";
import { rolloutArchiveState } from "./codex-archive-state.js";
import { EPHEMERAL_THREAD_NOTIFICATIONS, type ConfirmedArchiveState } from "./types.js";

export const DEFAULT_CODEX_STREAM_COALESCE_MS = 10;
export const MAX_COALESCED_STREAM_BYTES = 256 * 1024;
const COALESCED_OUTPUT_NOTIFICATIONS: ReadonlySet<string> = new Set([
  "item/commandExecution/outputDelta",
  "item/fileChange/outputDelta",
  "item/reasoning/summaryTextDelta",
]);
type BufferedTextDelta = Extract<BridgeDelta, { op: "item.textDelta" }>;
type BufferedStreamEntry =
  | { kind: "delta"; threadId: string; deltas: BufferedTextDelta[] }
  | { kind: "notification"; threadId: string; method: string; params: Record<string, unknown> };

function canMergeOutputNotification(previous: Record<string, unknown>, next: Record<string, unknown>): boolean {
  const keys = Object.keys(previous);
  if (keys.length !== Object.keys(next).length) return false;
  return keys.every((key) => key === "delta" || previous[key] === next[key]);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new CodexBridgeError("invalid", "Expected parameters");
  return value as Record<string, unknown>;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 512)
    throw new CodexBridgeError("invalid", "Expected identifier");
  return value;
}
function environmentLaunch(value: unknown): CodexExecutionEnvironmentLaunch {
  const launch = object(value), locator = object(launch.locator);
  if (
    Object.keys(launch).length !== 2 || !Object.hasOwn(launch, "key") || !Object.hasOwn(launch, "locator") ||
    typeof launch.key !== "string" || !launch.key || launch.key.length > 512 || launch.key.includes("\0") ||
    Buffer.byteLength(JSON.stringify(locator)) > 4096 || JSON.stringify(locator).includes("\0")
  ) throw new CodexBridgeError("invalid", "Invalid execution environment launch");
  return { key: launch.key, locator };
}
class CodexArchiveConflict extends CodexBridgeError {
  constructor(
    message: string,
    readonly archiveState: ConfirmedArchiveState,
    readonly detached: boolean,
  ) {
    super("explicit-reject", message);
  }
}
export interface CodexRuntimeOwner extends CodexOwnerPort {
  resolve(id: string | number, result: unknown): void;
  reject?(id: string | number): void;
}
/** One pinned generation; the Host keeps command/outbox durability. */
export class CodexBridgeRuntime {
  readonly adapter: CodexBridge;
  private initialized = false;
  private creating = new Set<string>();
  private readonly archiveRoutes = new Map<string, string>();
  private interactions = new Map<string, { threadId: string; nativeId: string | number }>();
  private bufferedStreams: BufferedStreamEntry[] = [];
  private bufferedStreamBytes = 0;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private owner: CodexRuntimeOwner,
    private send: (message: BridgeWireMessage) => void,
    private readonly nativeProjectless = false,
    private readonly coalesceMs = DEFAULT_CODEX_STREAM_COALESCE_MS,
  ) {
    this.adapter = new CodexBridge(
      owner,
      (threadId, deltas) => {
        if (deltas.length > 0 && deltas.every((delta): delta is BufferedTextDelta => delta.op === "item.textDelta")) {
          this.enqueueTextDeltas(threadId, deltas);
          return;
        }
        this.callback("thread/delta", { threadId, deltas });
      },
      (threadId, method, params) => this.forwardNotification(threadId, method, params),
    );
  }
  private scheduleFlush(): void {
    if (this.flushTimer !== undefined) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, this.coalesceMs);
    this.flushTimer.unref?.();
  }
  /** Synchronously emit any coalesced streaming deltas before structural boundaries or shutdown. */
  flush(): void {
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (this.bufferedStreams.length === 0) return;
    const batch = this.bufferedStreams.splice(0);
    this.bufferedStreamBytes = 0;
    for (const entry of batch) {
      if (entry.kind === "delta") {
        this.ephemeralCallback("thread/delta", { threadId: entry.threadId, deltas: entry.deltas });
      } else {
        this.ephemeralCallback("thread/notification", {
          threadId: entry.threadId,
          method: entry.method,
          params: entry.params,
        });
      }
    }
  }
  close(): void {
    this.flush();
  }
  private enqueueTextDeltas(threadId: string, deltas: readonly BufferedTextDelta[]): void {
    if (this.coalesceMs <= 0) {
      this.ephemeralCallback("thread/delta", { threadId, deltas: [...deltas] });
      return;
    }
    for (const delta of deltas) {
      const chunkBytes = Buffer.byteLength(delta.text);
      if (this.bufferedStreamBytes > 0 && this.bufferedStreamBytes + chunkBytes > MAX_COALESCED_STREAM_BYTES) {
        this.flush();
      }
      const tail = this.bufferedStreams.at(-1);
      if (tail?.kind === "delta" && tail.threadId === threadId) {
        const last = tail.deltas.at(-1);
        if (
          last &&
          last.nativeTurnId === delta.nativeTurnId &&
          last.nativeKey === delta.nativeKey &&
          last.channel === delta.channel &&
          last.contentIndex === delta.contentIndex
        ) {
          tail.deltas[tail.deltas.length - 1] = { ...last, text: last.text + delta.text };
        } else {
          tail.deltas.push(delta);
        }
      } else {
        this.bufferedStreams.push({ kind: "delta", threadId, deltas: [delta] });
      }
      this.bufferedStreamBytes += chunkBytes;
      if (this.bufferedStreamBytes >= MAX_COALESCED_STREAM_BYTES) this.flush();
      else this.scheduleFlush();
    }
  }
  private forwardNotification(threadId: string, method: string, params: Record<string, unknown>): void {
    if (this.coalesceMs > 0 && COALESCED_OUTPUT_NOTIFICATIONS.has(method) && typeof params.delta === "string") {
      const chunkBytes = Buffer.byteLength(params.delta);
      if (this.bufferedStreamBytes > 0 && this.bufferedStreamBytes + chunkBytes > MAX_COALESCED_STREAM_BYTES) {
        this.flush();
      }
      const tail = this.bufferedStreams.at(-1);
      if (
        tail?.kind === "notification" &&
        tail.threadId === threadId &&
        tail.method === method &&
        canMergeOutputNotification(tail.params, params)
      ) {
        tail.params = { ...tail.params, delta: String(tail.params.delta) + params.delta };
      } else {
        this.bufferedStreams.push({ kind: "notification", threadId, method, params });
      }
      this.bufferedStreamBytes += chunkBytes;
      if (this.bufferedStreamBytes >= MAX_COALESCED_STREAM_BYTES) this.flush();
      else this.scheduleFlush();
      return;
    }
    if (EPHEMERAL_THREAD_NOTIFICATIONS.has(method)) {
      this.flush();
      this.ephemeralCallback("thread/notification", { threadId, method, params });
      return;
    }
    this.callback("thread/notification", { threadId, method, params });
  }
  private ephemeralCallback(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }
  private callback(method: string, params: unknown): void {
    this.flush();
    this.send({ jsonrpc: "2.0", id: `codex-event:${randomUUID()}`, method, params });
  }
  lost(): void {
    this.flush();
    for (const [id, interaction] of this.interactions)
      this.retireInteraction(id, interaction.threadId, "connection-lost");
    for (const threadId of this.adapter.boundThreads())
      this.callback("provider/recovery", {
        threadId,
        kind: "restartRecommended",
        message: "Codex connection lost; native outcome requires reconciliation",
        retryable: false,
      });
  }
  private retireInteraction(interactionId: string, threadId: string, reason: "resolved" | "connection-lost"): void {
    this.interactions.delete(interactionId);
    this.callback("interaction/resolved", { threadId, interactionId, reason });
  }
  notification(method: string, params: unknown): void {
    if (method === "serverRequest/resolved") {
      const p = object(params);
      for (const [id, interaction] of this.interactions) {
        if (
          interaction.nativeId === p.requestId &&
          (p.threadId === undefined || this.adapter.route(String(p.threadId)) === interaction.threadId)
        )
          this.retireInteraction(id, interaction.threadId, "resolved");
      }
      return;
    }
    if (method === "thread/archived" || method === "thread/unarchived") {
      const p = object(params);
      const nativeId = typeof p.threadId === "string" ? p.threadId : "";
      const bound = this.adapter.route(nativeId);
      const route = bound ?? this.archiveRoutes.get(nativeId);
      if (route !== undefined) {
        this.retainArchiveRoute(route, nativeId);
        const attachmentDetached = method === "thread/archived" && bound !== undefined;
        if (attachmentDetached) this.adapter.forgetBinding(route);
        this.callback("thread/notification", {
          threadId: route, method, params: { ...p, threadId: route },
          ...(attachmentDetached ? { attachmentDetached: true } : {}),
        });
        return;
      }
    }
    this.adapter.notification(method, params);
  }
  interaction(nativeId: string | number, method: string, raw: unknown): void {
    if (method !== "item/tool/call" && !isHumanInteraction(method, raw)) {
      this.owner.reject?.(nativeId);
      return;
    }
    const params = object(raw);
    const threadId = typeof params.threadId === "string" ? this.adapter.route(params.threadId) : undefined;
    if (!threadId) {
      this.owner.reject?.(nativeId);
      return;
    }
    const interactionId = `codex-interaction:${randomUUID()}`;
    this.interactions.set(interactionId, { threadId, nativeId });
    this.callback("interaction/request", {
      threadId,
      interactionId,
      kind: method.endsWith("/requestApproval")
        ? "approval"
        : method === "item/tool/call"
          ? "codex/dynamic-tool"
            : "question",
      payload: { method, params },
      providerNativeIds: true,
    });
  }
  private readHistory(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.owner.readHistory?.(method, params) ?? this.owner.request(method, params);
  }
  private retainArchiveRoute(threadId: string, nativeId: string): void {
    const owner = this.archiveRoutes.get(nativeId);
    if (owner !== undefined && owner !== threadId)
      throw new CodexBridgeError("explicit-reject", "Native archive route already belongs to another session");
    this.archiveRoutes.set(nativeId, threadId);
  }
  private async readNativeThread(nativeId: string): Promise<Record<string, unknown>> {
    const result = object(await this.readHistory("thread/read", { threadId: nativeId, includeTurns: false }));
    const thread = object(result.thread);
    if (thread.id !== nativeId) throw new CodexBridgeError("explicit-reject", "Native session identity changed");
    return thread;
  }
  private async assertNativeIdle(nativeId: string, action: "archive" | "delete"): Promise<void> {
    if (!["idle", "notLoaded"].includes(String(object((await this.readNativeThread(nativeId)).status).type)))
      throw new CodexBridgeError("explicit-reject", `Active session cannot ${action}`);
  }
  private async changeArchive(threadId: string, params: Record<string, unknown>, archive: boolean): Promise<unknown> {
    const boundId = this.adapter.boundNativeSession(threadId);
    const nativeId = params.retainedNativeSessionId === undefined
      ? this.adapter.nativeSession(threadId)
      : identifier(params.retainedNativeSessionId);
    if (boundId !== undefined && boundId !== nativeId)
      throw new CodexBridgeError("explicit-reject", "Recorded native session no longer matches the binding");

    this.retainArchiveRoute(threadId, nativeId);
    if (archive) {
      if (boundId !== undefined) this.adapter.idle(threadId, "archive");
      else await this.assertNativeIdle(nativeId, "archive");
    }
    let result: unknown;
    try {
      result = await this.owner.request(archive ? "thread/archive" : "thread/unarchive", { threadId: nativeId });
    } catch (error) {
      if (!(error instanceof CodexBridgeError) || error.kind !== "explicit-reject") throw error;
      const thread = await this.readNativeThread(nativeId).catch(() => undefined);
      const state = thread && rolloutArchiveState(thread);
      if (!state) throw error;
      const detached = state === "archived" || (thread.status as { type?: unknown } | undefined)?.type === "notLoaded";
      if (detached) this.adapter.forgetBinding(threadId);
      // Confirm the current state separately from the refused mutation receipt.
      throw new CodexArchiveConflict(error.message, state, detached);
    }

    const reply = result as { thread?: { id?: unknown } } | undefined;
    if (archive ? !reply || typeof reply !== "object" || Array.isArray(reply) || Object.keys(reply).length !== 0
      : reply?.thread?.id !== nativeId)
      throw new CodexBridgeError("unknown-outcome", "Native archive reply could not be confirmed");
    if (params.retainedNativeSessionId === undefined) return result;
    this.adapter.forgetBinding(threadId);
    return { ...object(result), attachmentDetached: true };
  }
  private async readOpenTurnOutcomes(nativeId: string, open: readonly string[], discoverActive = false) {
    const statuses = new Map<string, string>();
    const remaining = new Set(open);
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const response = object(await this.readHistory("thread/turns/list", {
        threadId: nativeId, cursor, limit: 20, sortDirection: "desc", itemsView: "notLoaded",
      }));
      if (!Array.isArray(response.data)) throw new CodexBridgeError("unknown-outcome", "Native Turn page unavailable");
      for (const value of response.data) {
        const turn = object(value);
        if (typeof turn.id !== "string" || typeof turn.status !== "string") continue;
        if (remaining.delete(turn.id) || (discoverActive && page === 0 && turn.status === "inProgress"))
          statuses.set(turn.id, turn.status);
      }
      if (!remaining.size || response.nextCursor == null) {
        if (!discoverActive) for (const id of remaining) statuses.set(id, "interrupted");
        return [...statuses].map(([nativeTurnId, status]) => ({ nativeTurnId, status }));
      }
      if (typeof response.nextCursor !== "string" || response.nextCursor === cursor)
        throw new CodexBridgeError("unknown-outcome", "Native Turn pagination did not advance");
      cursor = response.nextCursor;
    }
    throw new CodexBridgeError("unknown-outcome", "Native Turn reconciliation exceeded its page limit");
  }
  async handle(request: BridgeRequest): Promise<void> {
    try {
      const result = await this.command(request.method, request.params);
      this.flush();
      this.send({ jsonrpc: "2.0", id: request.id, result });
    } catch (error) {
      this.flush();
      // An oversized mutation receipt does not prove the mutation was rejected.
      const kind: BridgeErrorKind = error instanceof CodexBridgeError
        && (error.kind !== "frame-too-large" || request.method === "history/read") ? error.kind : "unknown-outcome";
      const codes: Partial<Record<BridgeErrorKind, number>> = {
        "frame-too-large": BRIDGE_ERROR_CODES.frameTooLarge,
        "stale-target": BRIDGE_ERROR_CODES.staleTarget,
        invalid: BRIDGE_ERROR_CODES.invalidParams,
        unsupported: BRIDGE_ERROR_CODES.unsupportedCapability,
        "explicit-reject": BRIDGE_ERROR_CODES.explicitReject,
      };
      const preparation = error instanceof NativeConfigurationFailure ? error.diagnostic : undefined;
      const code = preparation?.category === "environment-rejected" ? -32084
        : codes[kind] ?? BRIDGE_ERROR_CODES.unknownOutcome;
      this.send({
        jsonrpc: "2.0",
        id: request.id,
        error: {
          code,
          kind,
          message: error instanceof CodexBridgeError ? error.message : "Native command outcome unknown",
          ...(preparation ? { data: { nativeConfiguration: preparation } } : {}),
          ...(error instanceof CodexExistingSteerInput ? { data: { reason: EXISTING_STEER_INPUT } } : {}),
          ...(error instanceof CodexArchiveConflict
            ? { data: { archiveState: error.archiveState, detached: error.detached } } : {}),
          ...(request.method === "session/create" && error instanceof CodexBridgeError && error.nativeCreateFailure
            ? { data: { nativeCreateFailure: error.nativeCreateFailure,
              ...(kind === "explicit-reject" && error.nativeCreateFailure.notAllocated ? { creationOutcome: "not-allocated",
                ...(error.nativeCreateFailure.reason === "model-catalog-unavailable" ? { creationRejectionCode: "model_catalog_unavailable" } : {}) } : {}) } } : {}),
        },
      });
    }
  }
  private async command(method: string, raw: unknown): Promise<unknown> {
    const p = object(raw);
    if (method === "initialize") {
      if (this.initialized) throw new CodexBridgeError("explicit-reject", "Bridge already initialized");
      const grammar = object(p.grammarRange);
      if (!Number.isInteger(grammar.min) || !Number.isInteger(grammar.max))
        throw new CodexBridgeError("invalid", "Invalid grammar range");
      const outcome = negotiateHandshake(p as unknown as BridgeInitializeParams, codexDeclaration);
      if (!outcome.ok) throw new CodexBridgeError("unsupported", outcome.error.message);
      this.initialized = true;
      return { ...outcome.result, retainedArchiveRoutes: true };
    }
    if (!this.initialized) throw new CodexBridgeError("explicit-reject", "Initialize first");
    if (method === "model/list") return this.owner.request("model/list", {});
    if (method === "maintenance/probe") return { providerId: "codex", attached: true };
    const threadId = identifier(p.threadId);
    switch (method) {
      case "session/create":
      case "session/fork": {
        if (this.creating.has(threadId))
          throw new CodexBridgeError("explicit-reject", "Session creation already pending");
        try {
          this.adapter.nativeSession(threadId);
          throw new CodexBridgeError("explicit-reject", "Session already exists");
        } catch (error) {
          if (!(error instanceof CodexBridgeError) || error.message !== "Session is not bound") throw error;
        }
        const native = { ...object(p.native) };
        if (p.cliEnvironment !== undefined) {
          const environment = object(p.cliEnvironment);
          if (Object.values(environment).some((v) => typeof v !== "string" || v.includes("\0")))
            throw new CodexBridgeError("invalid", "Invalid initial execution environment");
          const config = native.config == null ? {} : object(native.config);
          const configured = config["shell_environment_policy.set"];
          native.config = {
            ...config,
            "shell_environment_policy.set": { ...(configured == null ? {} : object(configured)), ...environment },
          };
          // The attached minimum native supports materialization probes for legacy history.
          // Respect an explicitly selected history contract on new sessions; forks inherit their source's format.
          if (method === "session/create") native.historyMode ??= "legacy";
        }
        if (p.environmentLaunch !== undefined)
          native.__opencraftEnvironmentLaunch = environmentLaunch(p.environmentLaunch);
        // A fork inherits its source's workspace; only a new session must name one.
        const source = method === "session/fork" ? this.adapter.nativeSession(identifier(p.sourceThreadId)) : undefined;
        // Workspace deployments may delegate projectless allocation to their fixed AppServer.
        // Otherwise the provider requires an absolute cwd on this machine's platform.
        const allocateInNative = this.nativeProjectless && native.cwd == null;
        if (!source && !allocateInNative && (typeof native.cwd !== "string" || !isAbsolute(native.cwd)))
          throw new CodexBridgeError("invalid", "Explicit absolute workspace required");
        this.creating.add(threadId);
        try {
          const result = object(
            await this.owner.request(
              source ? "thread/fork" : "thread/start",
              source ? { ...native, threadId: source } : native,
            ),
          );
          const nativeId = identifier(object(result.thread).id);
          this.adapter.bind(threadId, nativeId);
          this.callback("thread/identity", { threadId, providerThreadId: nativeId, sessionRestorable: true });
          return result;
        } finally {
          this.creating.delete(threadId);
        }
      }
      case "session/adopt": {
        // Normal adoption requires an idle session. The Host can recover an
        // active execution through its own persisted native binding.
        if (this.creating.has(threadId))
          throw new CodexBridgeError("explicit-reject", "Session creation already pending");
        const nativeId = identifier(p.providerThreadId);
        const previous = this.adapter.boundNativeSession(threadId);
        if (previous !== undefined && (p.recoverActive !== true || previous !== nativeId))
          throw new CodexBridgeError("explicit-reject", "Session already exists");
        if (p.recoverActive === true) this.retainArchiveRoute(threadId, nativeId);
        this.creating.add(threadId);
        let recovering = false;
        try {
          const read = object(
            object(await this.owner.request("thread/read", { threadId: nativeId, includeTurns: false })).thread,
          );
          if (p.recoverActive === true && read.id === nativeId && rolloutArchiveState(read) === "archived") {
            this.adapter.forgetBinding(threadId);
            throw new CodexArchiveConflict("Native session is archived", "archived", true);
          }
          const status = object(read.status).type;
          const recoverRunning = p.recoverActive === true && status === "active";
          if (read.id !== nativeId || (!recoverRunning && !["idle", "notLoaded"].includes(String(status))))
            throw new CodexBridgeError("explicit-reject", "Only an idle existing session can be adopted");
          if (status === "notLoaded") this.adapter.forgetBinding(threadId);
          const open = Array.isArray(p.openTurns) ? p.openTurns.map(identifier) : [];
          let outcomes = !recoverRunning && open.length ? await this.readOpenTurnOutcomes(nativeId, open) : [];
          if (recoverRunning && this.adapter.boundNativeSession(threadId) === undefined) {
            // Install the route before subscribing to the existing loop so
            // completion and approval replay can reach it during resume.
            this.adapter.bind(threadId, nativeId);
            recovering = true;
          }
          const result = object(await this.owner.request("thread/resume", { threadId: nativeId, excludeTurns: true }));
          if (object(result.thread).id !== nativeId)
            throw new CodexBridgeError("explicit-reject", "Native session identity changed during adoption");
          if (recoverRunning) outcomes = await this.readOpenTurnOutcomes(nativeId, open, true);
          else if (this.adapter.boundNativeSession(threadId) === undefined) this.adapter.bind(threadId, nativeId);
          this.callback("thread/identity", { threadId, providerThreadId: nativeId, sessionRestorable: true });
          if (outcomes.length) this.adapter.recovered(threadId, outcomes);
          return result;
        } catch (error) {
          if (recovering) this.adapter.forgetBinding(threadId);
          throw error;
        } finally {
          this.creating.delete(threadId);
        }
      }
      case "session/rename": {
        if (typeof p.name !== "string" || p.name.length > 1024)
          throw new CodexBridgeError("invalid", "Invalid session name");
        return this.owner.request("thread/name/set", { threadId: this.adapter.nativeSession(threadId), name: p.name });
      }
      case "session/archive":
        return this.changeArchive(threadId, p, true);
      case "session/unarchive":
        return this.changeArchive(threadId, p, false);
      case "session/delete": {
        const boundId = this.adapter.boundNativeSession(threadId);
        const nativeId = p.retainedNativeSessionId === undefined
          ? this.adapter.nativeSession(threadId)
          : identifier(p.retainedNativeSessionId);
        if (boundId !== undefined && boundId !== nativeId)
          throw new CodexBridgeError("explicit-reject", "Recorded native session no longer matches the binding");
        if (boundId === undefined) await this.assertNativeIdle(nativeId, "delete");
        const result = await this.adapter.delete(threadId, nativeId);
        this.archiveRoutes.delete(nativeId);
        return result;
      }
      case "session/settings":
        return this.owner.request("thread/settings/update", {
          ...object(p.native),
          threadId: this.adapter.nativeSession(threadId),
        });
      case "goal/get":
      case "goal/set":
      case "goal/clear":
        return this.owner.request(`thread/${method}`, {
          ...object(p.native),
          threadId: this.adapter.nativeSession(threadId),
        });
      case "session/resume": {
        const nativeId = this.adapter.nativeSession(threadId);
        // Only this generation's bound session can resume; old legacy sessions
        // cannot be adopted by asking for an arbitrary native session ID.
        if (p.excludeTurns !== undefined && typeof p.excludeTurns !== "boolean")
          throw new CodexBridgeError("invalid", "Invalid resume history selection");
        const native = p.native === undefined ? {} : object(p.native);
        const overrides = Object.fromEntries(Object.entries(native).filter(([key]) =>
          ["model", "modelProvider", "serviceTier", "approvalPolicy", "approvalsReviewer", "permissions", "sandbox"].includes(key),
        ));
        const result = await this.owner.request("thread/resume", { ...overrides, threadId: nativeId, excludeTurns: p.excludeTurns ?? true });
        const thread = (result as { thread?: { id?: unknown; status?: { type?: unknown } } } | null)?.thread;
        if (thread?.id === nativeId && thread.status?.type === "active")
          await this.adapter.recoverActiveTurn(threadId).catch(() => {});
        return result;
      }
      case "session/close":
      case "session/release": {
        const nativeId = this.adapter.nativeSession(threadId);
        if (method === "session/close") await this.adapter.close(threadId);
        else await this.adapter.release(threadId);
        this.archiveRoutes.delete(nativeId);
        return {};
      }
      case "turn/start": {
        const environment = p.cliEnvironment === undefined ? undefined : object(p.cliEnvironment);
        const deadline = p.cliPreparationDeadlineMs;
        const sessionMcp = p.sessionMcp === undefined ? undefined : p.sessionMcp === null ? null : object(p.sessionMcp);
        const launch = p.environmentLaunch === undefined ? undefined : environmentLaunch(p.environmentLaunch);
        if (
          (environment &&
            Object.values(environment).some((value) => typeof value !== "string" || value.includes("\0"))) ||
          (deadline !== undefined && (typeof deadline !== "number" || !Number.isSafeInteger(deadline)))
        )
          throw new CodexBridgeError("invalid", "Invalid execution CLI configuration");
        return this.adapter.start(
          threadId,
          object(p.native),
          environment as Record<string, string> | undefined,
          deadline,
          sessionMcp,
          launch,
          p.maintenanceTurnId === undefined ? undefined : identifier(p.maintenanceTurnId),
          p.reportAutomationSmoke === true,
        );
      }
      case "turn/steer":
        return this.adapter.steer(threadId, p);
      case "turn/stop":
        return this.adapter.stop(threadId, identifier(p.expectedTurnId));
      case "input/query":
        return this.adapter.query(threadId, identifier(p.inputId));
      case "input/withdraw":
        throw new CodexBridgeError("unsupported", "Native input withdrawal is unavailable");
      case "history/read": {
        const nativeId = p.retainedNativeSessionId === undefined
          ? this.adapter.nativeSession(threadId)
          : identifier(p.retainedNativeSessionId);
        if (p.retainedNativeSessionId !== undefined) this.retainArchiveRoute(threadId, nativeId);
        const read = (method: string, params: Record<string, unknown>) =>
          this.readHistory(method, params);
        if (p.view === "occurrences") {
          return read("thread/searchOccurrences", {
            threadId: nativeId, searchTerm: p.searchTerm, limit: p.limit, cursor: p.cursor,
          });
        }
        if (p.view === "thread") {
          // Between turn/start and native recording the first user message the session has no
          // readable turns yet; native refuses includeTurns there, which is not a failure of the
          // read. On Windows even the session metadata is unreadable while the new rollout file is
          // still empty, so that short window is waited out (bounded) before the read fails.
          const notYet = (error: unknown) =>
            error instanceof CodexBridgeError && ["unmaterialized", "turns-unavailable"].includes(error.nativeReason ?? "");
          for (let attempt = 0; ; attempt++) {
            try {
              return await read("thread/read", { threadId: nativeId, includeTurns: p.includeTurns === true });
            } catch (error) {
              if (!notYet(error)) throw error;
            }
            try {
              const metadata = object(await read("thread/read", { threadId: nativeId, includeTurns: false }));
              return { ...metadata, thread: { ...object(metadata.thread), turns: [] } };
            } catch (error) {
              if (!notYet(error) || attempt >= 9) throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
        if (p.view === "items" || p.turnId != null)
          return read("thread/items/list", {
            threadId: nativeId,
            ...(p.turnId != null ? { turnId: identifier(p.turnId) } : {}),
            limit: p.limit ?? 100,
            cursor: p.cursor ?? null,
            ...(p.sortDirection !== undefined ? { sortDirection: p.sortDirection } : {}),
          });
        return read("thread/turns/list", {
          threadId: nativeId,
          limit: p.limit ?? 100,
          cursor: p.cursor ?? null,
          itemsView: p.itemsView ?? "full",
          ...(p.sortDirection !== undefined ? { sortDirection: p.sortDirection } : {}),
        });
      }
      case "interaction/resolve": {
        const key = identifier(p.interactionId),
          interaction = this.interactions.get(key);
        if (!interaction || interaction.threadId !== threadId)
          throw new CodexBridgeError("explicit-reject", "Interaction unavailable");
        this.owner.resolve(interaction.nativeId, p.result);
        this.interactions.delete(key);
        return {};
      }
      default:
        throw new CodexBridgeError("unsupported", "Unsupported bridge method");
    }
  }
}
