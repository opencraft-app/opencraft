import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import type {
  DuplexTransport,
  TransportStatus,
  TransportSubmissionContext,
} from "@opencraft/appserver-client/transport";
import type {
  AgentProviderUsage,
  AgentUsageSnapshot,
  AgentUsageWindow,
  CodexAccountView,
} from "@opencraft/appserver-protocol";

export interface CodexCoreAccountControl {
  accountRequest(method: string, params: Record<string, unknown>): Promise<unknown>;
}

const DEFAULT_REFRESH_COOLDOWN_MS = 30_000;
const DEFAULT_LOOKUP_TIMEOUT_MS = 10_000;

function extractWindows(account: CodexAccountView): AgentUsageWindow[] {
  const ordered = [...(account.limitWindows ?? [])].sort((left, right) =>
    left.slot === right.slot ? 0 : left.slot === "primary" ? -1 : 1,
  );
  const windows: AgentUsageWindow[] = [];
  for (const window of ordered) {
    if (typeof window.utilization !== "number" || !Number.isFinite(window.utilization) || window.utilization < 0) {
      continue;
    }
    const durationMinutes =
      typeof window.windowMinutes === "number" && Number.isFinite(window.windowMinutes) && window.windowMinutes > 0
        ? window.windowMinutes
        : null;
    const resetsAt = typeof window.resetAt === "number" && Number.isFinite(window.resetAt) ? window.resetAt : null;
    windows.push({
      kind: "rateLimit",
      durationMinutes,
      usedPercent: Math.max(0, Math.min(100, Math.round(window.utilization * 1000) / 10)),
      resetsAt,
      cost: null,
    });
  }
  return windows;
}

function earliestResetAt(windows: readonly AgentUsageWindow[]): number {
  let earliest = Number.POSITIVE_INFINITY;
  for (const window of windows) {
    if (window.resetsAt !== null && window.resetsAt < earliest) earliest = window.resetsAt;
  }
  return earliest;
}

function selectRepresentativeAccount(accounts: readonly CodexAccountView[]): CodexAccountView | null {
  const eligible = accounts
    .map((account, index) => ({ account, index, windows: extractWindows(account) }))
    .filter(({ account }) => account.enabled && account.credentialConfigured)
    .sort((left, right) => left.account.priority - right.account.priority || left.index - right.index);

  if (eligible.length === 0) return null;

  const readyWithWindows = eligible.find(({ account, windows }) => account.status === "ready" && windows.length > 0);
  if (readyWithWindows) return readyWithWindows.account;

  const ready = eligible.find(({ account }) => account.status === "ready");
  if (ready) return ready.account;

  const constrainedWithWindows = eligible
    .filter(
      ({ account, windows }) => (account.status === "exhausted" || account.status === "held") && windows.length > 0,
    )
    .sort((left, right) => {
      const resetDiff = earliestResetAt(left.windows) - earliestResetAt(right.windows);
      return resetDiff !== 0 ? resetDiff : left.account.priority - right.account.priority || left.index - right.index;
    });
  if (constrainedWithWindows.length > 0) return constrainedWithWindows[0]!.account;

  const constrained = eligible.find(({ account }) => account.status === "exhausted" || account.status === "held");
  if (constrained) return constrained.account;

  return eligible[0]!.account;
}

/**
 * Projects read-only Codex quota windows from the codex-core account pool into
 * an `AgentProviderUsage` snapshot. Operator emails are intentionally omitted so
 * shared-server members only receive quota state, never pool identities.
 */
export function projectCodexCoreAccountsUsage(accounts: readonly CodexAccountView[]): AgentProviderUsage | null {
  const chosen = selectRepresentativeAccount(accounts);
  if (!chosen) return null;

  const windows = extractWindows(chosen);
  const failureCode = chosen.maintenance?.failure?.code;
  const authExpired = failureCode === "credential-expired" || failureCode === "authorization-rejected";
  const status: AgentProviderUsage["status"] =
    chosen.status === "error" && authExpired
      ? "expired"
      : chosen.status === "error"
        ? "unavailable"
        : windows.length > 0 || chosen.observedAt !== null
          ? "ok"
          : "unavailable";

  let observedAt =
    typeof chosen.observedAt === "number" && Number.isFinite(chosen.observedAt) ? chosen.observedAt : null;
  if (observedAt === null) {
    for (const window of chosen.limitWindows ?? []) {
      if (typeof window.observedAt === "number" && Number.isFinite(window.observedAt)) {
        observedAt = observedAt === null ? window.observedAt : Math.max(observedAt, window.observedAt);
      }
    }
  }

  return {
    id: "codex",
    status,
    plan: chosen.subscriptionType || chosen.rateLimitTier || null,
    observedAt,
    windows,
  };
}

function parseAccountList(value: unknown): readonly CodexAccountView[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const accounts = (value as { readonly accounts?: unknown }).accounts;
  return Array.isArray(accounts) ? (accounts as readonly CodexAccountView[]) : null;
}

function isUsageSnapshot(value: unknown): value is AgentUsageSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as { readonly providers?: unknown };
  return Array.isArray(candidate.providers);
}

function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Codex core usage lookup timed out")), timeoutMs);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

interface PendingUsageRequest {
  readonly client: string;
  readonly force: boolean;
  readonly epoch: object;
}

/**
 * Supplements `opencraft/agents/usage` replies with read-only Codex quota
 * windows from `codex-core` when the local CLI credential file is absent
 * (`codex.status === "signedOut"`) or the underlying Host has no legacy DSH
 * usage handler (`-32601`).
 */
export class CodexCoreAgentUsageTransport implements DuplexTransport {
  private readonly listeners = new Set<(frame: string) => void>();
  private readonly pending = new Map<string, PendingUsageRequest>();
  private readonly clientEpochs = new Map<string, object>();
  private readonly release: () => void;
  private readonly refreshCooldownMs: number;
  private readonly lookupTimeoutMs: number;
  private readonly now: () => number;
  private lastRefreshAt = 0;
  private refreshFlight: Promise<readonly CodexAccountView[] | null> | null = null;
  private closed = false;

  constructor(
    private readonly inner: DuplexTransport,
    private readonly control: CodexCoreAccountControl,
    options?: {
      readonly refreshCooldownMs?: number;
      readonly lookupTimeoutMs?: number;
      readonly now?: () => number;
    },
  ) {
    this.refreshCooldownMs = options?.refreshCooldownMs ?? DEFAULT_REFRESH_COOLDOWN_MS;
    this.lookupTimeoutMs = options?.lookupTimeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS;
    this.now = options?.now ?? Date.now;
    this.release = inner.subscribeMessage((frame) => {
      this.handleInnerMessage(frame);
    });
  }

  get status() {
    return this.inner.status;
  }

  connect(signal?: AbortSignal) {
    return this.inner.connect(signal);
  }

  subscribeStatus(listener: (status: TransportStatus) => void) {
    return this.inner.subscribeStatus((status) => {
      if (status.state === "failed" || status.state === "closed") {
        this.pending.clear();
        this.clientEpochs.clear();
      }
      listener(status);
    });
  }

  subscribeMessage(listener: (frame: string) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  send(frame: string, signal?: AbortSignal) {
    return this.sendWithContext(frame, { sender: null }, signal);
  }

  async sendWithContext(frame: string, context: TransportSubmissionContext, signal?: AbortSignal): Promise<void> {
    this.observeOutbound(frame);
    if (this.inner.sendWithContext) await this.inner.sendWithContext(frame, context, signal);
    else await this.inner.send(frame, signal);
  }

  async close() {
    this.closed = true;
    this.pending.clear();
    this.clientEpochs.clear();
    this.release();
    this.listeners.clear();
    await this.inner.close();
  }

  private emit(frame: string) {
    for (const listener of this.listeners) listener(frame);
  }

  private epochFor(client: string): object {
    let epoch = this.clientEpochs.get(client);
    if (!epoch) {
      epoch = {};
      this.clientEpochs.set(client, epoch);
    }
    return epoch;
  }

  private observeOutbound(frame: string) {
    let message: Record<string, unknown>;
    try {
      const parsed = JSON.parse(frame);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    const client = typeof message[LOGICAL_CLIENT_FIELD] === "string" ? message[LOGICAL_CLIENT_FIELD] : "";
    if (message.method === "runtime/client/disconnect") {
      this.clientEpochs.delete(client);
      for (const [key, entry] of this.pending) {
        if (entry.client === client) this.pending.delete(key);
      }
      return;
    }
    if (message.method === "initialize") {
      this.clientEpochs.set(client, {});
      return;
    }
    if (message.method !== "opencraft/agents/usage") return;
    if (typeof message.id !== "string" && typeof message.id !== "number") return;
    const params =
      message.params && typeof message.params === "object" && !Array.isArray(message.params)
        ? (message.params as { readonly force?: unknown })
        : null;
    this.pending.set(JSON.stringify([client, message.id]), {
      client,
      force: params?.force === true,
      epoch: this.epochFor(client),
    });
  }

  private handleInnerMessage(frame: string) {
    if (this.pending.size === 0) {
      this.emit(frame);
      return;
    }
    let message: Record<string, unknown>;
    try {
      const parsed = JSON.parse(frame);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        this.emit(frame);
        return;
      }
      message = parsed as Record<string, unknown>;
    } catch {
      this.emit(frame);
      return;
    }
    if (message.method !== undefined || (typeof message.id !== "string" && typeof message.id !== "number")) {
      this.emit(frame);
      return;
    }
    const client = typeof message[LOGICAL_CLIENT_FIELD] === "string" ? message[LOGICAL_CLIENT_FIELD] : "";
    const key = JSON.stringify([client, message.id]);
    const tracked = this.pending.get(key);
    if (!tracked) {
      this.emit(frame);
      return;
    }
    this.pending.delete(key);

    const unsupportedError =
      message.error &&
      typeof message.error === "object" &&
      !Array.isArray(message.error) &&
      (message.error as { readonly code?: unknown }).code === -32601;

    if (!unsupportedError) {
      if (message.error || !isUsageSnapshot(message.result)) {
        this.emit(frame);
        return;
      }
      const existingCodex = message.result.providers.find((provider) => provider.id === "codex");
      if (existingCodex && existingCodex.status !== "signedOut") {
        this.emit(frame);
        return;
      }
    }

    void this.enrichAndEmit(frame, message, tracked, Boolean(unsupportedError));
  }

  private async readCodexCoreUsage(force: boolean): Promise<AgentProviderUsage | null> {
    const listed = parseAccountList(
      await withTimeout(this.control.accountRequest("opencraft/codex/accounts/list", {}), this.lookupTimeoutMs),
    );
    if (!listed) return null;
    const initial = projectCodexCoreAccountsUsage(listed);
    if (!initial) return null;

    if (force && this.now() - this.lastRefreshAt >= this.refreshCooldownMs) {
      const target = selectRepresentativeAccount(listed);
      if (target) {
        const refreshed = await this.refreshAccount(target.id);
        const projected = refreshed ? projectCodexCoreAccountsUsage(refreshed) : null;
        if (projected) return projected;
      }
    }
    return initial;
  }

  private async refreshAccount(accountId: string): Promise<readonly CodexAccountView[] | null> {
    if (this.refreshFlight) return this.refreshFlight;
    const startedAt = this.now();
    const flight = withTimeout(
      this.control.accountRequest("opencraft/codex/accounts/refresh", { accountId }),
      this.lookupTimeoutMs,
    )
      .then((value) => {
        this.lastRefreshAt = startedAt;
        return parseAccountList(value);
      })
      .catch(() => null)
      .finally(() => {
        if (this.refreshFlight === flight) this.refreshFlight = null;
      });
    this.refreshFlight = flight;
    return flight;
  }

  private async enrichAndEmit(
    originalFrame: string,
    message: Record<string, unknown>,
    tracked: PendingUsageRequest,
    fromUnsupportedError: boolean,
  ) {
    let enriched: AgentProviderUsage | null = null;
    try {
      enriched = await this.readCodexCoreUsage(tracked.force);
    } catch {
      enriched = null;
    }
    if (this.closed || this.clientEpochs.get(tracked.client) !== tracked.epoch) return;
    if (!enriched) {
      this.emit(originalFrame);
      return;
    }

    if (fromUnsupportedError) {
      const synthesized: AgentUsageSnapshot = {
        providers: [enriched, { id: "cursor", status: "signedOut", plan: null, windows: [], observedAt: null }],
        conversation: null,
        readAt: this.now(),
      };
      this.emit(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          ...(message[LOGICAL_CLIENT_FIELD] !== undefined
            ? { [LOGICAL_CLIENT_FIELD]: message[LOGICAL_CLIENT_FIELD] }
            : {}),
          result: synthesized,
        }),
      );
      return;
    }

    const snapshot = message.result as AgentUsageSnapshot;
    const hasCodex = snapshot.providers.some((provider) => provider.id === "codex");
    const providers = hasCodex
      ? snapshot.providers.map((provider) => (provider.id === "codex" ? enriched : provider))
      : [enriched, ...snapshot.providers];
    this.emit(
      JSON.stringify({
        ...message,
        result: { ...snapshot, providers },
      }),
    );
  }
}
