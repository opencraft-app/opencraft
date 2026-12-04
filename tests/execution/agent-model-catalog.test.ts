import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { JsonRpcAppServerClient } from "@opencraft/appserver-client";
import { WebSocketTransport } from "@opencraft/appserver-transport-websocket";
import { startEngineHost } from "../../apps/local-agent-host/src/engine-host.js";
import { projectComposerModelChoices } from "../../packages/workbench-runtime/src/composer-model-catalog.js";

test("mixed Host thread pages follow each engine's cursor and carry incomplete coverage", async t => {
  const provider = (id: string, updated: number, incomplete = false) => ({
    id, label: id, threadPrefix: `${id}_`, modelPrefix: `${id}:`,
    ownsThread: () => false, ownsModel: () => false,
    subscribe: () => () => {}, disconnect() {}, async close() {},
    async request(method: string, params: { cursor?: string | null }) {
      if (method !== "thread/list") return {};
      if (params.cursor != null && params.cursor !== "native-next") throw new Error("Foreign cursor");
      const second = params.cursor === "native-next";
      return {
        data: [{ id: `${id}_${second ? 2 : 1}`, updatedAt: updated - (second ? 2 : 0) }],
        nextCursor: second ? null : "native-next",
        ...(second && incomplete ? { catalog: { coverage: "partial" } } : {}),
      };
    },
  });
  const host = await startEngineHost({
    defaultEngine: "pi",
    providers: [provider("pi", 4), provider("acp", 3, true)] as never,
  });
  const client = new JsonRpcAppServerClient({ hostId: "fixture", transport: new WebSocketTransport({ url: host.websocketUrl, createSocket: url => new WebSocket(url) as never }) });
  t.after(async () => { await client.close(); await host.close(); });
  await client.connect({ clientInfo: { name: "test", version: "1" } });
  const list = (cursor: string | null) => client.requestRaw<{
    data: { id: string }[]; nextCursor: string | null; catalog: { coverage: string };
  }>("thread/list", { archived: false, sortKey: "updated_at", limit: 2, cursor });
  const first = await list(null);
  assert.deepEqual(first.data.map(row => row.id), ["pi_1", "acp_1"]);
  assert.equal(first.catalog.coverage, "partial");
  assert.ok(first.nextCursor);
  const second = await list(first.nextCursor);
  assert.deepEqual(second.data.map(row => row.id), ["pi_2", "acp_2"]);
  assert.equal(second.catalog.coverage, "partial");
  assert.equal(second.nextCursor, null);
});

test("server assigns Agent identity independently of provider grouping and preserves connected identity", async t => {
  const raw = { id: "same", model: "same", displayName: "Same model", description: "", hidden: false,
    supportedReasoningEfforts: [], defaultReasoningEffort: null, inputModalities: ["text"],
    supportsPersonality: false, additionalSpeedTiers: [], isDefault: true, groupKey: "vendor", groupLabel: "Vendor" };
  const provider = (id: string, label: string, models: unknown[]) => ({
    id, label, threadPrefix: `${id}_`, modelPrefix: `${id}:`, ownsThread: () => false, ownsModel: () => false,
    subscribe: () => () => {}, disconnect() {}, async close() {},
    async request(method: string) {
      if (method === "model/list") return { data: models, nextCursor: null };
      return {};
    },
  });
  const host = await startEngineHost({ defaultEngine: "pi", providers: [
    provider("pi", "Pi", [raw]),
    provider("acp", "ACP", [{ ...raw, id: "acp:same", model: "acp:same" }, { ...raw, id: "claude-code:same", model: "claude-code:same", agentId: "claude-code", agentLabel: "Claude" }]),
  ] as never });
  const client = new JsonRpcAppServerClient({ hostId: "fixture", transport: new WebSocketTransport({ url: host.websocketUrl, createSocket: url => new WebSocket(url) as never }) });
  t.after(async () => { await client.close(); await host.close(); });
  await client.connect({ clientInfo: { name: "test", version: "1" } });
  const page = await client.request("model/list", {});
  const choices = projectComposerModelChoices(page.data);
  assert.deepEqual(choices.map(model => [model.value, model.agentId, model.agentLabel]), [
    ["same", "pi", "Pi"], ["acp:same", "acp", "ACP"], ["claude-code:same", "claude-code", "Claude"],
  ]);
  assert.equal(choices[0]?.groupLabel, "Vendor", "model vendor grouping cannot replace execution Agent identity");
});

test("permission options follow the selected model's engine instead of another host catalog", async t => {
  const provider = (id: string, profiles: unknown[]) => ({
    id, label: id, threadPrefix: `${id}_`, modelPrefix: `${id}:`,
    ownsThread: () => false, ownsModel: (model: string) => model.startsWith(`${id}:`),
    subscribe: () => () => {}, disconnect() {}, async close() {},
    async request(method: string) {
      if (method === "permissionProfile/list") return { data: profiles, nextCursor: null };
      if (method === "model/list") return { data: [], nextCursor: null };
      return {};
    },
  });
  const host = await startEngineHost({ defaultEngine: "pi", providers: [
    provider("pi", [{ id: "opencraft:permission-mode:read-only", allowed: true }, { id: "opencraft:permission-mode:full", allowed: true }]),
    provider("codex", [{ id: "opencraft:permission-mode:full", allowed: true, openCraftMode: "full" }]),
  ] as never });
  const client = new JsonRpcAppServerClient({ hostId: "fixture", transport: new WebSocketTransport({ url: host.websocketUrl, createSocket: url => new WebSocket(url) as never }) });
  t.after(async () => { await client.close(); await host.close(); });
  await client.connect({ clientInfo: { name: "test", version: "1" } });
  const scoped = await client.request("permissionProfile/list", { model: "codex:luna" } as never);
  assert.deepEqual(scoped.data.map((profile: { id: string }) => profile.id), ["opencraft:permission-mode:full"]);
  const hostDefault = await client.request("permissionProfile/list", {});
  assert.deepEqual(hostDefault.data.map((profile: { id: string }) => profile.id), ["opencraft:permission-mode:read-only", "opencraft:permission-mode:full"]);
});
