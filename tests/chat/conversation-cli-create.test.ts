import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, symlink, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { AppHostServer } from "@opencraft/app-host-server";
import { callConversationHost, createRoutedConversationExecution } from "@opencraft/access-control/conversation-execution";
import { ActorStore } from "../../packages/access-control/src/actors";
import { openServerCoreOwner } from "@opencraft/storage-node/server-owner";
import { Collaboration, type ConversationExecutionPort } from "../../packages/access-control/src/collaboration";
import { CollaborationClient } from "../../packages/appserver-client/src/collaboration";
import { COLLABORATION_CAPABILITIES } from "@opencraft/appserver-protocol/collaboration";
import { permissionModeProfileId } from "@opencraft/appserver-protocol";
import { MemoryTransport } from "@opencraft/appserver-transport-memory";
import { run, classify } from "../../apps/opencraft-cli/src/main";
import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { PiEngine } from "../../plugins/pi-engine/src/index";
import { startEngineHost } from "../../apps/local-agent-host/src/engine-host";
import { AgentDriverTransport } from "../../apps/opencraft-daemon/src/agent-driver-transport";
import { WebSocketTransport, type AppServerWebSocket } from "@opencraft/appserver-transport-websocket";
import WebSocket from "ws";
import { ServerSpacesRuntime, type ServerSpacesOwner } from "../../packages/access-control/src/server-spaces-runtime";
import { ServerSpacesSession } from "../../packages/access-control/src/server-spaces-session";
import { ThreadAccessSession, ThreadAccessStore } from "../../packages/access-control/src/thread-access";
import { projectedItemsPage, projectedTurnsPage } from "@opencraft/appserver-client";

test("DSH creation accepts the native DSH default and refuses an older mixed Host with a different default", async t => {
  let defaultEngine = "dsh";
  let scopedCatalog = true;
  let lostFirstResponse = false;
  const model = "dsh-model:fixture:enabled";
  const nativeMethods: string[] = [];
  const host = new AppHostServer({ logicalClientRouting: true, physicalHostLifetime: "server",
    createTransport: () => new MemoryTransport({ server: { receive(raw, peer) {
      const { id, method, params, __opencraftClient } = JSON.parse(raw);
      if (id === undefined) return;
      if (method !== "initialize") nativeMethods.push(method);
      assert.equal(params?.opencraftExecutionEngine, undefined);
      if (method === "thread/start" && params.model !== undefined) assert.equal(params.model, model);
      const result = method === "initialize" ? { capabilities: { extensions: {
        "opencraft/dsh-thread-start": { version: 1 },
        "opencraft/execution-engines": { version: 1, defaultEngine, providers: [{ id: "pi" }] },
        ...(scopedCatalog ? { "opencraft/scoped-model-catalog": { version: 1 } } : {}),
      } } } : method === "model/list" ? { data: [{ model, agentId: "dsh" }], nextCursor: null }
        : method === "thread/start" ? { thread: { id: "native-dsh", ephemeral: false } } : { turn: { id: "first" } };
      const outcome = method === "turn/start" && lostFirstResponse
        ? { error: { code: -32000, data: { resultUnknown: true } } } : { result };
      peer.send(JSON.stringify({ id, __opencraftClient, ...outcome }));
    } } }),
  });
  t.after(() => host.close());
  const execution = createRoutedConversationExecution(() => host, { machineId: "fixture", engines: ["dsh", "pi"] });
  const target = { serverId: "server:fixture:dsh", cwd: tmpdir() };
  const context = { sender: null, resourceOwner: { id: "fixture", assertCurrent() {} } };
  assert.deepEqual(await execution.selectableManagedModels!(context), new Set([target.serverId]));
  scopedCatalog = false;
  assert.deepEqual(await execution.selectableManagedModels!(context), new Set());
  await assert.rejects(execution.create!({ ...target, model }, "hello", "missing-catalog", context), { code: "unsupported_capability" });
  assert.deepEqual(nativeMethods, ["model/list"]);
  nativeMethods.length = 0;
  scopedCatalog = true;
  assert.equal((await execution.create!({ ...target, model }, "hello", "native-explicit-model", context)).firstMessageState, "submitted");
  assert.deepEqual(nativeMethods, ["model/list", "thread/start", "turn/start"]);
  nativeMethods.length = 0;
  assert.equal((await execution.create!(target, "hello", "native-default", context)).firstMessageState, "submitted");
  assert.deepEqual(nativeMethods, ["thread/start", "turn/start"]);
  defaultEngine = "pi";
  await assert.rejects(execution.create!(target, "hello", "wrong-default", context), { code: "creation_rejected" });
  assert.deepEqual(nativeMethods, ["thread/start", "turn/start"]);
  defaultEngine = "dsh";
  lostFirstResponse = true;
  let committedRef;
  const uncertain = await execution.create!(target, "hello", "lost-first-response", context, async ref => { committedRef = ref; });
  assert.deepEqual(uncertain, {
    ref: committedRef, operationKey: "lost-first-response", creationState: "created", firstMessageState: "unknown",
  });
  assert.deepEqual(committedRef, { serverId: target.serverId, threadId: "native-dsh" });
  nativeMethods.length = 0;
  let current = true;
  await assert.rejects(execution.create!(target, "hello", "revoked", {
    ...context, resourceOwner: { id: "fixture", assertCurrent() { if (!current) throw Object.assign(Error("revoked"), { status: 403 }); } },
  }, async () => { current = false; }), { status: 403 });
  assert.deepEqual(nativeMethods, ["thread/start"]);
});

test("employee CLI creates, reads and continues DSH and Pi through the existing Space and thread policy", { timeout: 30_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "cli-managed-engine-"));
  const close: Array<() => void | Promise<void>> = [];
  t.after(async () => {
    for (const dispose of close.reverse()) await dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const owner = await openServerCoreOwner<ServerSpacesOwner["call"]>(dir, {
    entry: new URL("../../apps/headless-server/src/server-core-worker.mjs", import.meta.url),
  });
  close.push(() => owner.close());
  const actors = new ActorStore(owner, Date.now, {
    policy: ({ capability, actor }) => actor.displayName !== "Reader" || capability !== "conversation.create",
  });
  close.push(() => actors.close());
  const human = (name: string) => actors.resolveHuman({ provider: "local", subject: name, displayName: name, expiresAt: Date.now() + 60_000 })!;
  const alice = human("Alice"), bob = human("Bob"), reader = human("Reader");
  const spaces = new ServerSpacesRuntime({ owner });
  close.push(() => spaces.close());
  await spaces.ready;
  await spaces.bootstrap(alice.actorId);
  const invitation = await spaces.command(alice, { action: "invite", spaceId: "myself" });
  await spaces.command(reader, { action: "join", code: invitation.code });
  const access = new ThreadAccessStore(owner, actors, { spaces });
  close.push(() => access.close());
  const faux = fauxProvider({ tokensPerSecond: 10000 });
  faux.setResponses([fauxAssistantMessage("Pi before upgrade"), fauxAssistantMessage("Pi new reply"), fauxAssistantMessage("Pi followup reply")]);
  const models = createModels();
  models.setProvider(faux.provider);
  let piModelAvailable = true;
  const pi = new PiEngine({ directory: join(dir, "pi"), cwd: dir,
    models: Object.assign(models, { getAvailableSnapshot: () => piModelAvailable ? faux.models : [] }) as unknown as ModelRuntime });

  const dshThreads = new Map<string, any>();
  let rejectFirst = false, fenceStarts = false;
  const replies = new Map<string, { state: "delivered"; turnId: string }>();
  const dshReply = (threadId: string, text: string, response: string) => {
    const thread = dshThreads.get(threadId);
    const id = "turn-" + (thread.turns.length + 1);
    thread.turns.push({ id, items: [
      { type: "userMessage", id: id + "-user", content: [{ type: "text", text }] },
      { type: "commandExecution", id: id + "-tool", aggregatedOutput: "private tool output" },
      { type: "agentMessage", id: id + "-assistant", text: response },
    ] });
    thread.updatedAt++;
    return { id, status: "completed" };
  };
  dshThreads.set("old-dsh", { id: "old-dsh", cwd: dir, turns: [], updatedAt: 1, status: { type: "idle" } });
  dshReply("old-dsh", "original DSH input", "DSH before upgrade");
  const legacy = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  close.push(async () => {
    for (const socket of legacy.clients) socket.terminate();
    await new Promise<void>(resolve => legacy.close(() => resolve()));
  });
  await once(legacy, "listening");
  const address = legacy.address();
  assert.ok(address && typeof address !== "string");
  legacy.on("connection", socket => {
    const clients = new Map<string, string>();
    socket.on("message", raw => {
      const { id, method, params, __opencraftClient: lane } = JSON.parse(String(raw));
      if (id === undefined) return;
      const respond = (result: unknown) => socket.send(JSON.stringify({ id, result }));
      if (method === "initialize") return respond({ capabilities: { extensions: { "opencraft/dsh-thread-start": { version: 1 } } } });
      if (method === "model/list") return respond({ data: [{ id: "dsh-model:fixture:enabled", model: "dsh-model:fixture:enabled" }], nextCursor: null });
      if (method === "thread/start") {
        if (params.model !== undefined) assert.equal(params.model, "dsh-model:fixture:enabled");
        assert.equal(params.permissions, permissionModeProfileId("read-only"));
        assert.equal(params.opencraftExecutionEngine, undefined);
        const thread = { id: "dsh-" + dshThreads.size, cwd: params.cwd, turns: [], updatedAt: 1, status: { type: "idle" } };
        clients.set(thread.id, lane);
        dshThreads.set(thread.id, thread);
        return respond({ thread });
      }
      if (method === "turn/start") {
        assert.equal(clients.get(params.threadId), lane);
        if (rejectFirst) {
          return socket.send(JSON.stringify({ id, error: { code: -32603, data: { submissionOutcome: "rejected" } } }));
        }
        return respond({ turn: dshReply(params.threadId, params.input[0].text, "DSH new reply") });
      }
      const thread = dshThreads.get(params.threadId);
      assert.ok(thread, method);
      if (method === "thread/read") {
        assert.equal(params.includeTurns, false);
        return respond({ thread: { ...thread, turns: [] } });
      }
      if (method === "thread/items/list") {
        assert.equal(params.itemsView, "text");
        return respond(projectedItemsPage(thread, params));
      }
      if (method === "thread/turns/list") return respond(projectedTurnsPage(thread, params));
      assert.fail("Unexpected DSH operation: " + method);
    });
  });
  const engineHost = await startEngineHost({ providers: [pi], defaultEngine: "pi",
    async admitRequest(method, dispatch) {
      if (fenceStarts && method === "thread/start") throw new Error("Host admission is fenced");
      return dispatch();
    },
    legacy: {
      id: "dsh", label: "DSH", async start() {
        return { websocketUrl: "ws://127.0.0.1:" + address.port, async close() {} };
      },
    },
  });
  close.push(() => engineHost.close());
  const piClient = { notify() {}, async request() { throw Error("Unexpected Pi tool"); } };
  const existing = (await pi.request("thread/start", { cwd: dir }, piClient)).thread.id;
  await pi.request("turn/start", { threadId: existing, input: [{ type: "text", text: "original Pi input" }] }, piClient);

  let service: Collaboration;
  const appHost = new AppHostServer({
    logicalClientRouting: true, physicalHostLifetime: "server",
    createRpcAccessSession: (_host, context, emit) => {
      const server = (threadId: string) => threadId.startsWith("pi_") ? "server:fixture:pi" : "server:fixture:dsh";
      return new ServerSpacesSession(spaces, context.actorContext, server, emit,
        new ThreadAccessSession(access, server, context.actorContext, emit),
        (serverId, threadId) => access.allows(serverId, threadId, context.actorContext),
        () => context.resourceOwner?.assertCurrent());
    },
    createTransport: () => new AgentDriverTransport(new WebSocketTransport({
      url: engineHost.websocketUrl, createSocket: url => new WebSocket(url) as unknown as AppServerWebSocket,
    }), service, threadId => threadId.startsWith("pi_") ? "server:fixture:pi" : "server:fixture:dsh"),
  });
  close.push(() => appHost.close());
  const execution = createRoutedConversationExecution(() => appHost, {
    machineId: "fixture", engines: ["dsh", "pi"],
    getInputs: async engine => engine === "pi" ? pi.inputs : {
      async receipt(_threadId: string, inputId: string) { return replies.get(inputId) ?? null; },
      async submit(threadId: string, inputId: string, content: string, canAdmit: () => boolean) {
        assert.equal(canAdmit(), true);
        const receipt = { state: "delivered" as const, turnId: dshReply(threadId, content, "DSH followup reply").id };
        replies.set(inputId, receipt);
        return receipt;
      },
    },
  });
  service = new Collaboration(owner, actors, execution, Date.now, () => true, undefined,
    (context, ref) => access.allows(ref.serverId, ref.threadId, context), owner.call);
  service.start();
  close.push(() => service.close());
  const engineBinding = { hostId: "opencraft-server", threadId: "" };
  for (const params of [
    { opencraftExecutionEngine: "missing" },
    { opencraftExecutionEngine: "pi", model: faux.models[0]?.id },
    { opencraftExecutionEngine: "dsh", threadId: "old-dsh" },
  ]) {
    await assert.rejects(callConversationHost(appHost, engineBinding, "bad-route", "thread/start", { cwd: dir, ...params }), { code: -32602 });
  }
  const createClient = async (actor: typeof alice) => {
    const client = new CollaborationClient(new MemoryTransport({ server: { async receive(raw, peer) {
      const { id, method, params } = JSON.parse(raw);
      if (id === undefined) return;
      try {
        const result = method === "initialize"
          ? { capabilities: { extensions: { "opencraft/collaboration": service.capabilities } } }
          : await service.command(actor, params);
        peer.send(JSON.stringify({ id, result }));
      } catch (cause) {
        const { code, status } = cause as { code?: string; status?: number };
        peer.send(JSON.stringify({ id, error: { code: -32070, message: "Conversation operation unavailable", data: { code, status } } }));
      }
    } } }));
    close.push(() => client.close());
    await client.connect();
    return client;
  };
  const cli = await createClient(alice), nonMember = await createClient(bob), member = await createClient(reader);
  type Ref = { serverId: string; threadId: string };
  const readUntil = async (ref: Ref, expected: string) => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const { history } = await cli.tail(ref, 2);
      if (history.entries.some(entry => entry.text === expected)) return history.entries.map(entry => entry.text);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail("Missing reply: " + expected);
  };
  for (const [engine, label, oldId] of [["dsh", "DSH", "old-dsh"], ["pi", "Pi", existing]]) {
    const serverId = "server:fixture:" + engine;
    const old = { serverId, threadId: oldId };
    await spaces.assign(alice, serverId, oldId, "myself");
    access.created(serverId, oldId, alice);
    const advertised = (await cli.servers()).servers.find(server => server.serverId === serverId)!.capabilities;
    assert.equal(advertised.create && advertised.boundedRead && advertised.tailRead && advertised.createLookup, true);
    assert.equal(advertised.createModel, true);
    const target = { serverId, cwd: dir, ...(engine === "pi" ? { initialPermissionMode: "full" as const } : {}) };
    const denied = (error: any) => error.data?.status === 403;
    await assert.rejects(nonMember.create(target, "outside space", engine + "-space-denied"), denied);
    await assert.rejects(member.create(target, "outside policy", engine + "-actor-denied"), denied);
    const piModel = `pi:${encodeURIComponent(faux.models[0]!.provider)}:${encodeURIComponent(faux.models[0]!.id)}`;
    const dshModel = "dsh-model:fixture:enabled";
    await assert.rejects(cli.create({ ...target, model: engine === "pi" ? dshModel : piModel }, "new input", engine + "-wrong-owner"),
      (error: any) => error.data?.status === 400 && error.data?.code === "creation_rejected");
    await assert.rejects(cli.create({ ...target, model: engine === "pi" ? "pi:fixture:missing" : "dsh-model:fixture:missing" }, "new input", engine + "-not-enabled"),
      (error: any) => error.data?.status === 400 && error.data?.code === "creation_rejected");
    const selected = { ...target, model: engine === "pi" ? piModel : dshModel };
    const created = await cli.create(selected, "new input", engine + "-create");
    assert.equal(created.firstMessageState, "submitted");
    assert.ok(created.ref);
    assert.equal(spaces.hasAssignment(serverId, created.ref.threadId), true);
    assert.equal(spaces.spaceFor(serverId, created.ref.threadId), "myself");
    assert.deepEqual(await cli.create(selected, "new input", engine + "-create"), created);
    assert.deepEqual(await readUntil(created.ref, label + " new reply"), ["new input", label + " new reply"]);
    let cursor: string | undefined;
    const entries: string[] = [];
    do {
      const { history } = await cli.read(created.ref, cursor);
      entries.push(...history.entries.map(entry => entry.text));
      cursor = history.nextCursor ?? undefined;
    } while (cursor);
    assert.deepEqual(entries, ["new input", label + " new reply"]);
    await assert.rejects(nonMember.read(created.ref), denied);
    assert.equal((await member.tail(created.ref, 1)).history.entries.at(-1)?.text, label + " new reply");
    access.set(serverId, created.ref.threadId, "private", 1, alice);
    await assert.rejects(member.tail(created.ref, 1), denied);
    await readUntil(old, label + " before upgrade");
    await cli.send(old, "followup input", engine + "-followup", { mode: "queue" });
    const continued = await readUntil(old, label + " followup reply");
    assert.deepEqual(continued.slice(0, 2), ["original " + label + " input", label + " before upgrade"]);
    assert.equal(continued.length, 4);
    assert.ok(continued[2]?.endsWith("followup input"));
    assert.equal(continued[3], label + " followup reply");
  }
  piModelAvailable = false;
  const piServer = "server:fixture:pi";
  await assert.rejects(cli.create({ serverId: piServer, cwd: dir, initialPermissionMode: "full" }, "no model", "pi-no-model"),
    (error: any) => error.data?.code === "creation_rejected");
  const rejected = await cli.lookupCreation(piServer, "pi-no-model");
  assert.equal(rejected.receipt?.creationState, "rejected");
  const dshTarget = { serverId: "server:fixture:dsh", cwd: dir };
  fenceStarts = true;
  const fenced = await cli.create(dshTarget, "temporarily fenced", "dsh-fenced");
  assert.equal(fenced.ref, null);
  assert.equal(fenced.creationState, "unknown");
  assert.equal((await cli.lookupCreation(dshTarget.serverId, "dsh-fenced")).receipt?.creationState, "unknown");
  fenceStarts = false;
  rejectFirst = true;
  const inputRejected = await cli.create(dshTarget, "rejected before prompting", "dsh-first-rejected");
  assert.ok(inputRejected.ref);
  assert.equal(inputRejected.firstMessageState, "rejected");
  assert.equal((await cli.lookupCreation(dshTarget.serverId, "dsh-first-rejected")).receipt?.firstMessageState, "rejected");
  assert.deepEqual((await cli.tail(inputRejected.ref, 1)).history.entries, []);
});

test("create resolves Server project roots, preserves the Actor lane and returns the known thread after uncertain first input", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cli-create-"));
  const root = join(dir, "repo"),
    outside = join(dir, "outside");
  await Promise.all([mkdir(root), mkdir(outside)]);
  await symlink(outside, join(root, "escape"));
  const owner = await openServerCoreOwner(dir);
  const actors = new ActorStore(owner, Date.now, {
    policy: ({ capability }) => capability !== "conversation.create" || allowed,
  });
  let allowed = true,
    loseFirst = false,
    startError: { code: number; data?: Record<string, unknown> } | undefined,
    admitted = true;
  const actor = actors.resolveHuman({
    provider: "local",
    subject: "fixture",
    displayName: "Fixture",
    expiresAt: Date.now() + 60_000,
  })!;
  const serverId = "server:fixture:codex";
  const operations: { hostId: string; method: string; params: Record<string, unknown>; actorId: string | undefined }[] =
    [];
  const host = new AppHostServer({
    logicalClientRouting: true,
    physicalHostLifetime: "server",
    createTransport(hostId) {
      const listeners = new Set<(raw: string) => void>();
      const emit = (message: unknown) => {
        for (const listener of listeners) listener(JSON.stringify(message));
      };
      const handle = (raw: string, actorId?: string) => {
        const packet = JSON.parse(raw),
          { id, method, params, __opencraftClient } = packet;
        if (id === undefined) return;
        if (method !== "initialize") operations.push({ hostId, method, params, actorId });
        const result =
          method === "project/list"
            ? { data: [{ id: "project", name: "Fixture project", roots: [{ path: root }] }], nextCursor: null }
            : method === "thread/start"
              ? { thread: { id: "created-thread", ephemeral: false } }
              : method === "turn/start"
                ? { turn: { id: "first-turn" } }
                : {};
        if (method === "thread/start" && startError)
          emit({ id, __opencraftClient, error: startError });
        else if (method === "turn/start" && loseFirst)
          emit({ id, __opencraftClient, error: { code: -32000, data: { resultUnknown: true } } });
        else emit({ id, __opencraftClient, result });
      };
      return {
        status: { state: "open" },
        async connect() {},
        async close() {},
        subscribeStatus() {
          return () => {};
        },
        subscribeMessage(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        async send(raw) {
          handle(raw);
        },
        async sendWithContext(raw, context) {
          handle(raw, context.actorContext?.actorId);
        },
      };
    },
  });
  const execution = createRoutedConversationExecution(() => host, { machineId: "fixture", engines: ["pi"] });
  const foreignServer = "server:foreign:codex";
  let foreignRequests = 0;
  const service = new Collaboration(owner, actors, {
    ...execution,
    directory() {
      const directory = execution.directory();
      const primary = directory.servers.find(server => server.serverId === serverId)!;
      return { ...directory, servers: [...directory.servers, { ...primary, serverId: foreignServer }] };
    },
    async projects(requestedServer, cursor, context) {
      if (requestedServer === foreignServer) {
        foreignRequests++;
        return { serverId: requestedServer, projects: [{ id: "foreign", name: "Foreign", roots: [{ path: root }] }], nextCursor: null };
      }
      return execution.projects!(requestedServer, cursor, context);
    },
  }, Date.now, () => admitted, undefined, undefined, owner.call);
  t.after(async () => {
    await service.close();
    await host.close();
    actors.close();
    await owner.close();
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(service.capabilities.projectDiscovery, true);
  const catalog = await service.command(actor, { action: "projects", serverId });
  assert.deepEqual(catalog.projects, [{ id: "project", name: "Fixture project", roots: [{ path: root }] }]);
  assert.deepEqual(operations.map(row => [row.hostId, row.method, row.actorId]), [["opencraft-server", "project/list", actor.actorId]]);
  operations.length = 0;
  await assert.rejects(service.command(actor, { action: "projects", serverId: "server:fixture:pi" }), { code: "unsupported_capability" });
  assert.equal(service.servers(actor).servers.some(server => server.serverId === foreignServer), true);
  await assert.rejects(service.command(actor, { action: "projects", serverId: foreignServer }), { status: 404, code: "conversation_unavailable" });
  assert.equal(foreignRequests, 0);
  const body = {
    action: "create",
    serverId,
    projectId: "project",
    content: "first message",
    operationKey: "correlation",
    initialPermissionMode: "accept-edits",
  };
  allowed = false;
  await assert.rejects(service.command(actor, body), { status: 403 });
  allowed = true;
  admitted = false;
  await assert.rejects(service.command(actor, body), { status: 401 });
  admitted = true;
  await assert.rejects(service.command(actor, { ...body, initialPermissionMode: "never" }), { status: 400 });
  await assert.rejects(service.command(actor, { ...body, serverId: "server:fixture:pi", operationKey: "invalid-pi-mode" }), { code: "creation_rejected" });
  assert.deepEqual(operations, []);
  await assert.rejects(service.command(actor, { ...body, cwd: join(root, "escape") }), { code: "invalid_cwd" });
  assert.deepEqual(
    operations.map((row) => row.method),
    ["project/list"],
  );
  operations.length = 0;

  const capabilities = { ...COLLABORATION_CAPABILITIES, createModel: service.capabilities.createModel };
  assert.equal(Object.hasOwn(capabilities, "createLookup"), false);
  let disconnect = false,
    creates = 0;
  const client = new CollaborationClient(
    new MemoryTransport({
      server: {
        async receive(frame, peer) {
          const packet = JSON.parse(frame);
          if (packet.id === undefined) return;
          if (packet.method === "initialize") {
            peer.send(
              JSON.stringify({
                id: packet.id,
                result: { capabilities: { extensions: { "opencraft/collaboration": capabilities } } },
              }),
            );
            return;
          }
          if (packet.params.action === "create") creates++;
          const result = await service.command(actor, packet.params);
          if (disconnect) peer.close("dropped creation response");
          else peer.send(JSON.stringify({ id: packet.id, result }));
        },
      },
    }),
  );
  await client.connect();
  t.after(() => client.close());
  const target = { serverId, projectId: "project", model: "configured/fixture/private", initialPermissionMode: "accept-edits" } as const;
  const ref = { serverId, threadId: "created-thread" };
  assert.deepEqual(await client.create(target, "first message", "one"), {
    operationKey: "one",
    ref,
    creationState: "created",
    firstMessageState: "submitted",
  });
  assert.deepEqual(
    operations.map((row) => [row.hostId, row.method, row.actorId]),
    [
      ["opencraft-server", "project/list", actor.actorId],
      ["local-codex", "thread/start", actor.actorId],
      ["local-codex", "turn/start", actor.actorId],
    ],
  );
  assert.deepEqual(operations[1]!.params, {
    cwd: root,
    runtimeWorkspaceRoots: [root],
    projectId: "project",
    model: target.model,
    permissions: "opencraft:permission-mode:accept-edits",
  });
  assert.equal(operations[2]!.params.threadId, ref.threadId);

  loseFirst = true;
  assert.deepEqual(await client.create({ serverId, cwd: root }, "first message", "two"), {
    operationKey: "two",
    ref,
    creationState: "created",
    firstMessageState: "unknown",
  });
  disconnect = true;
  await assert.rejects(client.create(target, "first message", "three"));
  assert.equal(creates, 3, "a transport loss does not trigger a lookup or mutation retry");
  assert.equal(operations.filter((row) => row.method === "thread/start").length, 3);
  let revoked = false;
  await assert.rejects(execution.create!({ serverId, cwd: root }, "revoked", "fenced", {
    sender: null, actorContext: actor,
    resourceOwner: { id: "fixture", assertCurrent() {
      if (revoked) throw Object.assign(Error("expired"), { status: 403 });
    } },
  }, async () => { revoked = true; }), { status: 403 });
  assert.equal(operations.filter((row) => row.method === "thread/start").length, 4);
  assert.equal(operations.filter((row) => row.method === "turn/start").length, 3, "local revocation never dispatches or fakes a native reply");

  const startCount = operations.filter(row => row.method === "thread/start").length;
  startError = { code: -32006, data: { submissionOutcome: "rejected", bridgeErrorKind: "explicit-reject", creationOutcome: "not-allocated" } };
  const definitive = { action: "create", serverId, cwd: root, operationKey: "definitive", content: "first" };
  await assert.rejects(service.command(actor, definitive), { code: "creation_rejected", status: 400 });
  assert.deepEqual(await service.command(actor, { action: "createLookup", serverId, operationKey: "definitive" }), {
    found: true, receipt: { operationKey: "definitive", ref: null, creationState: "rejected", firstMessageState: "unknown", rejectionCode: "creation_rejected" },
  });
  await assert.rejects(service.command(actor, definitive), { code: "creation_rejected", status: 400 });
  startError = { code: -32006, data: { submissionOutcome: "rejected", bridgeErrorKind: "explicit-reject" } };
  assert.deepEqual(await execution.create!({ serverId, cwd: root }, "first", "unconfirmed", {
    sender: null, actorContext: actor, resourceOwner: { id: "fixture", assertCurrent() {} },
  }), { operationKey: "unconfirmed", ref: null, creationState: "unknown", firstMessageState: "unknown" });
  assert.equal(operations.filter(row => row.method === "thread/start").length, startCount + 2);
  assert.equal(operations.filter(row => row.method === "turn/start").length, 3);

  startError = { code: -32006, data: { submissionOutcome: "rejected", bridgeErrorKind: "explicit-reject",
    creationOutcome: "not-allocated", creationRejectionCode: "model_catalog_unavailable" } };
  const unavailable = { action: "create", serverId, cwd: root, operationKey: "no-models", content: "first" };
  await assert.rejects(service.command(actor, unavailable), { code: "model_catalog_unavailable", status: 400,
    message: "Models are temporarily unavailable. Try again later." });
  assert.deepEqual(await service.command(actor, { action: "createLookup", serverId, operationKey: "no-models" }), {
    found: true, receipt: { operationKey: "no-models", ref: null, creationState: "rejected", firstMessageState: "unknown", rejectionCode: "model_catalog_unavailable" },
  });
  await assert.rejects(service.command(actor, unavailable), { code: "model_catalog_unavailable", status: 400,
    message: "Models are temporarily unavailable. Try again later." });
  // A category without the non-allocation proof is never terminal.
  startError = { code: -32006, data: { submissionOutcome: "rejected", bridgeErrorKind: "explicit-reject",
    creationRejectionCode: "model_catalog_unavailable" } };
  assert.deepEqual(await service.command(actor, { ...unavailable, operationKey: "no-proof" }), {
    operationKey: "no-proof", ref: null, creationState: "unknown", firstMessageState: "unknown",
  });
  assert.equal(operations.filter(row => row.method === "thread/start").length, startCount + 4);
  assert.equal(operations.filter(row => row.method === "turn/start").length, 3);
  const cliError = classify({ data: { code: "model_catalog_unavailable", status: 400 } });
  assert.equal(cliError.code, "MODEL_CATALOG_UNAVAILABLE");
  assert.equal(cliError.exitCode, 8);
  assert.equal(cliError.retryable, true);
  assert.match(cliError.message, /temporarily unavailable.*Try again later.*new operation key/);
});

test("create and tail reject invalid arguments before opening an SSH profile", async () => {
  for (const args of [
    ["thread", "create", "hello"],
    ["thread", "create", "", "--cwd", "/tmp"],
    ["thread", "create", "hello", "--cwd", "/tmp", "--permission-mode", "never"],
    ["thread", "log", "ref", "--tail", "1", "--cursor", "cursor"],
    ["thread", "log", "ref", "--tail", "6"],
    ["thread", "log", "ref", "--tail", "1e0"],
  ])
    await assert.rejects(run(args), { code: "INVALID_ARGUMENTS" });
});

test("creation lookup records Actor-scoped custody before first input and never replays an unknown or settled operation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cli-create-receipts-"));
  const serverId = "server:fixture:codex";
  const otherServer = "server:fixture:alternate";
  const principal = (subject: string) => ({
    provider: "local", subject, displayName: subject, expiresAt: Date.now() + 60_000,
  });
  const allocationPending = Promise.withResolvers<void>();
  const releaseAllocation = Promise.withResolvers<void>();
  const firstPending = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  let createCount = 0, inputCount = 0, readable = true, admitted = true;
  let mode: "held" | "normal" | "unknown" | "lost-first" | "local-fence" | "allocation-rejected" | "first-rejected" = "held";
  const capabilities = { metadata: true, read: true, boundedRead: true, create: true, queue: true, steer: true };
  const execution: ConversationExecutionPort = {
    hostId: "fixture",
    serverId,
    owns: (id) => id === serverId || id === otherServer,
    directory: () => ({ instanceId: "fixture", servers: [serverId, otherServer].map(id => ({
      serverId: id, label: "Fixture", engine: "codex", connectionState: "ready", capabilities,
    })) }),
    async create(target, content, operationKey, context, rememberThread) {
      createCount++;
      if (mode === "held") {
        allocationPending.resolve();
        await releaseAllocation.promise;
      }
      if (mode === "local-fence") {
        admitted = false;
        context.resourceOwner!.assertCurrent();
      }
      if (mode === "allocation-rejected") throw Object.assign(Error("conversation_unavailable"), { status: 404, code: "conversation_unavailable" });
      if (mode === "unknown") return { operationKey, ref: null, creationState: "unknown", firstMessageState: "unknown" };
      const ref = { serverId: target.serverId, threadId: "thread-" + createCount };
      assert.equal(content, "synthetic input");
      await rememberThread!(ref);
      inputCount++;
      if (mode === "held") {
        firstPending.resolve();
        await releaseFirst.promise;
      }
      return { operationKey, ref, creationState: "created", firstMessageState: mode === "lost-first" ? "unknown" : mode === "first-rejected" ? "rejected" : "submitted" };
    },
    async validate() {},
    async receipt() { return null; },
    async add() { return null; },
    async steer() {},
    async cancel() { return false; },
  };
  const open = async () => {
    const owner = await openServerCoreOwner(root);
    const actors = new ActorStore(owner);
    const actor = actors.resolveHuman(principal("first"))!;
    const other = actors.resolveHuman(principal("second"))!;
    const service = new Collaboration(owner, actors, execution, Date.now, () => admitted, undefined, () => readable, owner.call);
    return { actor, other, service, async close() { await service.close(); actors.close(); await owner.close(); } };
  };
  let deployment = await open();
  t.after(async () => {
    releaseAllocation.resolve();
    releaseFirst.resolve();
    await deployment.close();
    await rm(root, { recursive: true, force: true });
  });
  const create = (operationKey: string) => ({ action: "create", serverId, operationKey, cwd: root, content: "synthetic input" });
  const lookup = (operationKey: string) => ({ action: "createLookup", serverId, operationKey });
  const { service, actor, other } = deployment;
  assert.equal(service.capabilities.createLookup, true);
  assert.equal(service.servers(actor).servers[0]!.capabilities.createLookup, true);
  const started = service.command(actor, create("same"));
  await allocationPending.promise;
  const claimed = await service.command(actor, lookup("same"));
  assert.deepEqual(claimed.receipt, { operationKey: "same", ref: null, creationState: "unknown", firstMessageState: "unknown" });
  assert.deepEqual(await service.command(actor, create("same")), claimed.receipt);
  await assert.rejects(service.command(actor, { ...create("same"), content: "different" }), { code: "idempotency_key_reused" });
  await assert.rejects(service.command(actor, { ...create("same"), serverId: otherServer }), { code: "idempotency_key_reused" });
  assert.equal(createCount, 1);
  assert.equal(inputCount, 0);
  releaseAllocation.resolve();
  await firstPending.promise;
  const checkpoint = await service.command(actor, lookup("same"));
  assert.equal(checkpoint.receipt.creationState, "created");
  assert.equal(checkpoint.receipt.firstMessageState, "unknown");
  const replays = await Promise.all(Array.from({ length: 4 }, () => service.command(actor, create("same"))));
  assert.deepEqual(replays, Array(4).fill(checkpoint.receipt));
  await assert.rejects(service.command(actor, { ...create("same"), content: "different" }), { code: "idempotency_key_reused" });
  await assert.rejects(service.command(actor, { ...create("same"), serverId: otherServer }), { code: "idempotency_key_reused" });
  assert.equal((await service.command(actor, { ...lookup("same"), serverId: otherServer })).found, false);
  assert.equal((await service.command(other, lookup("same"))).found, false);
  assert.equal(createCount, 1);
  releaseFirst.resolve();
  const settled = await started;
  assert.equal(settled.firstMessageState, "submitted");
  mode = "normal";
  assert.notDeepEqual((await service.command(other, create("same"))).ref, settled.ref);

  mode = "unknown";
  const unknown = await service.command(actor, create("allocate-lost"));
  assert.equal(unknown.creationState, "unknown");
  mode = "lost-first";
  const firstLost = await service.command(actor, create("first-lost"));
  assert.equal(firstLost.creationState, "created");
  assert.equal(firstLost.firstMessageState, "unknown");
  mode = "local-fence";
  await assert.rejects(service.command(actor, create("local-fence")), { status: 401 });
  admitted = true;
  const localFence = (await service.command(actor, lookup("local-fence"))).receipt;
  assert.equal(localFence.creationState, "unknown");
  mode = "allocation-rejected";
  await assert.rejects(service.command(actor, create("allocation-rejected")), { status: 404, code: "conversation_unavailable" });
  mode = "first-rejected";
  const firstRejected = await service.command(actor, create("first-rejected"));
  assert.equal(firstRejected.firstMessageState, "rejected");
  assert.deepEqual([createCount, inputCount], [7, 4]);
  await deployment.close();
  deployment = await open();

  const restarted = deployment.service, restored = deployment.actor;
  for (const [key, result] of [["same", settled], ["allocate-lost", unknown], ["first-lost", firstLost], ["local-fence", localFence], ["first-rejected", firstRejected]]) {
    assert.deepEqual(await restarted.command(restored, lookup(key)), { found: true, receipt: result });
    assert.deepEqual(await restarted.command(restored, create(key)), result);
  }
  assert.deepEqual(await restarted.command(restored, lookup("allocation-rejected")), { found: true, receipt: {
    operationKey: "allocation-rejected", ref: null, creationState: "rejected", firstMessageState: "unknown", rejectionCode: "conversation_unavailable",
  } });
  await assert.rejects(restarted.command(restored, create("allocation-rejected")), { status: 404, code: "conversation_unavailable" });
  assert.deepEqual([createCount, inputCount], [7, 4], "restart or lookup never resumes a mutation");
  readable = false;
  await assert.rejects(restarted.command(restored, lookup("same")), { status: 403 });
  admitted = false;
  await assert.rejects(restarted.command(restored, lookup("first-lost")), { status: 401 });
});

async function openCliHarness(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "conversation-cli-wire-"));
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  t.after(async () => {
    for (const socket of server.clients) socket.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await writeFile(join(root, "ssh"), `#!/usr/bin/env node
const socket = require("node:net").connect(${address.port}, "127.0.0.1");
process.stdin.pipe(socket).pipe(process.stdout);
socket.on("error", () => process.exit(1));
`, { mode: 0o700 });
  const configPath = join(root, "connections.json");
  await writeFile(configPath, JSON.stringify({ schemaVersion: 1, defaultConnection: "fixture", connections: {
    fixture: { sshAlias: "cli-fixture", instanceId: "fixture", defaultServer: "codex" },
  } }));
  const env = { ...process.env, PATH: [root, process.env.PATH].join(delimiter), OPENCRAFT_CONFIG: configPath };
  delete env.OPENCRAFT_THREAD_CLI;
  delete env.OPENCRAFT_THREAD_CLI_CONNECTION;
  const invoke = promisify(execFile);
  const cli = async (args: string[], expected = 0) => {
    const processArgs = ["--import", "tsx", fileURLToPath(new URL("../../apps/opencraft-cli/src/main.ts", import.meta.url)), ...args, "--json"];
    try {
      const { stdout } = await invoke(process.execPath, processArgs, { env, timeout: 10_000 });
      assert.equal(expected, 0);
      const output = JSON.parse(stdout);
      assert.equal(output.schemaVersion, 1);
      assert.equal(output.ok, true);
      return output.data;
    } catch (cause) {
      const error = cause as { code: number; stdout: string; stderr: string };
      assert.equal(error.code, expected, error.stderr);
      const output = JSON.parse(error.stdout);
      assert.equal(output.schemaVersion, 1);
      assert.equal(output.ok, false);
      return output.error;
    }
  };
  return { cli, root, server };
}

test("project list requests continuation pages and rejects Servers without discovery", { skip: process.platform === "win32" }, async (t) => {
  const { cli, root, server } = await openCliHarness(t);
  const requests: unknown[] = [];
  const first = { serverId: "codex", projects: [{ id: "p1", name: "One", roots: [{ path: root }] }], nextCursor: "continuation" };
  const last = { serverId: "codex", projects: [{ id: "p2", name: "Two", roots: [{ path: root }] }], nextCursor: null };
  let legacy = false;
  server.on("connection", socket => socket.on("message", raw => {
    const { id, method, params } = JSON.parse(raw.toString());
    if (id === undefined) return;
    const respond = (result: unknown) => socket.send(JSON.stringify({ id, result }));
    if (method === "initialize") {
      respond({ capabilities: { extensions: { "opencraft/collaboration": { ...COLLABORATION_CAPABILITIES, ...(!legacy ? { projectDiscovery: true } : {}) } } } });
    } else if (params.action === "servers") {
      respond({ instanceId: "fixture", servers: [
        { serverId: "codex", capabilities: { projectDiscovery: true } },
        { serverId: "pi", capabilities: { projectDiscovery: false } },
      ] });
    } else {
      requests.push({ method, params });
      respond(params.cursor === "continuation" ? last : first);
    }
  }));
  assert.deepEqual(await cli(["project", "list", "--server", "codex"]), first);
  assert.deepEqual(await cli(["project", "list", "--server", "codex", "--cursor", first.nextCursor]), last);
  assert.equal((await cli(["project", "list", "--server", "pi"], 6)).code, "UNSUPPORTED_CAPABILITY");
  legacy = true;
  assert.equal((await cli(["project", "list", "--server", "codex"], 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.deepEqual(requests, [
    { method: "opencraft/collaboration", params: { action: "projects", serverId: "codex" } },
    { method: "opencraft/collaboration", params: { action: "projects", serverId: "codex", cursor: "continuation" } },
  ]);
});

test("server models and thread options send read-only requests to the selected Server", { skip: process.platform === "win32" }, async (t) => {
  const { cli, server } = await openCliHarness(t);
  const requests: unknown[] = [];
  const ref = { serverId: "codex", threadId: "t" };
  const first = { serverId: ref.serverId, models: [], nextCursor: "next-models", observedAt: 1 };
  const last = { serverId: ref.serverId, models: [{ id: "m", model: "selected", reasoningEfforts: ["medium"], serviceTiers: null }], nextCursor: null, observedAt: 2 };
  const options = { ref, observedAt: 3, nativeConfirmedConfiguration: { model: "selected", reasoningEffort: "medium" },
    modelCatalog: first, optionCatalog: { cwd: null, requirementsConfigured: null, permissionModes: null, collaborationModes: null } };
  let legacy = false;
  server.on("connection", socket => socket.on("message", raw => {
    const { id, method, params } = JSON.parse(raw.toString());
    if (id === undefined) return;
    const respond = (result: unknown) => socket.send(JSON.stringify({ id, result }));
    if (method === "initialize") {
      respond({ capabilities: { extensions: { "opencraft/collaboration": {
        ...COLLABORATION_CAPABILITIES, ...(!legacy ? { modelDiscovery: true, executionOptions: true } : {}),
      } } } });
    } else if (params.action === "servers") {
      respond({ instanceId: "fixture", servers: [
        { serverId: "codex", capabilities: { modelDiscovery: true, executionOptions: true } },
        { serverId: "pi", capabilities: { modelDiscovery: false, executionOptions: false } },
      ] });
    } else {
      requests.push({ method, params });
      respond(params.action === "options" ? options : params.cursor === first.nextCursor ? last : first);
    }
  }));
  assert.deepEqual(await cli(["server", "models", "--server", "codex"]), first);
  assert.deepEqual(await cli(["server", "models", "--server", "codex", "--cursor", first.nextCursor]), last);
  assert.deepEqual(await cli(["thread", "options", "opencraft://conversation/v1/codex/t"]), options);
  assert.equal((await cli(["server", "models", "--server", "pi"], 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.equal((await cli(["thread", "options", "opencraft://conversation/v1/pi/t"], 6)).code, "UNSUPPORTED_CAPABILITY");
  legacy = true;
  assert.equal((await cli(["server", "models", "--server", "codex"], 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.equal((await cli(["thread", "options", "opencraft://conversation/v1/codex/t"], 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.deepEqual(requests, [
    { method: "opencraft/collaboration", params: { action: "models", serverId: "codex" } },
    { method: "opencraft/collaboration", params: { action: "models", serverId: "codex", cursor: "next-models" } },
    { method: "opencraft/collaboration", params: { action: "options", reference: ref } },
  ]);
});

test("the CLI saves generated creation keys and reads a disconnected operation without a reference", { skip: process.platform === "win32" }, async (t) => {
  const { cli, root, server } = await openCliHarness(t);
  let drop = true, legacy = false, actor = "first", createCalls = 0, allocations = 0;
  const ref = { serverId: "codex", threadId: "known-thread" };
  const receipts = new Map<string, object>();
  const seenRecords: string[] = [];
  const selectedModels: (string | undefined)[] = [];
  server.on("connection", socket => {
    socket.on("message", async raw => {
      const request = JSON.parse(raw.toString());
      if (request.id === undefined) return;
      const result = (value: unknown) => socket.send(JSON.stringify({ id: request.id, result: value }));
      if (request.method === "initialize") {
        result({ capabilities: { extensions: { "opencraft/collaboration": { ...COLLABORATION_CAPABILITIES, ...(!legacy ? { createLookup: true, createModel: true } : {}) } } } });
        return;
      }
      const params = request.params;
      if (params.action === "servers") {
        result({ instanceId: "fixture", actor: { id: actor }, servers: [{ serverId: "codex", capabilities: { create: true, createLookup: !legacy, createModel: !legacy } }] });
        return;
      }
      const key = actor + ":" + params.operationKey;
      if (params.action === "createLookup") {
        result(receipts.has(key) ? { found: true, receipt: receipts.get(key) } : { found: false });
        return;
      }
      createCalls++;
      selectedModels.push(params.model);
      const stored = receipts.get(key);
      if (stored) { result(stored); return; }
      allocations++;
      const receipt = { operationKey: params.operationKey, ref, creationState: "created", firstMessageState: params.operationKey === "reject-first" ? "rejected" : "submitted" };
      receipts.set(key, receipt);
      if (drop) {
        const path = join(root, "operations", "create-" + params.operationKey + ".json");
        seenRecords.push(await readFile(path, "utf8").catch(() => ""));
        socket.terminate();
      } else result(receipt);
    });
  });

  const create = ["thread", "create", "synthetic first input", "--cwd", root];
  const selected = [...create, "--model", "configured/private/fixture"];
  const lost = await cli(selected, 7);
  assert.equal(lost.code, "CREATE_OUTCOME_UNKNOWN");
  const key = lost.details.operationKey;
  assert.deepEqual(await readdir(join(root, "operations")), ["create-" + key + ".json"]);
  assert.equal(seenRecords.length, 1);
  assert.equal(JSON.parse(seenRecords[0]!).operationKey, key);
  assert.equal(seenRecords[0]!.includes("synthetic first input"), false);
  const lookup = ["thread", "lookup", "--key", key];
  assert.equal((await cli(lookup)).receipt.reference, "opencraft://conversation/v1/codex/known-thread");
  actor = "other";
  assert.equal((await cli(lookup)).found, false);
  actor = "first";
  drop = false;
  assert.deepEqual((await cli([...selected, "--key", key])).ref, ref);
  assert.deepEqual(selectedModels, ["configured/private/fixture", "configured/private/fixture"]);
  assert.deepEqual([createCalls, allocations], [2, 1]);
  const rejected = await cli([...create, "--key", "reject-first"], 8);
  assert.equal(rejected.code, "FIRST_MESSAGE_REJECTED");
  assert.deepEqual(rejected.details.ref, ref);

  legacy = true;
  assert.equal((await cli(selected, 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.equal((await cli(create)).firstMessageState, "submitted");
  assert.equal(selectedModels.at(-1), undefined);
  assert.equal((await cli(lookup, 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.deepEqual(await readdir(join(root, "operations")), ["create-" + key + ".json"]);
});

test("CLI model catalog rejection is actionable and never becomes CREATE_OUTCOME_UNKNOWN", { skip: process.platform === "win32" }, async (t) => {
  const { cli, root, server } = await openCliHarness(t);
  let creates = 0;
  let engine = "codex";
  server.on("connection", socket => socket.on("message", raw => {
    const { id, method, params } = JSON.parse(raw.toString());
    if (id === undefined) return;
    if (method === "initialize") {
      socket.send(JSON.stringify({ id, result: { capabilities: { extensions: {
        "opencraft/collaboration": { ...COLLABORATION_CAPABILITIES, createLookup: true },
      } } } }));
    } else if (params.action === "servers") {
      socket.send(JSON.stringify({ id, result: { instanceId: "fixture", actor: { id: "human" },
        servers: [{ serverId: engine, engine, capabilities: { create: true, createLookup: true, initialPermissionMode: true } }] } }));
    } else {
      assert.equal(params.action, "create");
      creates++;
      socket.send(JSON.stringify({ id, error: { code: -32000, message: "Models are temporarily unavailable. Try again later.",
        data: { code: "model_catalog_unavailable", status: 400 } } }));
    }
  }));
  const result = await cli(["thread", "create", "fixture", "--cwd", root, "--key", "no-models"], 8);
  assert.equal(result.code, "MODEL_CATALOG_UNAVAILABLE");
  assert.equal(result.retryable, true);
  assert.match(result.message, /temporarily unavailable.*Try again later.*new operation key/);
  assert.doesNotMatch(JSON.stringify(result), /quota|429|credential|token/i);
  assert.equal(creates, 1);
  engine = "pi";
  const args = ["thread", "create", "fixture", "--cwd", root, "--key", "pi-mode"];
  for (const permission of [[], ["--permission-mode", "read-only"]]) {
    const denied = await cli([...args, "--server", "pi", ...permission], 2);
    assert.equal(denied.code, "INVALID_ARGUMENTS");
    assert.match(denied.message, /--permission-mode full/);
  }
  assert.equal(creates, 1);
});

test("archive CLI accepts a ref or link and preserves versioned JSON outcomes", { skip: process.platform === "win32" }, async (t) => {
  const { cli, server } = await openCliHarness(t);
  const ref = { serverId: "codex", threadId: "fixture-thread" };
  const reference = "opencraft://conversation/v1/codex/fixture-thread";
  const link = "https://fixture.invalid/?conversation=" + encodeURIComponent(reference);
  const actions: string[] = [];
  let legacy = false;
  let outcome: "success" | "forbidden" | "conflict" | "unsupported" | "drop" = "success";
  server.on("connection", socket => socket.on("message", raw => {
    const { id, method, params } = JSON.parse(raw.toString());
    if (id === undefined) return;
    const reply = (result: unknown) => socket.send(JSON.stringify({ id, result }));
    if (method === "initialize") {
      reply({ capabilities: { extensions: { "opencraft/collaboration": {
        ...COLLABORATION_CAPABILITIES, ...(!legacy ? { archive: true, unarchive: true } : {}),
      } } } });
    } else if (params.action === "servers") {
      reply({ instanceId: "fixture", servers: [
        { serverId: "codex", capabilities: { archive: true, unarchive: true } },
        { serverId: "pi", capabilities: { archive: false, unarchive: false } },
      ] });
    } else {
      assert.equal(method, "opencraft/collaboration");
      assert.deepEqual(params.reference, ref);
      actions.push(params.action);
      if (outcome === "success") reply({ ref, archived: params.action === "archive" });
      else if (outcome === "drop") socket.terminate();
      else {
        const data = outcome === "forbidden" ? { status: 403, code: "conversation_action_denied" }
          : { status: 409, code: outcome === "unsupported" ? "unsupported_capability" : "archive_state_conflict" };
        socket.send(JSON.stringify({ id, error: { code: -32070, message: "Operation refused", data } }));
      }
    }
  }));
  assert.deepEqual(await cli(["thread", "archive", reference, "--connection", "fixture"]), { ref, archived: true });
  assert.deepEqual(await cli(["thread", "unarchive", link]), { ref, archived: false });
  outcome = "conflict";
  assert.equal((await cli(["thread", "unarchive", reference], 5)).code, "ARCHIVE_STATE_CONFLICT");
  outcome = "forbidden";
  assert.equal((await cli(["thread", "archive", reference], 4)).code, "FORBIDDEN");
  outcome = "unsupported";
  assert.equal((await cli(["thread", "archive", reference], 6)).code, "UNSUPPORTED_CAPABILITY");
  assert.equal((await cli(["thread", "archive", "opencraft://conversation/v1/pi/pi_fixture"], 6)).code, "UNSUPPORTED_CAPABILITY");
  legacy = true;
  assert.equal((await cli(["thread", "archive", reference], 6)).code, "UNSUPPORTED_CAPABILITY");
  legacy = false;
  outcome = "drop";
  const lost = await cli(["thread", "unarchive", reference], 7);
  assert.equal(lost.code, "ARCHIVE_OUTCOME_UNKNOWN");
  assert.equal(lost.retryable, false);
  assert.deepEqual(actions, ["archive", "unarchive", "unarchive", "archive", "archive", "unarchive"]);
});
