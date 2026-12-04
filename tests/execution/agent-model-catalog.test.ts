import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { JsonRpcAppServerClient } from "@opencraft/appserver-client";
import { WebSocketTransport } from "@opencraft/appserver-transport-websocket";
import { AppHostServer } from "@opencraft/app-host-server";
import { createRoutedConversationExecution } from "@opencraft/access-control/conversation-execution";
import { startEngineHost } from "../../apps/local-agent-host/src/engine-host.js";
import { projectComposerModelChoices } from "../../packages/workbench-runtime/src/composer-model-catalog.js";

test("mixed Host thread pages follow each engine's cursor and carry incomplete coverage", async t => {
  let failure: "partial" | "nested" | "rejected" = "partial";
  const provider = (id: string, updated: number, incomplete = false) => ({
    id, label: id, threadPrefix: `${id}_`, modelPrefix: `${id}:`,
    ownsThread: () => false, ownsModel: () => false,
    subscribe: () => () => {}, disconnect() {}, async close() {},
    async request(method: string, params: { cursor?: string | null }) {
      if (method !== "thread/list") return {};
      if (id === "acp" && failure === "rejected") throw new Error("Engine unavailable");
      if (params.cursor != null && params.cursor !== "native-next") throw new Error("Foreign cursor");
      const second = params.cursor === "native-next";
      return {
        data: [{ id: `${id}_${second ? 2 : 1}`, updatedAt: updated - (second ? 2 : 0) }],
        nextCursor: second ? null : "native-next",
        ...(second && incomplete && failure === "partial" ? { catalog: { coverage: "partial" } } : {}),
        ...(second && incomplete && failure === "nested" ? { unavailableEngines: ["nested-engine"] } : {}),
      };
    },
  });
  const host = await startEngineHost({
    defaultEngine: "pi",
    providers: [provider("pi", 4), provider("acp", 3, true)] as never,
  });
  const connect = () => new WebSocketTransport({ url: host.websocketUrl, createSocket: url => new WebSocket(url) as never });
  const client = new JsonRpcAppServerClient({ hostId: "fixture", transport: connect() });
  const appHost = new AppHostServer({ physicalHostLifetime: "server", logicalClientRouting: true, createTransport: connect });
  t.after(async () => { await client.close(); await appHost.close(); await host.close(); });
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
  failure = "nested";
  assert.equal((await list(null)).catalog.coverage, "partial");
  const execution = createRoutedConversationExecution(() => appHost, { machineId: "fixture", engines: ["pi", "acp"] });
  await assert.rejects(execution.activeThreadPage!("server:fixture:pi", null, 2, false), { status: 503 });
  failure = "rejected";
  const partial = await list(null);
  assert.deepEqual(partial.data.map(row => row.id), ["pi_1", "pi_2"]);
  assert.equal(partial.catalog.coverage, "partial");
});

test("active catalog pages include unindexed creations and list a later indexed creation only once", async t => {
  const thread = (id: string, updatedAt: number) => ({ id, updatedAt, createdAt: updatedAt, cwd: "/work" });
  const provider = {
    id: "pi", label: "Pi", threadPrefix: "pi_", modelPrefix: "pi:",
    ownsThread: () => false, ownsModel: (model: string) => model.startsWith("pi:"),
    subscribe: () => () => {}, disconnect() {}, async close() {},
    async request(method: string, params: { model?: string }) {
      if (method === "thread/start") return { thread: params.model === "pi:old" ? thread("pi_last", 1) : thread("pi_new", 3) };
      if (method === "thread/list") return { data: [thread("pi_first", 2), thread("pi_last", 1)], nextCursor: null };
      return {};
    },
  };
  const host = await startEngineHost({ defaultEngine: "pi", providers: [provider] as never });
  const transport = () => new WebSocketTransport({ url: host.websocketUrl, createSocket: url => new WebSocket(url) as never });
  const client = new JsonRpcAppServerClient({ hostId: "fixture", transport: transport() });
  const appHost = new AppHostServer({ physicalHostLifetime: "server", logicalClientRouting: true, createTransport: transport });
  t.after(async () => { await client.close(); await appHost.close(); await host.close(); });
  await client.connect({ clientInfo: { name: "test", version: "1" } });
  await client.requestRaw("thread/start", {});
  await client.requestRaw("thread/start", { model: "pi:old" });

  const execution = createRoutedConversationExecution(() => appHost, { machineId: "fixture", engines: ["pi"] });
  const listed = [];
  let cursor: string | null = null;
  for (let page = 0; page < 3; page++) {
    const result = await execution.activeThreadPage!("server:fixture:pi", cursor, 1, false);
    assert.equal(result.conversations.length, 1);
    listed.push(result.conversations[0]!.ref.threadId);
    cursor = result.nextCursor;
  }
  assert.equal(cursor, null);
  assert.deepEqual(listed, ["pi_new", "pi_first", "pi_last"]);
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
