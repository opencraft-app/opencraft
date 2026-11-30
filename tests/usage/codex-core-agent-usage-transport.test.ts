import assert from "node:assert/strict";
import test from "node:test";
import { LOGICAL_CLIENT_FIELD } from "@opencraft/app-host-protocol";
import type { DuplexTransport, TransportStatus } from "@opencraft/appserver-client/transport";
import type { AgentUsageSnapshot, CodexAccountView } from "@opencraft/appserver-protocol";
import {
  CodexCoreAgentUsageTransport,
  projectCodexCoreAccountsUsage,
  type CodexCoreAccountControl,
} from "../../apps/opencraft-daemon/src/codex-core-agent-usage-transport.js";

function makeAccount(overrides: Partial<CodexAccountView> = {}): CodexAccountView {
  return {
    id: "acc-1",
    label: "Account 1",
    priority: 0,
    enabled: true,
    credentialConfigured: true,
    email: "operator-pool@example.com",
    subscriptionType: "pro",
    rateLimitTier: "default",
    status: "ready",
    observedAt: 1_700_000_000_000,
    heldUntil: null,
    lastUsedAt: null,
    lastUsedHostId: null,
    limitWindows: [
      {
        slot: "secondary",
        windowMinutes: 10_080,
        utilization: 0.42,
        resetAt: 1_700_500_000_000,
        observedAt: 1_700_000_000_000,
      },
      {
        slot: "primary",
        windowMinutes: 300,
        utilization: 0.185,
        resetAt: 1_700_018_000_000,
        observedAt: 1_700_000_000_000,
      },
    ],
    ...overrides,
  };
}

class FakeTransport implements DuplexTransport {
  status: TransportStatus = { state: "open" };
  private readonly messageListeners = new Set<(frame: string) => void>();
  private readonly statusListeners = new Set<(status: TransportStatus) => void>();
  readonly sent: string[] = [];
  onSend?: (frame: string) => void;

  async connect() {
    this.status = { state: "open" };
  }

  async send(frame: string) {
    this.sent.push(frame);
    this.onSend?.(frame);
  }

  emitMessage(frame: string) {
    for (const listener of this.messageListeners) listener(frame);
  }

  emitStatus(status: TransportStatus) {
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }

  subscribeMessage(listener: (frame: string) => void) {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  subscribeStatus(listener: (status: TransportStatus) => void) {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  async close() {
    this.emitStatus({ state: "closed" });
    this.messageListeners.clear();
    this.statusListeners.clear();
  }
}

test("projectCodexCoreAccountsUsage orders windows, converts utilization to percent, and omits pool email", () => {
  const projected = projectCodexCoreAccountsUsage([makeAccount()]);
  assert.deepEqual(projected, {
    id: "codex",
    status: "ok",
    plan: "pro",
    observedAt: 1_700_000_000_000,
    windows: [
      {
        kind: "rateLimit",
        durationMinutes: 300,
        usedPercent: 18.5,
        resetsAt: 1_700_018_000_000,
        cost: null,
      },
      {
        kind: "rateLimit",
        durationMinutes: 10_080,
        usedPercent: 42,
        resetsAt: 1_700_500_000_000,
        cost: null,
      },
    ],
  });
  assert.equal("account" in projected!, false);
});

test("projectCodexCoreAccountsUsage prefers ready pool capacity, falls back to earliest reset when exhausted, and handles errors", () => {
  const exhaustedLater = makeAccount({
    id: "acc-exhausted-later",
    priority: 0,
    status: "exhausted",
    limitWindows: [
      {
        slot: "primary",
        windowMinutes: 300,
        utilization: 1,
        resetAt: 1_700_090_000_000,
        observedAt: 1_700_000_000_000,
      },
    ],
  });
  const readyBackup = makeAccount({
    id: "acc-ready",
    priority: 1,
    status: "ready",
    subscriptionType: "team",
    limitWindows: [
      {
        slot: "primary",
        windowMinutes: 300,
        utilization: 0.12,
        resetAt: 1_700_020_000_000,
        observedAt: 1_700_000_000_000,
      },
    ],
  });
  const fromMixedPool = projectCodexCoreAccountsUsage([exhaustedLater, readyBackup]);
  assert.equal(fromMixedPool?.plan, "team");
  assert.equal(fromMixedPool?.windows[0]?.usedPercent, 12);

  const exhaustedEarlier = makeAccount({
    id: "acc-exhausted-earlier",
    priority: 2,
    status: "exhausted",
    limitWindows: [
      {
        slot: "primary",
        windowMinutes: 300,
        utilization: 1,
        resetAt: 1_700_010_000_000,
        observedAt: 1_700_000_000_000,
      },
    ],
  });
  const fromExhaustedPool = projectCodexCoreAccountsUsage([exhaustedLater, exhaustedEarlier]);
  assert.equal(fromExhaustedPool?.status, "ok");
  assert.equal(fromExhaustedPool?.windows[0]?.usedPercent, 100);
  assert.equal(fromExhaustedPool?.windows[0]?.resetsAt, 1_700_010_000_000);

  const expired = projectCodexCoreAccountsUsage([
    makeAccount({
      status: "error",
      limitWindows: [],
      maintenance: {
        state: "error",
        checkedAt: 1_700_000_000_000,
        lastSuccessAt: null,
        failure: {
          code: "credential-expired",
          stage: "renewal",
          retryable: false,
          occurredAt: 1_700_000_000_000,
          diagnosticId: "diag-1",
        },
      },
    }),
  ]);
  assert.equal(expired?.status, "expired");

  assert.equal(
    projectCodexCoreAccountsUsage([
      makeAccount({ enabled: false }),
      makeAccount({ id: "acc-2", credentialConfigured: false }),
    ]),
    null,
  );
});

test("CodexCoreAgentUsageTransport enriches signedOut codex replies, skips when already ok, and rate-limits force refresh", async () => {
  const inner = new FakeTransport();
  let now = 1_700_000_100_000;
  const controlCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const control: CodexCoreAccountControl = {
    async accountRequest(method, params) {
      controlCalls.push({ method, params });
      if (method === "opencraft/codex/accounts/refresh") {
        return {
          accounts: [
            makeAccount({
              limitWindows: [
                { slot: "primary", windowMinutes: 300, utilization: 0.25, resetAt: 1_700_018_000_000, observedAt: now },
              ],
            }),
          ],
        };
      }
      return { accounts: [makeAccount()] };
    },
  };

  const transport = new CodexCoreAgentUsageTransport(inner, control, {
    refreshCooldownMs: 30_000,
    now: () => now,
  });
  const received: Array<Record<string, unknown>> = [];
  transport.subscribeMessage((frame) => received.push(JSON.parse(frame)));

  const sendUsage = async (id: string, force: boolean, innerReply: object) => {
    const wait = new Promise<Record<string, unknown>>((resolve) => {
      const stop = transport.subscribeMessage((frame) => {
        const parsed = JSON.parse(frame) as Record<string, unknown>;
        if (parsed.id === id) {
          stop();
          resolve(parsed);
        }
      });
    });
    inner.onSend = () =>
      inner.emitMessage(JSON.stringify({ jsonrpc: "2.0", id, [LOGICAL_CLIENT_FIELD]: "c1", ...innerReply }));
    await transport.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "opencraft/agents/usage",
        params: { force },
        [LOGICAL_CLIENT_FIELD]: "c1",
      }),
    );
    return wait;
  };

  // 1. signedOut codex is enriched from codex-core while preserving cursor & conversation.
  const signedOutSnapshot: AgentUsageSnapshot = {
    readAt: now,
    conversation: {
      threadId: "cursor_1",
      providerId: "cursor",
      observedAt: now,
      context: { usedTokens: 100, limitTokens: 1000 },
      total: null,
      last: null,
    },
    providers: [
      { id: "codex", status: "signedOut", plan: null, windows: [], observedAt: null },
      {
        id: "cursor",
        status: "ok",
        plan: "Pro",
        windows: [{ kind: "plan", durationMinutes: null, usedPercent: 50, resetsAt: null, cost: null }],
        observedAt: now,
      },
    ],
  };
  const r1 = await sendUsage("u1", false, { result: signedOutSnapshot });
  const snap1 = r1.result as AgentUsageSnapshot;
  assert.equal(snap1.providers[0]?.id, "codex");
  assert.equal(snap1.providers[0]?.status, "ok");
  assert.equal(snap1.providers[0]?.windows[0]?.usedPercent, 18.5);
  assert.equal(snap1.providers[1]?.id, "cursor");
  assert.equal(snap1.providers[1]?.status, "ok");
  assert.equal(snap1.conversation?.threadId, "cursor_1");
  assert.deepEqual(
    controlCalls.map((c) => c.method),
    ["opencraft/codex/accounts/list"],
  );

  // 2. force=true triggers refresh once; another force=true inside cooldown skips refresh.
  const r2 = await sendUsage("u2", true, { result: signedOutSnapshot });
  assert.equal((r2.result as AgentUsageSnapshot).providers[0]?.windows[0]?.usedPercent, 25);
  assert.deepEqual(
    controlCalls.slice(1).map((c) => c.method),
    ["opencraft/codex/accounts/list", "opencraft/codex/accounts/refresh"],
  );

  now += 5_000;
  const r3 = await sendUsage("u3", true, { result: signedOutSnapshot });
  assert.equal((r3.result as AgentUsageSnapshot).providers[0]?.windows[0]?.usedPercent, 18.5);
  assert.deepEqual(
    controlCalls.slice(3).map((c) => c.method),
    ["opencraft/codex/accounts/list"],
  );

  // 3. Already-ok local CLI codex reply bypasses codex-core completely.
  const okCountBefore = controlCalls.length;
  const okSnapshot: AgentUsageSnapshot = {
    readAt: now,
    conversation: null,
    providers: [
      {
        id: "codex",
        status: "ok",
        plan: "plus",
        account: "cli@example.com",
        windows: [{ kind: "rateLimit", durationMinutes: 300, usedPercent: 9, resetsAt: null, cost: null }],
        observedAt: now,
      },
      { id: "cursor", status: "signedOut", plan: null, windows: [], observedAt: null },
    ],
  };
  const r4 = await sendUsage("u4", false, { result: okSnapshot });
  assert.equal((r4.result as AgentUsageSnapshot).providers[0]?.account, "cli@example.com");
  assert.equal(controlCalls.length, okCountBefore);

  // 4. -32601 from a Pi-only host synthesizes snapshot from codex-core.
  const r5 = await sendUsage("u5", false, {
    error: { code: -32601, message: "Agent usage is unavailable on this Host" },
  });
  assert.equal(r5.error, undefined);
  assert.equal((r5.result as AgentUsageSnapshot).providers[0]?.id, "codex");
  assert.equal((r5.result as AgentUsageSnapshot).providers[0]?.windows[0]?.usedPercent, 18.5);

  await transport.close();
});

test("CodexCoreAgentUsageTransport preserves original reply on core failure and drops replies after client disconnect", async () => {
  const inner = new FakeTransport();
  let resolveLookup!: (value: unknown) => void;
  let mode: "fail" | "hang" = "fail";
  const control: CodexCoreAccountControl = {
    accountRequest() {
      if (mode === "fail") return Promise.reject(new Error("core unavailable"));
      return new Promise((resolve) => {
        resolveLookup = resolve;
      });
    },
  };

  const transport = new CodexCoreAgentUsageTransport(inner, control, { lookupTimeoutMs: 5_000 });
  const received: Array<Record<string, unknown>> = [];
  transport.subscribeMessage((frame) => received.push(JSON.parse(frame)));

  const signedOutReply = {
    jsonrpc: "2.0",
    id: "u-fail",
    [LOGICAL_CLIENT_FIELD]: "c1",
    result: {
      readAt: 1,
      conversation: null,
      providers: [{ id: "codex", status: "signedOut", plan: null, windows: [], observedAt: null }],
    },
  };
  const waitFail = new Promise<Record<string, unknown>>((resolve) => {
    const stop = transport.subscribeMessage((frame) => {
      stop();
      resolve(JSON.parse(frame));
    });
  });
  inner.onSend = () => inner.emitMessage(JSON.stringify(signedOutReply));
  await transport.send(
    JSON.stringify({
      jsonrpc: "2.0",
      id: "u-fail",
      method: "opencraft/agents/usage",
      params: {},
      [LOGICAL_CLIENT_FIELD]: "c1",
    }),
  );
  const failedFallback = await waitFail;
  assert.deepEqual(failedFallback, signedOutReply);

  // Disconnect while codex-core lookup is in flight: reply must be dropped.
  mode = "hang";
  inner.onSend = () =>
    inner.emitMessage(
      JSON.stringify({
        ...signedOutReply,
        id: "u-disconnected",
      }),
    );
  await transport.send(
    JSON.stringify({
      jsonrpc: "2.0",
      id: "u-disconnected",
      method: "opencraft/agents/usage",
      params: {},
      [LOGICAL_CLIENT_FIELD]: "c1",
    }),
  );
  inner.onSend = undefined;
  await transport.send(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "runtime/client/disconnect",
      params: {},
      [LOGICAL_CLIENT_FIELD]: "c1",
    }),
  );
  const countBeforeResolve = received.length;
  resolveLookup({ accounts: [makeAccount()] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(received.length, countBeforeResolve);

  await transport.close();
});
