import {
  classifyValdiMobileInboundLink,
  resolveValdiServerWebSocketUrl,
  type ValdiInboundLinkMatch,
} from "./MobileInboundLinkPresenter";

export interface HeadlessServerRecord {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly hostKind?: "remote-control" | "cloud" | "local";
  readonly enabled?: boolean;
}

export interface UnifiedWorkbenchPreferences {
  readonly themeMode: "light" | "dark" | "system";
  readonly themeId: string;
  readonly locale: string;
  readonly localeExplicit: boolean;
  readonly touchMode: "auto" | "on" | "off";
  readonly immediateFollowUp: boolean;
  readonly openPagesInRightPanel: boolean;
  readonly notifyEnabled: boolean;
  readonly voiceMode: "auto" | "system" | "whisper" | "hunyuan";
  readonly disabledPluginIds: readonly string[];
  readonly servers: readonly HeadlessServerRecord[];
  readonly activeServerId: string | null;
}

export type HeadlessConnectResolution =
  | {
      readonly kind: "direct-ws";
      readonly wsUrl: string;
      readonly displayHost: string;
      readonly displayName: string;
    }
  | {
      readonly kind: "cloud-relay";
      readonly match: Extract<
        ValdiInboundLinkMatch,
        { readonly kind: "cloud-relay-pair" | "cloud-relay-share" }
      >;
    }
  | {
      readonly kind: "self-hosted";
      readonly origin: string;
    }
  | {
      readonly kind: "invalid";
      readonly error: string;
    };

export function classifyConnectInput(
  rawInput: string,
  rawName = "",
  options?: {
    readonly allowInsecureLoopback?: boolean;
    readonly fallbackOriginToWs?: (trimmed: string) => string | null;
  },
): HeadlessConnectResolution {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { kind: "invalid", error: "Server address is required" };
  }

  const inbound = classifyValdiMobileInboundLink(trimmed);
  if (inbound?.kind === "cloud-relay-pair" || inbound?.kind === "cloud-relay-share") {
    return { kind: "cloud-relay", match: inbound };
  }
  if (inbound?.kind === "self-hosted-source") {
    return { kind: "self-hosted", origin: inbound.sourceUrl };
  }

  const directWs = resolveValdiServerWebSocketUrl(trimmed, {
    allowInsecureLoopback: options?.allowInsecureLoopback ?? true,
  });
  if (directWs) {
    const displayHost = directWs.replace(/^wss?:\/\//iu, "").split("/")[0] || directWs;
    return {
      kind: "direct-ws",
      wsUrl: directWs,
      displayHost,
      displayName: rawName.trim() || displayHost,
    };
  }

  const fallbackWs = options?.fallbackOriginToWs?.(trimmed) ?? resolveDefaultOriginAppServerWs(trimmed);
  if (fallbackWs) {
    const displayHost = fallbackWs.replace(/^wss?:\/\//iu, "").split("/")[0] || fallbackWs;
    return {
      kind: "direct-ws",
      wsUrl: fallbackWs,
      displayHost,
      displayName: rawName.trim() || displayHost,
    };
  }

  return { kind: "invalid", error: "Invalid WebSocket or OpenCraft server URL" };
}

function resolveDefaultOriginAppServerWs(trimmed: string): string | null {
  if (/^https?:\/\//iu.test(trimmed)) {
    const secure = /^https:\/\//iu.test(trimmed);
    const rest = trimmed.replace(/^https?:\/\//iu, "").replace(/\/+$/u, "");
    if (!rest || rest.includes("?") || rest.includes("#") || rest.includes("@")) {
      return null;
    }
    const wsScheme = secure ? "wss" : "ws";
    return rest.includes("/") ? `${wsScheme}://${rest}` : `${wsScheme}://${rest}/appserver`;
  }
  if (/^[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._/-]*)?$/u.test(trimmed)) {
    const clean = trimmed.replace(/\/+$/u, "");
    const hostPart = clean.split("/")[0] ?? "";
    const isLoopback =
      hostPart.startsWith("127.0.0.1") ||
      hostPart.startsWith("localhost") ||
      hostPart.startsWith("10.") ||
      hostPart.startsWith("192.168.");
    const wsScheme = isLoopback ? "ws" : "wss";
    return clean.includes("/") ? `${wsScheme}://${clean}` : `${wsScheme}://${clean}/appserver`;
  }
  return null;
}

export function computeValdiReconnectDelayMs(
  attempt: number,
  baseMs = 800,
  maxMs = 24000,
): number {
  const clampedAttempt = Math.max(0, Math.min(10, Math.floor(attempt)));
  const raw = baseMs * Math.pow(2, clampedAttempt);
  return Math.min(maxMs, Math.round(raw));
}

declare function setTimeout(callback: () => void, ms?: number): unknown;
declare function clearTimeout(handle: unknown): void;

export interface HeadlessRpcPendingCall {
  readonly rpcKey: string;
  readonly connId: string;
  readonly serverId: string;
  readonly id: number;
  readonly method: string;
  readonly resolve: (result: unknown) => void;
  readonly reject: (err: Error) => void;
  readonly timer: unknown;
}

export interface HeadlessJsonRpcMultiplexerCallbacks {
  readonly sendFrame: (connId: string, frameJson: string) => void;
  readonly closeSocket?: (connId: string) => void;
  readonly onServerRequest?: (
    serverId: string,
    requestId: string | number,
    method: string,
    params: Record<string, unknown>,
  ) => void;
  readonly onNotification?: (
    serverId: string,
    method: string,
    params: Record<string, unknown>,
  ) => void;
  readonly defaultTimeoutMs?: number;
}

function asObj(val: unknown): Record<string, unknown> | null {
  return typeof val === "object" && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

/**
 * Pure-TS Multiplexed JSON-RPC 2.0 session transport owner.
 * Guarantees deterministic request correlation, per-call timeout cleanup,
 * and immediate pending-call rejection when a socket closes or resets.
 */
export class HeadlessJsonRpcMultiplexer {
  private nextRpcId = 1;
  private readonly connIdByServer = new Map<string, string>();
  private readonly serverByConnId = new Map<string, string>();
  private readonly pendingCalls = new Map<string, HeadlessRpcPendingCall>();
  private readonly reconnectAttempts = new Map<string, number>();
  private readonly callbacks: HeadlessJsonRpcMultiplexerCallbacks;

  constructor(callbacks: HeadlessJsonRpcMultiplexerCallbacks) {
    this.callbacks = callbacks;
  }

  bindConnection(serverId: string, connId: string): string | null {
    const previousConnId = this.connIdByServer.get(serverId) ?? null;
    if (previousConnId && previousConnId !== connId) {
      this.rejectAllForConnection(previousConnId, "Connection superseded");
      this.serverByConnId.delete(previousConnId);
      this.callbacks.closeSocket?.(previousConnId);
    }
    this.connIdByServer.set(serverId, connId);
    this.serverByConnId.set(connId, serverId);
    return previousConnId;
  }

  getConnectionId(serverId: string): string | undefined {
    return this.connIdByServer.get(serverId);
  }

  getServerId(connId: string): string | undefined {
    return this.serverByConnId.get(connId);
  }

  hasConnection(serverId: string): boolean {
    return this.connIdByServer.has(serverId);
  }

  markConnected(serverId: string): void {
    this.reconnectAttempts.set(serverId, 0);
  }

  nextReconnectDelayMs(serverId: string): number {
    const attempt = this.reconnectAttempts.get(serverId) ?? 0;
    const delay = computeValdiReconnectDelayMs(attempt);
    this.reconnectAttempts.set(serverId, attempt + 1);
    return delay;
  }

  getReconnectAttempt(serverId: string): number {
    return this.reconnectAttempts.get(serverId) ?? 0;
  }

  handleDisconnect(connId: string, reason = "Socket closed"): string | null {
    const serverId = this.serverByConnId.get(connId) ?? null;
    this.rejectAllForConnection(connId, reason);
    this.serverByConnId.delete(connId);
    if (serverId && this.connIdByServer.get(serverId) === connId) {
      this.connIdByServer.delete(serverId);
    }
    return serverId;
  }

  dispose(): void {
    for (const call of this.pendingCalls.values()) {
      if (call.timer !== null) clearTimeout(call.timer);
      call.reject(new Error("Session store disposed"));
    }
    this.pendingCalls.clear();
    this.connIdByServer.clear();
    this.serverByConnId.clear();
    this.reconnectAttempts.clear();
  }

  getPendingCount(): number {
    return this.pendingCalls.size;
  }

  request(
    serverId: string,
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<unknown> {
    const connId = this.connIdByServer.get(serverId);
    if (!connId) {
      return Promise.reject(new Error("Socket not connected"));
    }
    const id = this.nextRpcId++;
    const rpcKey = `${connId}:${id}`;
    const effectiveTimeout = timeoutMs ?? this.callbacks.defaultTimeoutMs ?? 30000;
    const frameJson = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });

    return new Promise((resolve, reject) => {
      const timer =
        effectiveTimeout > 0
          ? setTimeout(() => {
              const active = this.pendingCalls.get(rpcKey);
              if (!active) return;
              this.pendingCalls.delete(rpcKey);
              active.reject(new Error(`RPC timeout (${method})`));
            }, effectiveTimeout)
          : null;

      this.pendingCalls.set(rpcKey, {
        rpcKey,
        connId,
        serverId,
        id,
        method,
        resolve,
        reject,
        timer,
      });

      try {
        this.callbacks.sendFrame(connId, frameJson);
      } catch (err) {
        if (timer !== null) clearTimeout(timer);
        this.pendingCalls.delete(rpcKey);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  notify(serverId: string, method: string, params: Record<string, unknown>): boolean {
    const connId = this.connIdByServer.get(serverId);
    if (!connId) return false;
    this.callbacks.sendFrame(connId, JSON.stringify({ jsonrpc: "2.0", method, params }));
    return true;
  }

  respond(
    serverId: string,
    requestId: string | number,
    result: Record<string, unknown>,
  ): boolean {
    const connId = this.connIdByServer.get(serverId);
    if (!connId) return false;
    this.callbacks.sendFrame(connId, JSON.stringify({ jsonrpc: "2.0", id: requestId, result }));
    return true;
  }

  handleMessage(connId: string, rawData: string): void {
    const serverId = this.serverByConnId.get(connId);
    if (!serverId) return;

    let msg: Record<string, unknown> | null = null;
    try {
      msg = asObj(JSON.parse(rawData));
    } catch {
      return;
    }
    if (!msg) return;

    if (
      msg.id !== undefined &&
      (msg.result !== undefined || msg.error !== undefined) &&
      !msg.method
    ) {
      const rpcKey = `${connId}:${String(msg.id)}`;
      const pending = this.pendingCalls.get(rpcKey);
      if (pending) {
        this.pendingCalls.delete(rpcKey);
        if (pending.timer !== null) clearTimeout(pending.timer);
        if (msg.error) {
          const errObj = asObj(msg.error);
          const codeSuffix = typeof errObj?.code === "number" ? ` [${errObj.code}]` : "";
          const errMsg =
            typeof errObj?.message === "string" ? errObj.message : `RPC Error${codeSuffix}`;
          pending.reject(new Error(errMsg));
        } else {
          pending.resolve(msg.result);
        }
      }
      return;
    }

    const method = typeof msg.method === "string" ? msg.method : "";
    if (!method) return;
    const params = asObj(msg.params) ?? {};

    if (msg.id !== undefined && (typeof msg.id === "string" || typeof msg.id === "number")) {
      this.callbacks.onServerRequest?.(serverId, msg.id, method, params);
      return;
    }

    this.callbacks.onNotification?.(serverId, method, params);
  }

  private rejectAllForConnection(connId: string, reason: string): void {
    for (const [key, call] of this.pendingCalls.entries()) {
      if (call.connId === connId) {
        if (call.timer !== null) clearTimeout(call.timer);
        this.pendingCalls.delete(key);
        call.reject(new Error(reason));
      }
    }
  }
}

export interface HeadlessQuestionOptionSpec {
  readonly id: string;
  readonly label: string;
  readonly description?: string | null;
}

export interface HeadlessQuestionItemSpec {
  readonly id: string;
  readonly header?: string | null;
  readonly prompt: string;
  readonly multiSelect: boolean;
  readonly allowOther: boolean;
  readonly options: readonly HeadlessQuestionOptionSpec[];
}

export type ParsedServerInboundInteraction =
  | {
      readonly kind: "approval";
      readonly rpcRequestId: string | number;
      readonly method: string;
      readonly threadId: string;
      readonly isCommand: boolean;
      readonly command: string | null;
      readonly reason: string | null;
      readonly isElicitation: boolean;
    }
  | {
      readonly kind: "question";
      readonly rpcRequestId: string | number;
      readonly method: string;
      readonly threadId: string;
      readonly questions: readonly HeadlessQuestionItemSpec[];
    };

export function parseServerInboundInteraction(
  requestId: string | number,
  method: string,
  params: Record<string, unknown>,
): ParsedServerInboundInteraction | null {
  const threadId = typeof params.threadId === "string" ? params.threadId : "";
  if (!threadId) return null;

  if (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval"
  ) {
    const isCommand = method === "item/commandExecution/requestApproval";
    return {
      kind: "approval",
      rpcRequestId: requestId,
      method,
      threadId,
      isCommand,
      command: typeof params.command === "string" ? params.command : null,
      reason: typeof params.reason === "string" ? params.reason : null,
      isElicitation: false,
    };
  }

  if (method === "mcpServer/elicitation/request") {
    const message = typeof params.message === "string" ? params.message : null;
    const serverName = typeof params.serverName === "string" ? params.serverName : null;
    return {
      kind: "approval",
      rpcRequestId: requestId,
      method,
      threadId,
      isCommand: false,
      command: serverName,
      reason: message,
      isElicitation: true,
    };
  }

  if (method === "item/tool/requestUserInput") {
    const rawQuestions = Array.isArray(params.questions) ? params.questions : [];
    const questions: HeadlessQuestionItemSpec[] = [];
    rawQuestions.forEach((rawQ, qIdx) => {
      const qObj = asObj(rawQ);
      if (!qObj) return;
      const qId = typeof qObj.id === "string" && qObj.id ? qObj.id : `q-${qIdx}`;
      const prompt =
        typeof qObj.question === "string"
          ? qObj.question
          : typeof qObj.prompt === "string"
            ? qObj.prompt
            : "";
      if (!prompt) return;
      const rawOpts = Array.isArray(qObj.options) ? qObj.options : [];
      const options: HeadlessQuestionOptionSpec[] = [];
      rawOpts.forEach((rawOpt, oIdx) => {
        if (typeof rawOpt === "string") {
          options.push({ id: `opt-${oIdx}`, label: rawOpt });
          return;
        }
        const optObj = asObj(rawOpt);
        if (!optObj) return;
        const label =
          typeof optObj.label === "string"
            ? optObj.label
            : typeof optObj.title === "string"
              ? optObj.title
              : "";
        if (!label) return;
        options.push({
          id: typeof optObj.id === "string" && optObj.id ? optObj.id : `opt-${oIdx}`,
          label,
          description: typeof optObj.description === "string" ? optObj.description : null,
        });
      });
      questions.push({
        id: qId,
        header: typeof qObj.header === "string" ? qObj.header : null,
        prompt,
        multiSelect: Boolean(qObj.isMultiSelect ?? qObj.multiSelect),
        allowOther: qObj.isOtherAllowed !== false,
        options,
      });
    });

    if (questions.length === 0) return null;
    return {
      kind: "question",
      rpcRequestId: requestId,
      method,
      threadId,
      questions,
    };
  }

  return null;
}

export function buildApprovalServerReply(
  method: string,
  decision: "accept" | "acceptForSession" | "decline",
): Record<string, unknown> {
  if (method === "mcpServer/elicitation/request") {
    return {
      action: decision === "decline" ? "decline" : "accept",
      content: {},
    };
  }
  return { decision };
}

export function buildUserInputQuestionServerReply(
  questions: readonly HeadlessQuestionItemSpec[],
  draftsByQuestionId: Readonly<
    Record<string, { readonly selectedIds: readonly string[]; readonly otherText: string }>
  >,
): Record<string, unknown> {
  const answers: Record<string, { answers: string[] }> = {};
  for (const q of questions) {
    const draft = draftsByQuestionId[q.id];
    const pickedLabels: string[] = [];
    if (draft) {
      for (const optId of draft.selectedIds) {
        const opt = q.options.find((o) => o.id === optId);
        if (opt) pickedLabels.push(opt.label);
      }
      const trimmedOther = draft.otherText.trim();
      if (trimmedOther) {
        pickedLabels.push(trimmedOther);
      }
    }
    answers[q.id] = { answers: pickedLabels };
  }
  return { answers };
}

export interface ParsedThreadReadPage {
  readonly turns: readonly unknown[];
  readonly nextCursor: string | null;
  readonly hasOlder: boolean;
  readonly activeTurnId: string | null;
  readonly running: boolean;
}

export function parseThreadReadPage(res: unknown): ParsedThreadReadPage {
  const rec = asObj(res);
  const threadObj = rec ? (asObj(rec.thread) ?? rec) : null;
  const turns = threadObj && Array.isArray(threadObj.turns) ? threadObj.turns : [];
  const nextCursor =
    typeof rec?.nextCursor === "string" && rec.nextCursor
      ? rec.nextCursor
      : typeof threadObj?.nextCursor === "string" && threadObj.nextCursor
        ? threadObj.nextCursor
        : null;
  const hasOlder = Boolean(rec?.hasMore ?? threadObj?.hasMore ?? nextCursor !== null);
  let activeTurnId: string | null = null;
  let running = false;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = asObj(turns[i]);
    if (turn && turn.status === "inProgress") {
      running = true;
      activeTurnId = typeof turn.id === "string" ? turn.id : null;
      break;
    }
  }
  return { turns, nextCursor, hasOlder, activeTurnId, running };
}

export function mergeOlderThreadTurns(
  olderTurns: readonly unknown[],
  existingTurns: readonly unknown[],
): unknown[] {
  if (olderTurns.length === 0) return [...existingTurns];
  const seenIds = new Set<string>();
  const merged: unknown[] = [];
  for (const turn of olderTurns) {
    const id = asObj(turn)?.id;
    if (typeof id === "string") {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    merged.push(turn);
  }
  for (const turn of existingTurns) {
    const id = asObj(turn)?.id;
    if (typeof id === "string") {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    merged.push(turn);
  }
  return merged;
}

export type HeadlessTurnDeliveryPlan =
  | { readonly mode: "steer"; readonly expectedTurnId: string }
  | { readonly mode: "server-queue" }
  | { readonly mode: "local-queue" }
  | { readonly mode: "turn-start" };

export function resolveHeadlessTurnDeliveryPlan(input: {
  readonly running: boolean;
  readonly activeTurnId: string | null;
  readonly immediateFollowUp: boolean;
  readonly serverSupportsQueue?: boolean;
}): HeadlessTurnDeliveryPlan {
  if (!input.running) {
    return { mode: "turn-start" };
  }
  if (input.immediateFollowUp && input.activeTurnId) {
    return { mode: "steer", expectedTurnId: input.activeTurnId };
  }
  if (input.serverSupportsQueue) {
    return { mode: "server-queue" };
  }
  return { mode: "local-queue" };
}

export function isTurnSteerConflictError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("expectedturnid") ||
    msg.includes("turn is not active") ||
    msg.includes("no active turn") ||
    msg.includes("conflict") ||
    msg.includes("already completed")
  );
}

export function extractForkedThreadId(res: unknown): string | null {
  const rec = asObj(res);
  if (!rec) return null;
  const threadObj = asObj(rec.thread);
  if (threadObj && typeof threadObj.id === "string" && threadObj.id) {
    return threadObj.id;
  }
  if (typeof rec.threadId === "string" && rec.threadId) {
    return rec.threadId;
  }
  if (typeof rec.id === "string" && rec.id) {
    return rec.id;
  }
  return null;
}

export function syncToUnifiedPreferences(input: {
  readonly nativePrefs?: {
    readonly themeMode?: "light" | "dark" | "system";
    readonly themeId?: string;
    readonly locale?: string;
    readonly touchMode?: "auto" | "on" | "off";
    readonly immediateFollowUp?: boolean;
    readonly notifyEnabled?: boolean;
    readonly voiceMethod?: "system" | "whisper";
    readonly servers?: readonly { readonly id: string; readonly name: string; readonly url: string }[];
    readonly activeServerId?: string | null;
  };
  readonly shellPrefs?: {
    readonly themePreference?: "light" | "dark" | "system";
    readonly themeId?: string;
    readonly localeOverride?: string;
    readonly touchMode?: "auto" | "on" | "off";
    readonly chatImmediateFollowUp?: boolean;
    readonly chatOpenPagesInRightPanel?: boolean;
    readonly chatNotifyEnabled?: boolean;
    readonly voiceProvider?: "auto" | "hunyuan" | "system";
    readonly disabledPluginIds?: readonly string[];
    readonly hosts?: readonly {
      readonly hostId: string;
      readonly displayName: string;
      readonly url: string;
      readonly hostKind?: "remote-control" | "cloud" | "local";
      readonly enabled?: boolean;
    }[];
  };
}): UnifiedWorkbenchPreferences {
  const n = input.nativePrefs;
  const s = input.shellPrefs;
  const serverByUrl = new Map<string, HeadlessServerRecord>();

  for (const srv of n?.servers ?? []) {
    if (!srv.url) continue;
    serverByUrl.set(srv.url.toLowerCase(), {
      id: srv.id,
      name: srv.name,
      url: srv.url,
      hostKind: "remote-control",
      enabled: true,
    });
  }
  for (const h of s?.hosts ?? []) {
    if (!h.url) continue;
    const key = h.url.toLowerCase();
    const prev = serverByUrl.get(key);
    serverByUrl.set(key, {
      id: prev?.id ?? h.hostId,
      name: h.displayName || prev?.name || h.url,
      url: h.url,
      hostKind: h.hostKind ?? prev?.hostKind ?? "remote-control",
      enabled: h.enabled ?? true,
    });
  }

  const localeOverride = s?.localeOverride ?? "";
  const locale = localeOverride || n?.locale || "zh-CN";

  return {
    themeMode: s?.themePreference ?? n?.themeMode ?? "system",
    themeId: s?.themeId ?? n?.themeId ?? "porcelain",
    locale,
    localeExplicit: Boolean(localeOverride),
    touchMode: s?.touchMode ?? n?.touchMode ?? "auto",
    immediateFollowUp: s?.chatImmediateFollowUp ?? n?.immediateFollowUp ?? true,
    openPagesInRightPanel: s?.chatOpenPagesInRightPanel ?? true,
    notifyEnabled: s?.chatNotifyEnabled ?? n?.notifyEnabled ?? false,
    voiceMode: s?.voiceProvider ?? n?.voiceMethod ?? "auto",
    disabledPluginIds: s?.disabledPluginIds ? [...s.disabledPluginIds] : [],
    servers: Array.from(serverByUrl.values()),
    activeServerId: n?.activeServerId ?? Array.from(serverByUrl.values())[0]?.id ?? null,
  };
}
