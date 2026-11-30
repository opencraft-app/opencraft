import assert from "node:assert/strict";
import test from "node:test";
import {
  buildUsageMachineOptions,
  isQuotaRelevantThreadId,
  isUnsupportedAgentUsageError,
  isUsageUnsupportedHost,
  resolveUsageHostId,
  sanitizeEndpointDetail,
  selectEffectiveUsageHostId,
} from "../../apps/workbench-web/src/components/agent-usage-machines.ts";

test("sanitizeEndpointDetail strips scheme, userinfo, query, and hash without leaking tokens", () => {
  assert.equal(
    sanitizeEndpointDetail("wss://user:secret-pass@dev.example.com:10100/rpc?token=topsecret#frag"),
    "dev.example.com:10100/rpc",
  );
  assert.equal(sanitizeEndpointDetail("https://join.woa.com/servers/mason/?session=abc"), "join.woa.com/servers/mason");
  assert.equal(sanitizeEndpointDetail("admin:pw@10.0.0.8:8080/ws?api_key=123#top"), "10.0.0.8:8080/ws");
  assert.equal(sanitizeEndpointDetail("   "), null);
  assert.equal(sanitizeEndpointDetail(null), null);
});

test("buildUsageMachineOptions disambiguates duplicate names, reflects connection phase, and skips disabled hosts", () => {
  const machines = buildUsageMachineOptions({
    hosts: [
      { hostId: "local", kind: "local", label: "Local Host" },
      { hostId: "remote-a", kind: "remote", label: "Remote A" },
      { hostId: "remote-b", kind: "remote", label: "Remote B" },
      { hostId: "disabled-c", kind: "remote", label: "Disabled C" },
    ],
    profiles: [
      {
        hostId: "local",
        enabled: true,
        displayName: "Local",
        transportEndpoint: null,
        executionLocation: null,
        machineIdentity: null,
      },
      {
        hostId: "remote-a",
        enabled: true,
        displayName: "Mason Dev A",
        transportEndpoint: "wss://user:pass@9.135.102.192:10100/rpc?token=secret",
        executionLocation: "shanghai",
        machineIdentity: { machineId: "machine-a", name: "Mason 开发机" },
      },
      {
        hostId: "remote-b",
        enabled: true,
        displayName: "Mason Dev B",
        transportEndpoint: "https://join.woa.com/servers/mason?token=hidden",
        executionLocation: null,
        machineIdentity: { machineId: "machine-b", name: "Mason 开发机" },
      },
      {
        hostId: "disabled-c",
        enabled: false,
        displayName: "Disabled",
        transportEndpoint: "https://disabled.example.com",
        executionLocation: null,
        machineIdentity: { machineId: "machine-c", name: "Disabled" },
      },
    ],
    getPhase: (hostId) => (hostId === "remote-b" ? "reconnecting" : "ready"),
    localFallbackLabel: "Local",
  });

  assert.deepEqual(machines, [
    {
      hostId: "local",
      label: "Local",
      remote: false,
      connected: true,
      detail: "local",
    },
    {
      hostId: "remote-a",
      label: "Mason 开发机",
      remote: true,
      connected: true,
      detail: "9.135.102.192:10100/rpc",
    },
    {
      hostId: "remote-b",
      label: "Mason 开发机",
      remote: true,
      connected: false,
      detail: "join.woa.com/servers/mason",
    },
  ]);
});

test("buildUsageMachineOptions groups hosts sharing a physical machineId and omits Codex-only machines", () => {
  const profiles = [
    {
      hostId: "opencraft-server",
      enabled: true,
      displayName: "Server",
      transportEndpoint: "join.woa.com",
      executionLocation: "This server",
      agent: "OpenCraft" as const,
      machineIdentity: { machineId: "faeed503", name: "Mason 开发机" },
    },
    {
      hostId: "local-codex",
      enabled: true,
      displayName: "Server",
      transportEndpoint: "Server",
      executionLocation: "This server",
      agent: "Codex" as const,
      machineIdentity: { machineId: "faeed503", name: "Mason 开发机" },
    },
    {
      hostId: "ssh:codex-box",
      enabled: true,
      displayName: "Remote Codex",
      transportEndpoint: null,
      executionLocation: "Remote Codex",
      agent: "Codex" as const,
      machineIdentity: { machineId: "remote-codex-only", name: "Remote Codex" },
    },
  ];
  const machines = buildUsageMachineOptions({
    hosts: [
      { hostId: "opencraft-server", kind: "durable", label: "Server" },
      { hostId: "local-codex", kind: "durable", label: "Server" },
      { hostId: "ssh:codex-box", kind: "remote-ssh", label: "Remote Codex" },
    ],
    profiles,
    getPhase: () => "ready",
    localFallbackLabel: "Local",
  });

  assert.deepEqual(machines, [
    {
      hostId: "opencraft-server",
      memberHostIds: ["opencraft-server", "local-codex"],
      label: "Mason 开发机",
      remote: true,
      connected: true,
      detail: "join.woa.com",
    },
  ]);
  assert.equal(resolveUsageHostId(machines, "local-codex"), "opencraft-server");
  assert.equal(resolveUsageHostId(machines, "opencraft-server"), "opencraft-server");
  assert.equal(resolveUsageHostId(machines, "ssh:codex-box"), null);
  assert.equal(selectEffectiveUsageHostId(machines, "local-codex", "local-codex"), "opencraft-server");
  assert.equal(selectEffectiveUsageHostId(machines, null, "ssh:codex-box"), "opencraft-server");
  assert.equal(selectEffectiveUsageHostId([], null, "ssh:codex-box"), null);
  assert.equal(isUsageUnsupportedHost("local-codex", profiles), true);
  assert.equal(isUsageUnsupportedHost("ssh:codex-box", profiles), true);
  assert.equal(isUsageUnsupportedHost("opencraft-server", profiles), false);
});

test("selectEffectiveUsageHostId honors explicit machine choice while mapping memberHostIds to their owner", () => {
  const machines = [
    {
      hostId: "opencraft-server",
      memberHostIds: ["opencraft-server", "local-codex"],
      label: "Mason 开发机",
      remote: true,
      connected: true,
      detail: "join.woa.com",
    },
    {
      hostId: "remote-b",
      label: "Dev B",
      remote: true,
      connected: true,
      detail: "dev-b.example.com",
    },
  ];
  assert.equal(selectEffectiveUsageHostId(machines, "local-codex", "local-codex"), "opencraft-server");
  assert.equal(selectEffectiveUsageHostId(machines, "remote-b", "local-codex"), "remote-b");
  assert.equal(resolveUsageHostId(machines, "ssh:unrelated"), null);
  assert.equal(selectEffectiveUsageHostId(machines, "ssh:unrelated", "ssh:unrelated"), "opencraft-server");
});

test("buildUsageMachineOptions keeps local-codex grouped with its builtin sibling before machineIdentity loads", () => {
  const machines = buildUsageMachineOptions({
    hosts: [
      { hostId: "opencraft-server", kind: "durable", label: "Server" },
      { hostId: "local-codex", kind: "durable", label: "Server" },
    ],
    profiles: [
      {
        hostId: "opencraft-server",
        enabled: true,
        displayName: "Server",
        transportEndpoint: "join.woa.com",
        executionLocation: "This server",
        agent: null,
        machineIdentity: null,
      },
      {
        hostId: "local-codex",
        enabled: true,
        displayName: "Server",
        transportEndpoint: "Server",
        executionLocation: "This server",
        agent: null,
        machineIdentity: null,
      },
    ],
    getPhase: () => "ready",
    localFallbackLabel: "Local",
  });

  assert.deepEqual(machines, [
    {
      hostId: "opencraft-server",
      memberHostIds: ["opencraft-server", "local-codex"],
      label: "Server",
      remote: true,
      connected: true,
      detail: "join.woa.com",
    },
  ]);
  assert.equal(resolveUsageHostId(machines, "local-codex"), "opencraft-server");
});

test("isQuotaRelevantThreadId and isUnsupportedAgentUsageError classify threads and RPC errors accurately", () => {
  assert.equal(isQuotaRelevantThreadId("codex_abc"), true);
  assert.equal(isQuotaRelevantThreadId("cursor_abc"), true);
  assert.equal(isQuotaRelevantThreadId("pi_abc"), false);
  assert.equal(isQuotaRelevantThreadId("01a1c8b0-25ff-7ac2-9934-d60750c0abe4"), false);
  assert.equal(isQuotaRelevantThreadId(null), false);

  assert.equal(isUnsupportedAgentUsageError({ code: -32601, message: "Method not found" }), true);
  assert.equal(
    isUnsupportedAgentUsageError({
      code: -32600,
      message: "Invalid request: unknown variant `opencraft/agents/usage`",
    }),
    true,
  );
  assert.equal(
    isUnsupportedAgentUsageError({
      code: -32603,
      message: "Method not supported by OpenCraft DSH host: opencraft/agents/usage",
    }),
    true,
  );
  assert.equal(isUnsupportedAgentUsageError({ code: -32000, message: "Connection closed" }), false);
  assert.equal(isUnsupportedAgentUsageError(new Error("offline")), false);
});
