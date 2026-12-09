import { on, once } from "node:events";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { access, chmod, lstat, mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { request, createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import WebSocket, { WebSocketServer } from "ws";

import { AppHostServer } from "../../packages/app-host-server/src/index.ts";
import { parseHeadlessArguments, startHeadlessServer } from "../../apps/headless-server/src/headless-server.mjs";
import { applyExecutionProfile } from "../../scripts/server-deployment/headless-gateway-application.mjs";
import { assertHeadlessBuildHost, buildHeadlessBundle, buildHumanAccountBundle, headlessWebHostDefinitions } from "../../scripts/packaging/package-headless-linux.mjs";
import { createWorkbenchWebServer } from "../../apps/headless-server/src/serve-workbench-web.mjs";
import { ThreadIdentityDatabase } from '@opencraft/opencraft-daemon/thread-identity-database';
import { ExecutionLeaseStore } from '@opencraft/opencraft-daemon/execution-lease-store';
import { TasksService } from '@opencraft/plugin-tasks/server';
import { ownedCleanup } from '../support/owned-cleanup.mjs';

async function writeHeadlessVersion(webRoot) {
  await writeFile(join(webRoot, "version.json"), JSON.stringify({
    schemaVersion: 1,
    buildId: "headless-test",
    headlessServer: true,
    headlessHostId: "opencraft-server",
  }));
}

test('headless rejects relative or root execution CLI paths before opening storage', async () => {
  await assert.rejects(startHeadlessServer({ threadCliDirectory: 'cli' }), /absolute non-root execution path/);
  await assert.rejects(startHeadlessServer({ threadCliDirectory: '/' }), /absolute non-root execution path/);
});

test('running headless gateway resolves a new Host address on reconnect and rejects unavailable attachments', { timeout: 10_000 }, async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'opencraft-host-reconnect-'));
  const webRoot = join(root, 'web'); await mkdir(webRoot);
  await writeFile(join(webRoot, 'index.html'), '<html><head></head><body>fixture</body></html>');
  await writeHeadlessVersion(webRoot);
  const backends = [];
  let server;
  try {
    for (const identity of ['first', 'recovered']) {
      const backend = new WebSocketServer({ port: 0, host: '127.0.0.1' }); backends.push(backend);
      await new Promise(done => backend.once('listening', done));
      backend.on('connection', socket => socket.send(JSON.stringify({ method: 'fixture/ready', params: { identity } })));
    }
    let selected = 0;
    let unavailable = false;
    const target = () => `ws://127.0.0.1:${backends[selected].address().port}/rpc`;
    server = await startHeadlessServer({ root, webRoot, dataDirectory: join(root, 'data'), threadCliDirectory: join(root, 'execution', 'cli'), port: 0, machineName: 'join服务器', isolateBrowserStorage: true,
      startAgentHost: async options => { assert.equal(options.machineIdentity.name, 'join服务器'); return { websocketUrl: target(),
        resolveWebsocketUrl: async () => { if (unavailable) throw new Error('private attachment failure'); return target(); },
        async close() {} }; } });
    const html = await fetch(server.url).then(response => response.text());
    assert.match(html, /id="opencraft-instance-id"/);
    const reconnect = () => new Promise((accept, reject) => {
      const socket = new WebSocket(`${server.url.replace('http:', 'ws:')}/appserver`, { origin: server.url });
      socket.once('message', value => { socket.terminate(); accept(JSON.parse(value.toString()).params.identity); });
      socket.once('error', reject);
    });
    assert.equal(await reconnect(), 'first');
    selected = 1;
    assert.equal(await reconnect(), 'recovered', 'same gateway must discover a restarted Host');
    unavailable = true;
    await assert.rejects(reconnect(), /503/);
    unavailable = false;
    assert.equal(await reconnect(), 'recovered');
  } finally {
    await server?.close();
    await Promise.all(backends.map(backend => { for (const socket of backend.clients) socket.terminate(); return new Promise(done => backend.close(done)); }));
    await rm(root, { recursive: true, force: true });
  }
});

test("Codex-only headless Gateway keeps platform services without opening a legacy AppServer", async t => {
  const root = await mkdtemp(join(tmpdir(), 'opencraft-codex-only-'));
  const webRoot = join(root, 'web');
  await mkdir(webRoot);
  await writeFile(join(webRoot, 'index.html'), '<html><head></head><body>fixture</body></html>');
  await writeHeadlessVersion(webRoot);
  const fetchOriginal = globalThis.fetch;
  let catalogRequests = 0;
  let savedModelRequests = 0;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (url === 'https://example.com/v1/responses') {
      savedModelRequests++;
      assert.equal(options.method, 'POST');
      assert.equal(JSON.parse(options.body).model, 'configured-model');
      return Promise.resolve(Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }] }));
    }
    if (url !== 'https://models.dev/api.json') return fetchOriginal(url, options);
    catalogRequests++;
    return Promise.resolve(Response.json({ openai: { models: { 'catalog-model': { name: 'Catalog model' } } } }));
  });
  let server;
  try {
    const legacy = new ThreadIdentityDatabase(join(root, 'data', 'thread-identities', 'opencraft-server'));
    const lease = new ExecutionLeaseStore(legacy.database);
    lease.capture('legacy-thread', 'input', { ownership: 'unowned' });
    lease.begin('legacy-thread', 'input', 'legacy-owner');
    lease.started('legacy-thread', 'turn', 'input', 'legacy-owner');
    const state = () => legacy.database.prepare('SELECT state FROM execution_leases WHERE thread_id=?').get('legacy-thread').state;
    assert.equal(state(), 'active');
    const legacyTasks = new TasksService(join(root, 'data', 'agent', 'tasks.sqlite'), () => {});
    try {
      legacyTasks.handle('opencraft/tasks/create', { id: 'existing', title: 'Existing task', description: '', status: 'todo', projectId: null, projectServerId: null });
    } finally { legacyTasks.close(); }
    const modelsDirectory = join(root, 'data', 'models');
    await mkdir(modelsDirectory, { recursive: true });
    await writeFile(join(modelsDirectory, 'models.json'), JSON.stringify({
      schemaVersion: 1, revision: 1, defaultModel: null,
      providers: [{
        id: 'existing-provider', catalogId: 'openai', name: 'Existing provider',
        protocol: 'openai-responses', baseUrl: 'https://example.com/v1', credentialRef: null,
        authentication: 'none', enabled: true, models: [{ id: 'configured-model', enabled: true }],
      }],
    }), { mode: 0o600 });
    try {
      server = await startHeadlessServer({
        root, webRoot, dataDirectory: join(root, 'data'), port: 0, engines: [], defaultEngine: 'codex',
        startAgentHost: async () => assert.fail('the disabled DSH owner must not start'),
      });
      assert.equal(state(), 'active', 'running without legacy engines may not suspend their existing execution leases');
    } finally { legacy.close(); }
    const health = await fetch(`${server.url}/__opencraft_health`);
    assert.equal((await health.json()).appServerConfigured, false);
    const page = await fetch(server.url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<meta name="opencraft-platform-only-host" content="opencraft-server">/u);
    const socket = new WebSocket(server.url.replace(/^http/u, 'ws') + '/apphost', { origin: server.url });
    try {
      await once(socket, 'open');
      const received = [];
      socket.on('message', frame => received.push(JSON.parse(frame)));
      const waitFor = async match => {
        for (let attempt = 0; attempt < 200; attempt++) {
          const message = received.find(match);
          if (message) return message;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail(`Expected platform reply, got ${JSON.stringify(received)}`);
      };
      const send = message => socket.send(JSON.stringify(message));
      send({ type: 'hello', protocolVersion: 2, rendererId: 'platform-smoke' });
      await waitFor(row => row.type === 'ready');
      const hostId = 'opencraft-server', leaseId = 'platform';
      send({ type: 'host/connect', requestId: 'connect', hostId, leaseId });
      const connected = await waitFor(row => row.type === 'response' && row.requestId === 'connect');
      assert.equal(connected.ok, true);
      let sequence = 0;
      const rpc = async (method, params = {}) => {
        const id = `platform-${++sequence}`;
        send({ type: 'host/send', requestId: id, hostId, leaseId, generation: connected.result.generation,
          frame: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
        return JSON.parse((await waitFor(row => row.type === 'host/frame' && JSON.parse(row.frame).id === id)).frame);
      };
      const initialized = (await rpc('initialize')).result;
      assert.equal(initialized.capabilities.extensions['opencraft/token-usage'].query, true);
      assert.equal(initialized.capabilities.extensions['opencraft/execution-engines'], undefined);
      assert.deepEqual((await rpc('opencraft/tasks/list')).result.tasks.map(task => task.id), ['existing']);
      const title = 'Retain platform tasks';
      assert.ok((await rpc('opencraft/tasks/create', { id: 'task-1', title, description: '', status: 'todo', projectId: null, projectServerId: null })).result);
      assert.deepEqual(new Set((await rpc('opencraft/tasks/list')).result.tasks.map(task => task.title)), new Set(['Existing task', title]));
      assert.equal((await rpc('runtime/status/read')).result.engineId, 'codex');
      assert.ok((await rpc('runtime/settings/describe')).result.namespaces.length);
      const directory = (await rpc('runtime/providers/list')).result.providers;
      assert.equal(directory.find(provider => provider.provider === 'existing-provider').configuration.canCheckSaved, true);
      const models = await rpc('runtime/models/list');
      assert.equal(models.error, undefined);
      assert.deepEqual(models.result.groups.find(group => group.id === 'existing-provider').models.map(model => model.id), ['configured-model']);
      assert.equal(catalogRequests, 0, 'saved model reads do not depend on the public catalog');
      assert.deepEqual((await rpc('runtime/models/discover', {
        source: 'catalog', settingsNs: 'llm-pi-ai', provider: 'existing-provider',
      })).result, { models: [{ id: 'catalog-model', name: 'Catalog model' }] });
      assert.equal(catalogRequests, 1);
      const saved = { provider: 'existing-provider', model: 'configured-model', expectedRevision: 1 };
      assert.match((await rpc('runtime/models/check', { ...saved, expectedRevision: 0 })).error.message, /配置已更新/u);
      assert.equal(savedModelRequests, 0, 'stale revisions never reach the saved endpoint');
      assert.equal((await rpc('runtime/models/check', saved)).result.ok, true);
      assert.equal(savedModelRequests, 1);
      assert.equal((await rpc('opencraft/token-usage/query')).error.code, 401, 'usage still checks the signed-in Actor');
      assert.equal((await rpc('thread/start')).error.code, -32601);
    } finally { socket.terminate(); }
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("Codex-only App Host lists tasks for a member even when a stored link belongs to DSH", { timeout: 15_000 }, async t => {
  const cleanup = ownedCleanup(t);
  const root = await mkdtemp(join(tmpdir(), "oc-tasks-disabled-engine-"));
  cleanup.last(() => rm(root, { recursive: true, force: true }));
  const dataDirectory = join(root, "data"), webRoot = join(root, "web");
  await mkdir(webRoot);
  await writeFile(join(webRoot, "index.html"), "<html><body>Workbench</body></html>");
  await writeHeadlessVersion(webRoot);

  const { openServerDatabase } = await import("@opencraft/storage-node/server");
  const { ActorStore } = await import("@opencraft/access-control/actors");
  const { MembershipStore } = await import("@opencraft/access-control");
  const { readDaemonMachineIdentity } = await import("@opencraft/opencraft-daemon/machine-identity");
  const { machineId } = await readDaemonMachineIdentity(dataDirectory);
  const codexServer = `server:${machineId}:codex`;
  const provider = "fixture";
  const identify = subject => ({ provider, subject, displayName: subject, expiresAt: Date.now() + 60_000 });
  const seed = await openServerDatabase(dataDirectory);
  try {
    const actors = new ActorStore(seed);
    const membership = new MembershipStore(seed);
    try {
      const owner = actors.resolveHuman(identify("owner")).actorId;
      const member = actors.resolveHuman(identify("member")).actorId;
      membership.setActor(owner, "admin", true, "fixture");
      membership.setActor(member, "member", true, "fixture");
      seed.database.prepare("INSERT INTO collaboration_spaces VALUES ('shared','Shared',?,1,0)").run(owner);
      seed.database.prepare("INSERT INTO collaboration_space_members VALUES ('shared',?,'owner',1),('shared',?,'member',1)").run(owner, member);
      seed.database.prepare("INSERT INTO collaboration_space_threads VALUES (?,'visible-codex','shared')").run(codexServer);
    } finally {
      membership.close();
      actors.close();
    }
  } finally { await seed.close(); }

  const tasks = new TasksService(join(dataDirectory, "agent", "tasks.sqlite"), () => {});
  try {
    const id = "existing-task";
    tasks.handle("opencraft/tasks/create", { id, title: "Existing task", description: "", status: "todo", projectId: null, projectServerId: null });
    for (const [index, [serverId, threadId]] of [
      ["opencraft-server", "5f701b13-d510-4df2-a878-16f6c8c405cd"],
      [codexServer, "visible-codex"],
      [codexServer, "inaccessible-codex"],
    ].entries()) {
      tasks.handle("opencraft/tasks/conversations/attach", { id, expectedRevision: index + 1, serverId, threadId });
    }
  } finally { tasks.close(); }

  const headers = { "x-fixture-member": "1" };
  const server = await startHeadlessServer({
    root, webRoot, dataDirectory, port: 0, engines: [], defaultEngine: "codex", accessControl: true,
  }, {
    createIdentity: () => ({
      providers: [{ authenticate: req => req.headers["x-fixture-member"] === "1" ? identify("member") : null }],
      close() {},
    }),
  });
  cleanup.own(() => server.close());
  const access = await fetch(server.url + "/__opencraft_access/session", { headers });
  assert.equal((await access.json()).role, "member");
  const socket = new WebSocket(server.url.replace(/^http/u, "ws") + "/apphost", { headers, origin: server.url });
  cleanup.own(() => socket.terminate());
  const frames = on(socket, "message", { close: ["close"], signal: AbortSignal.timeout(5_000) });
  const send = message => socket.send(JSON.stringify(message));
  const waitFor = async (predicate, description) => {
    for (;;) {
      const { value, done } = await frames.next();
      if (done) assert.fail(`App Host closed before ${description}`);
      const packet = JSON.parse(String(value[0]));
      if (predicate(packet)) return packet;
    }
  };
  await once(socket, "open");
  send({ type: "hello", protocolVersion: 2, rendererId: "tasks-regression" });
  await waitFor(row => row.type === "ready", "ready");
  const hostId = "opencraft-server", leaseId = "tasks";
  send({ type: "host/connect", requestId: "connect", hostId, leaseId });
  const connected = await waitFor(row => row.type === "response" && row.requestId === "connect", "attachment");
  assert.equal(connected.ok, true);
  const rpc = async method => {
    send({ type: "host/send", requestId: method, hostId, leaseId, generation: connected.result.generation,
      frame: JSON.stringify({ jsonrpc: "2.0", id: method, method, params: {} }) });
    const reply = await waitFor(row => row.type === "host/frame" && JSON.parse(row.frame).id === method, method);
    const { result, error } = JSON.parse(reply.frame);
    assert.equal(error, undefined);
    return result;
  };
  assert.ok(await rpc("initialize"));
  const result = await rpc("opencraft/tasks/list");
  assert.deepEqual(result.members, []);
  assert.deepEqual(result.tasks.map(task => [task.id, task.conversations.map(link => link.threadId)]), [
    ["existing-task", ["visible-codex"]],
  ]);
  assert.equal((await rpc("runtime/status/read")).engineId, "codex");
});

test('an optional legacy Host can fail and recover without taking Gateway health down', { timeout: 15_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'oc-optional-engine-'));
  const webRoot = join(root, 'web');
  const dataDirectory = join(root, 'data');
  const { readDaemonMachineIdentity } = await import("@opencraft/opencraft-daemon/machine-identity");
  const { observeExecutionHealth } = await import('../../scripts/server-deployment/headless-gateway-application.mjs');
  let app, owner, rpc, available = false, coreReady = true, machineId;
  try {
    await mkdir(webRoot);
    await writeFile(join(webRoot, 'index.html'), '<!doctype html><html><head></head><body>gateway</body></html>');
    await writeHeadlessVersion(webRoot);
    const socketPath = join(root, 'pi.sock');
    const token = 'synthetic-engine-token';
    const pi = () => ({ pid: 123 });
    const dsh = () => ({ pid: 321, enginePid: 456 });
    const unavailable = async () => { throw new Error('synthetic unavailable owner'); };
    const expectedEngines = ['dsh', 'pi'];
    owner = createServer((request, response) => {
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      response.end(JSON.stringify({ ok: true, protocolVersion: 1, machineId,
        engines: expectedEngines, defaultEngine: 'pi', ...pi() }));
    });
    rpc = new WebSocketServer({ server: owner });
    rpc.on('connection', socket => socket.send(JSON.stringify({ method: 'fixture/ready', params: { marker: 'legacy recovered' } })));
    await new Promise(done => owner.listen(socketPath, done));

    const getExecutionHealth = () => observeExecutionHealth({
      core: coreReady ? async () => ({ pid: 1 }) : unavailable, dsh,
      engineHost: available ? pi : unavailable, legacyHostsOptional: true,
    });
    app = await startHeadlessServer({ root, webRoot, dataDirectory, port: 0,
      engines: expectedEngines, defaultEngine: 'pi', legacyHostsOptional: true, getExecutionHealth,
      engineHostDescriptor: async () => {
        if (!available) await unavailable();
        return { schemaVersion: 1, dataDirectory, machineId, engines: expectedEngines,
          defaultEngine: 'pi', websocketUrl: `ws+unix://${socketPath}:/rpc?token=${token}`, token, ...pi() };
      },
    });
    ({ machineId } = await readDaemonMachineIdentity(dataDirectory));
    const failed = await fetch(app.url + '/health');
    assert.equal(failed.status, 200);
    assert.deepEqual((await failed.json()).dependencies, { core: 'ready', dsh: 'ready', engineHost: 'unavailable' });
    const web = await fetch(app.url + '/__opencraft_health');
    assert.equal(web.status, 200);
    assert.equal((await web.json()).hosts['opencraft-server'].state, 'unavailable');
    const reconnect = () => new Promise((resolve, reject) => {
      const socket = new WebSocket(app.url.replace('http:', 'ws:') + '/appserver', { origin: app.url });
      socket.once('message', frame => { socket.terminate(); resolve(JSON.parse(String(frame)).params.marker); });
      socket.once('error', reject);
    });
    await assert.rejects(reconnect(), /503/);
    available = true;
    assert.equal(await reconnect(), 'legacy recovered');
    const recovered = await fetch(app.url + '/health');
    assert.equal(recovered.status, 200);
    assert.equal((await recovered.json()).dependencies.engineHost, 'ready');
    coreReady = false;
    assert.equal((await fetch(app.url + '/health')).status, 503, 'an unavailable required Core still fails health');
  } finally {
    for (const client of rpc?.clients ?? []) client.terminate();
    await app?.close();
    owner?.closeAllConnections();
    if (owner) await new Promise(done => owner.close(done));
    await rm(root, { recursive: true, force: true });
  }
});

test('an unreadable legacy execution does not block recovery of later leases', { timeout: 15_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'oc-legacy-reconcile-'));
  const webRoot = join(root, 'web'), dataDirectory = join(root, 'data');
  const legacyPath = join(dataDirectory, 'thread-identities', 'opencraft-server');
  const token = 'legacy-recovery-token', engines = ['dsh', 'pi'], incarnation = 'legacy-incarnation';
  const { readDaemonMachineIdentity } = await import("@opencraft/opencraft-daemon/machine-identity");
  let app, owner;
  try {
    await mkdir(webRoot);
    await writeFile(join(webRoot, 'index.html'), '<!doctype html><html><head></head><body>gateway</body></html>');
    await writeHeadlessVersion(webRoot);
    const { machineId } = await readDaemonMachineIdentity(dataDirectory);
    const legacy = new ThreadIdentityDatabase(legacyPath);
    try {
      const leases = new ExecutionLeaseStore(legacy.database);
      for (const threadId of ['pi_a_missing', 'pi_z_running']) {
        leases.capture(threadId, 'input', { ownership: 'unowned' });
        leases.begin(threadId, 'input', incarnation);
        leases.started(threadId, 'turn', 'input', incarnation);
      }
    } finally { legacy.close(); }

    const socketPath = join(root, 'pi.sock');
    const descriptor = { schemaVersion: 1, dataDirectory, machineId, engines, defaultEngine: 'pi',
      websocketUrl: `ws+unix://${socketPath}:/rpc?token=${token}`, token, pid: 123 };
    const observed = [];
    owner = createServer((request, response) => {
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      const url = new URL(request.url, 'http://localhost');
      const threadId = url.searchParams.get('threadId');
      response.setHeader('content-type', 'application/json');
      if (url.pathname === '/health') response.end(JSON.stringify({ ok: true, protocolVersion: 1, ...descriptor }));
      else if (url.pathname === '/execution-origin') {
        observed.push(threadId);
        if (threadId !== 'pi_z_running') response.writeHead(404).end();
        else response.end(JSON.stringify({ threadId: 'pi_z_running', pid: 123, incarnation,
          turn: { id: 'turn', status: 'inProgress', inputId: 'input' } }));
      } else assert.fail('the reconciliation must not send execution requests');
    });
    await new Promise(done => owner.listen(socketPath, done));
    app = await startHeadlessServer({ root, webRoot, dataDirectory, port: 0,
      engines, defaultEngine: 'pi', legacyHostsOptional: true, engineHostDescriptor: async () => descriptor });
    assert.deepEqual(observed, ['pi_a_missing', 'pi_z_running']);
    const recovered = new ThreadIdentityDatabase(legacyPath);
    try {
      const state = threadId => recovered.database.prepare('SELECT state FROM execution_leases WHERE thread_id=?').get(threadId).state;
      assert.equal(state('pi_a_missing'), 'unknown');
      assert.equal(state('pi_z_running'), 'active');
    } finally { recovered.close(); }
  } finally {
    await app?.close();
    owner?.closeAllConnections();
    if (owner) await new Promise(done => owner.close(done));
    await rm(root, { recursive: true, force: true });
  }
});

test("headless machine name supports operator configuration and CLI override", () => {
  assert.equal(parseHeadlessArguments([], { OPENCRAFT_MACHINE_NAME: "join服务器" }).machineName, "join服务器");
  assert.equal(parseHeadlessArguments(["--machine-name", "other"], { OPENCRAFT_MACHINE_NAME: "join服务器" }).machineName, "other");
  assert.throws(() => parseHeadlessArguments(["--machine-name"]), /requires a name/);
});

test("headless release profiles select Pi by default and reject undeclared engines", () => {
  const manifest = { opencraftExecution: { engines: ["pi"], defaultEngine: "pi" } };
  assert.deepEqual(applyExecutionProfile(["--data-dir", "/tmp/pi"], manifest), ["--data-dir", "/tmp/pi", "--engines", "pi", "--default-engine", "pi"]);
  assert.deepEqual(applyExecutionProfile(["--engines", "pi", "--data-dir", "/tmp/pi"], manifest), ["--engines", "pi", "--data-dir", "/tmp/pi"]);
  assert.throws(() => applyExecutionProfile(["--engines", "dsh", "--data-dir", "/tmp/pi"], manifest), /outside the release profile/);
  assert.throws(() => applyExecutionProfile(["--engines", "pi", "--engines", "dsh"], manifest), /Duplicate/);
  assert.throws(() => applyExecutionProfile([], { opencraftExecution: { engines: [] } }), /Invalid release execution profile/);
  const options = parseHeadlessArguments(applyExecutionProfile(["--data-dir", "/tmp/pi"], manifest), {});
  assert.deepEqual(options.engines, ["pi"]);
  assert.equal(options.defaultEngine, "pi");
  assert.deepEqual(applyExecutionProfile(["--data-dir", "/tmp/both"], { opencraftExecution: { engines: ["pi", "dsh"], defaultEngine: "dsh" } }), ["--data-dir", "/tmp/both", "--engines", "pi,dsh", "--default-engine", "dsh"]);
  assert.deepEqual(applyExecutionProfile(["--data-dir", "/tmp/default"], {}), ["--data-dir", "/tmp/default"]);
});

test("headless command accepts a private data root and rejects unsupported flags", () => {
  assert.throws(() => parseHeadlessArguments(["--enterprise-identity-token-file", "/private/token"]), /Unknown option/);
  assert.throws(() => parseHeadlessArguments(["--enterprise-identity-token-file", "relative"]));
  assert.deepEqual(parseHeadlessArguments(["--port", "10001", "--data-dir", "/tmp/opencraft-test"], {}), {
    help: false,
    host: "127.0.0.1",
    port: 10001,
    dataDirectory: "/tmp/opencraft-test",
    allowUnauthenticatedPublic: false,
  });
  assert.deepEqual(parseHeadlessArguments(["--help"]), { help: true });
  assert.throws(() => parseHeadlessArguments(["--listen", "0.0.0.0"]), /Unknown option/u);
  assert.throws(() => parseHeadlessArguments(["--host", "0.0.0.0", "--data-dir", "/tmp/opencraft-test"]), /requires --allow-unauthenticated-public/u);
  assert.throws(() => parseHeadlessArguments(["--allow-unauthenticated-public", "--data-dir", "/tmp/opencraft-test"]), /requires --host 0.0.0.0/u);
  assert.throws(() => parseHeadlessArguments(["--host", "192.0.2.1"]), /--host must be/u);
  assert.equal(parseHeadlessArguments(["--host", "0.0.0.0", "--allow-unauthenticated-public", "--port", "8089", "--data-dir", "/tmp/opencraft-test"]).host, "0.0.0.0");
  assert.throws(() => parseHeadlessArguments(["--port", "-1"]), /--port/u);
  assert.throws(() => parseHeadlessArguments(["--data-dir"]), /requires a path/u);
  assert.equal(parseHeadlessArguments(["--data-dir", "/tmp/explicit"], {}, () => {
    throw new Error("No home directory");
  }).dataDirectory, "/tmp/explicit");
  assert.throws(() => parseHeadlessArguments([], {}, () => {
    throw new Error("No home directory");
  }), /--data-dir is required/u);
  assert.equal(parseHeadlessArguments(["--local-desktop", "--data-dir", "/tmp/local-desktop"]).localDesktop, true);
  assert.throws(() => parseHeadlessArguments(["--local-desktop", "--host", "0.0.0.0", "--allow-unauthenticated-public"]), /loopback-only/u);
  const internal = parseHeadlessArguments(["--trusted-internal-desktop", "--host", "0.0.0.0", "--allow-unauthenticated-public"]);
  assert.equal(internal.localDesktop, true);
  assert.equal(internal.desktopAccess, "trusted-internal");
  assert.throws(() => parseHeadlessArguments(["--local-desktop", "--trusted-internal-desktop"]), /Choose either/u);
  assert.throws(() => parseHeadlessArguments(["--desktop-control"]), /explicit desktop access policy/u);
  assert.equal(parseHeadlessArguments(["--desktop-control", "--trusted-internal-desktop"]).desktopControl, true);
  assert.equal(parseHeadlessArguments(["--local-desktop"]).desktopControl, undefined);
  assert.throws(() => parseHeadlessArguments(["--trusted-internal-desktop", "--host", "0.0.0.0"]), /allow-unauthenticated-public/u);
});

test("local desktop gateway requires loopback, exact Origin and credential-free URL", async context => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-desktop-gateway-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<!doctype html>");
  let accepted = 0;
  const desktopService = { accept(socket) { accepted++; socket.close(); } };
  await assert.rejects(createWorkbenchWebServer({ root, desktopService }), /loopback-only/u);
  await assert.rejects(startHeadlessServer({ root, host: "0.0.0.0", allowUnauthenticatedPublic: true, localDesktop: true }), /loopback-only/u);
  const web = await createWorkbenchWebServer({ root, appServerTarget: null, loopbackOnly: true, desktopService });
  cleanup.own(() => web.close());
  await assert.rejects(web.listen({ host: "0.0.0.0", port: 0 }), /loopback/u);
  const address = await web.listen({ host: "127.0.0.1", port: 0 });
  const origin = `http://127.0.0.1:${address.port}`;
  const endpoint = `${origin.replace("http", "ws")}/desktop/connect`;
  const connect = (url, options) => new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options);
    socket.once("error", reject); socket.once("open", () => resolve(socket));
  });
  await assert.rejects(connect(endpoint, { origin: "https://foreign.example" }), /403/u);
  await assert.rejects(connect(endpoint), /403/u);
  await assert.rejects(connect(`${endpoint}?ticket=must-not-be-in-url`, { origin }));
  assert.equal(accepted, 0);
  const socket = await connect(endpoint, { origin });
  await new Promise(resolve => socket.once("close", resolve));
  assert.equal(accepted, 1);
  assert.equal((await fetch(`${origin}/desktop/connect`)).status, 426);
});

test("trusted-internal desktop is explicit and still requires same-origin, credential-free viewing", async context => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-internal-desktop-gateway-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<!doctype html>");
  let accepted = 0;
  const desktopService = { accept(socket) { accepted++; setImmediate(() => socket.close()); } };
  await assert.rejects(createWorkbenchWebServer({ root, desktopService, desktopAccess: "public" }), /Invalid desktop access/u);
  await assert.rejects(startHeadlessServer({ desktopAccess: "trusted-internal" }), /requires local desktop/u);
  await assert.rejects(startHeadlessServer({ localDesktop: true, desktopAccess: "public" }), /Invalid desktop access/u);
  const web = await createWorkbenchWebServer({ root, appServerTarget: null, desktopService, desktopAccess: "trusted-internal" });
  cleanup.own(() => web.close());
  const address = await web.listen({ host: "0.0.0.0", port: 0 });
  const endpoint = `ws://127.0.0.1:${address.port}/desktop/connect`;
  const headers = { Host: "workspace.internal" };
  const connect = (url, options = {}) => new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { handshakeTimeout: 2000, ...options });
    socket.once("error", reject); socket.once("open", () => resolve(socket));
  });
  for (const origin of [undefined, "null", "https://foreign.internal", "https://workspace.internal/extra", "https://workspace.internal:444"]) {
    await assert.rejects(connect(endpoint, { headers, ...(origin ? { origin } : {}) }), /403/u);
  }
  await assert.rejects(connect(`${endpoint}?ticket=never-in-url`, { headers, origin: "https://workspace.internal" }));
  await assert.rejects(connect(endpoint, { headers: { ...headers, "x-forwarded-host": "foreign.internal" }, origin: "https://foreign.internal" }), /403/u);
  assert.equal(accepted, 0);
  for (const origin of ["http://workspace.internal", "https://workspace.internal"]) {
    const socket = await connect(endpoint, { headers, origin });
    await new Promise(resolve => socket.once("close", resolve));
  }
  assert.equal(accepted, 2, "HTTP and TLS-terminated same-origin pages can view, not cross-site pages");
});

test("SSH Servers are private backend bindings, never an anonymous public feature", async () => {
  assert.equal(parseHeadlessArguments(["--ssh-servers", "/private/ssh.json", "--data-dir", "/tmp/private"], {}).sshServersFile, "/private/ssh.json");
  assert.throws(() => parseHeadlessArguments(["--ssh-servers", "relative"], {}), /absolute/u);
  assert.throws(() => parseHeadlessArguments(["--ssh-servers", "/private/ssh.json", "--host", "0.0.0.0", "--allow-unauthenticated-public"], {}), /protected listener/u);
  await assert.rejects(startHeadlessServer({ host: "0.0.0.0", allowUnauthenticatedPublic: true, sshServers: [{ descriptor: { serverId: "ssh:fixture" } }] }), /cannot be exposed/u);
});

test("public SSH can explicitly allow changing addresses without removing authentication", () => {
  const argv = ["--host", "0.0.0.0", "--allow-unauthenticated-public", "--ssh-public-access", "--ssh-servers", "/private/ssh.json", "--data-dir", "/tmp/private"];
  assert.equal(parseHeadlessArguments(argv, {}).sshPublicAccess, true);
  assert.equal(parseHeadlessArguments([...argv, "--ssh-require-access-key"], {}).sshRequireAccessKey, true);
  assert.throws(() => parseHeadlessArguments([...argv, "--ssh-public-origin", "https://fixture.invalid"], {}), /Unknown option/u);
});

test("public headless mode requires explicit acknowledgement and keeps one HTTP and WebSocket server", async (context) => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-public-headless-test-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  const webRoot = join(root, "web");
  await mkdir(webRoot);
  await writeFile(join(webRoot, "index.html"), "<!doctype html><title>Public fixture</title>");
  await writeHeadlessVersion(webRoot);
  const dataDirectory = join(root, "data");
  const startAgentHost = async () => ({ websocketUrl: "ws://127.0.0.1:9988/rpc", close: async () => undefined });
  let webOptions;
  let listenOptions;
  const createWebServer = async (options) => {
    webOptions = options;
    return {
      async listen(options) { listenOptions = options; return { port: options.port }; },
      async close() {},
    };
  };
  await assert.rejects(startHeadlessServer({ root, webRoot, dataDirectory, host: "0.0.0.0", port: 8089, startAgentHost, createWebServer }), /acknowledgement/u);
  const server = await startHeadlessServer({ root, webRoot, dataDirectory, host: "0.0.0.0", port: 8089,
    allowUnauthenticatedPublic: true, startAgentHost, createWebServer });
  cleanup.own(() => server.close());
  assert.deepEqual(listenOptions, { host: "0.0.0.0", port: 8089 });
  assert.equal(webOptions.loopbackOnly, false);
  assert.equal(webOptions.sameOriginOnly, undefined);
  assert.equal(server.url, "http://127.0.0.1:8089");
  await server.close();
  const managed = await startHeadlessServer({ root, webRoot, dataDirectory, host: "0.0.0.0", port: 8089,
    allowUnauthenticatedPublic: true, sshPublicAccess: true, startAgentHost, createWebServer });
  try {
    assert.equal(webOptions.sshManagement.options.publicAccess, true);
    assert.equal(webOptions.sshManagement.authorized({ headers: { host: "preview.invalid" } }), false);
    assert.equal(webOptions.sshManagement.accessMode, "shared");
    await assert.rejects(access(join(dataDirectory, "ssh", "access.key")), { code: "ENOENT" });
  } finally { await managed.close(); }
  const protectedServer = await startHeadlessServer({ root, webRoot, dataDirectory, host: "0.0.0.0", port: 8089,
    allowUnauthenticatedPublic: true, sshPublicAccess: true, sshRequireAccessKey: true, startAgentHost, createWebServer });
  try {
    assert.equal(webOptions.sshManagement.accessMode, "access-key");
    await access(join(dataDirectory, "ssh", "access.key"));
  } finally { await protectedServer.close(); }
});

test("Linux tar packaging refuses foreign native build hosts before touching outputs", () => {
  assert.doesNotThrow(() => assertHeadlessBuildHost("linux", "x64"));
  assert.doesNotThrow(() => assertHeadlessBuildHost("linux", "arm64", "arm64"));
  assert.throws(() => assertHeadlessBuildHost("linux", "x64", "arm64"), /native Linux arm64/u);
  assert.throws(() => assertHeadlessBuildHost("darwin", "arm64"), /native Linux x64/u);
  assert.throws(() => assertHeadlessBuildHost("linux", "arm64"), /native Linux x64/u);
});

test("packaged Linux Web Host advertises the remote filesystem browse root", () => {
  assert.deepEqual(headlessWebHostDefinitions().map(({ hostId, workspaceBrowseRoots }) => ({ hostId, workspaceBrowseRoots })), [
    { hostId: "opencraft-server", workspaceBrowseRoots: ["/"] },
  ]);
});

test("headless server refuses a generic Web artifact before claiming its data directory", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "opencraft-generic-web-test-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const webRoot = join(root, "web");
  await mkdir(webRoot);
  await writeFile(join(webRoot, "index.html"), "<!doctype html><title>Generic Web</title>");
  await writeFile(join(webRoot, "version.json"), JSON.stringify({
    schemaVersion: 1,
    buildId: "generic-test",
    headlessServer: false,
    headlessHostId: null,
  }));
  const dataDirectory = join(root, "data");
  await assert.rejects(
    startHeadlessServer({ root, webRoot, dataDirectory, startAgentHost: async () => { throw new Error("must not start"); } }),
    /requires a headless Web build with the opencraft-server Host entry enabled/u,
  );
  await assert.rejects(access(dataDirectory), { code: "ENOENT" });
});

test("bundled headless help exits without starting the imported static gateway", async (context) => {
  const root = new URL("../../.runtime/", import.meta.url);
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root.pathname, "headless-bundle-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const entry = join(directory, "server.mjs");
  await buildHeadlessBundle(entry);
  // Exercise the built artifact like an installed CLI, not through the source-test
  // tsx loader (which otherwise retransforms the bundle and delays process exit).
  const artifactEnvironment = { ...process.env };
  delete artifactEnvironment.NODE_OPTIONS;
  const output = execFileSync(process.execPath, [entry, "--help"], { encoding: "utf8", timeout: 5000, env: artifactEnvironment });
  assert.match(output, /Usage: opencraft-server/u);
  assert.doesNotMatch(output, /opencraft static|appserver/u);
});

test("headless server serves WebUI through a loopback-only owned AppServer gateway", { timeout: 20_000 }, async (context) => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-headless-test-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  const webRoot = join(root, "web");
  await mkdir(webRoot);
  await writeFile(join(webRoot, "index.html"), "<!doctype html><title>OpenCraft headless</title>");
  await writeHeadlessVersion(webRoot);
  const upstream = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolvePromise) => upstream.once("listening", resolvePromise));
  cleanup.own(() => new Promise((resolvePromise) => upstream.close(resolvePromise)));
  upstream.on("connection", (socket) => socket.on("message", (message) => {
    const request = JSON.parse(message.toString());
    socket.send(JSON.stringify({ id: request.id, result: "hello" }));
  }));
  const address = upstream.address();
  let closed = false;
  const startAgentHost = async () => ({
    websocketUrl: `ws://127.0.0.1:${address.port}/rpc?token=private-test-token`,
    async close() { closed = true; },
  });
  const dataDirectory = join(root, "data");
  const server = await startHeadlessServer({ root, webRoot, dataDirectory, port: 0, startAgentHost });
  cleanup.own(() => server.close());
  assert.ok((await readdir(dataDirectory)).includes("server.lock"));
  await assert.rejects(access(`${dataDirectory}.lock`), { code: "ENOENT" });
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.match(await fetch(server.url).then((response) => response.text()), /OpenCraft headless/u);
  const health = await fetch(`${server.url}/__opencraft_health`).then((response) => response.text());
  assert.doesNotMatch(health, /private-test-token/u);
  const socket = new WebSocket(`${server.url.replace(/^http/u, "ws")}/appserver`, { origin: server.url });
  await new Promise((resolvePromise, reject) => {
    socket.once("open", resolvePromise);
    socket.once("error", reject);
  });
  const reply = once(socket, "message", { signal: AbortSignal.timeout(5_000) });
  socket.send(JSON.stringify({ id: 1, method: "fixture/echo", params: {} }));
  assert.deepEqual(JSON.parse((await reply)[0].toString()), { id: 1, result: "hello" });
  socket.close();
  await assert.rejects(startHeadlessServer({ root, webRoot, dataDirectory, port: 0, startAgentHost }), /already being held/u);
  await server.close();
  assert.equal(closed, true);
  const restarted = await startHeadlessServer({ root, webRoot, dataDirectory, port: 0, startAgentHost });
  await restarted.close();
});

test("direct public gateway accepts proxy HTTPS Origin for static WebUI and WebSockets", async (context) => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-public-origin-test-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<!doctype html><title>Public fixture</title>");
  const upstream = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise(resolvePromise => upstream.once("listening", resolvePromise));
  cleanup.own(() => new Promise(resolvePromise => upstream.close(resolvePromise)));
  upstream.on("connection", socket => socket.on("message", message => socket.send(message)));
  const appHost = new AppHostServer({ logicalClientRouting: true,
    createTransport() { throw new Error("The transport is not needed for a handshake test"); } });
  cleanup.own(() => appHost.close());
  const host = await createWorkbenchWebServer({ root,
    appServerTarget: `ws://127.0.0.1:${upstream.address().port}/rpc`, appHostServer: appHost });
  cleanup.own(() => host.close());
  const address = await host.listen({ host: "127.0.0.1", port: 0 });
  const externalHost = `remote.example:${address.port}`;
  const externalOrigin = `http://${externalHost}`;
  const status = headers => new Promise((resolvePromise, reject) => {
    const client = request({ hostname: "127.0.0.1", port: address.port, path: "/", headers }, response => {
      response.resume();
      response.once("end", () => resolvePromise(response.statusCode));
    });
    client.once("error", reject);
    client.end();
  });
  assert.equal(await status({ Host: externalHost, Origin: externalOrigin }), 200);
  assert.equal(await status({ Host: externalHost, Origin: "https://workbench.example.com" }), 200);
  const foreign = new WebSocket(`ws://127.0.0.1:${address.port}/appserver`, {
    headers: { Host: externalHost }, origin: "https://workbench.example.com",
  });
  cleanup.own(() => foreign.terminate());
  await new Promise((resolvePromise, reject) => {
    foreign.once("open", resolvePromise);
    foreign.once("error", reject);
  });
  foreign.close();
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/appserver`, {
    headers: { Host: externalHost }, origin: externalOrigin,
  });
  cleanup.own(() => socket.terminate());
  await new Promise((resolvePromise, reject) => {
    socket.once("open", resolvePromise);
    socket.once("error", reject);
  });
  socket.send("same-port-websocket");
  assert.equal((await new Promise(resolvePromise => socket.once("message", resolvePromise))).toString(), "same-port-websocket");
  socket.close();
  const appHostSocket = new WebSocket(`ws://127.0.0.1:${address.port}/apphost`, {
    headers: { Host: externalHost }, origin: "https://workbench.example.com",
  });
  cleanup.own(() => appHostSocket.terminate());
  await new Promise((resolvePromise, reject) => {
    appHostSocket.once("open", resolvePromise);
    appHostSocket.once("error", reject);
  });
  appHostSocket.close();
});

test("browser AppHost bridge routes Codex frames through one leased Server transport", async (context) => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-headless-server-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<!doctype html><title>AppHost bridge fixture</title>");
  await writeHeadlessVersion(root);
  const messageListeners = new Set();
  const statusListeners = new Set();
  let transportCount = 0;
  let transportClosed = false;
  const host = await startHeadlessServer({
    root,
    webRoot: root,
    dataDirectory: join(root, "data"),
    port: 0,
    startAgentHost: async () => ({ websocketUrl: "ws://127.0.0.1:9988/rpc", close: async () => undefined }),
    createCodexTransport() {
      transportCount += 1;
      return {
        status: { state: "idle" },
        async connect() {
          this.status = { state: "open" };
          for (const listener of statusListeners) listener(this.status);
        },
        async send(frame) {
          const message = JSON.parse(frame);
          if (message.method !== "initialize" && message.method !== "opencraft/codex/accounts/list") return;
          const result = message.method === "initialize" ? { serverInfo: { name: "Codex fixture" } } : { accounts: [] };
          for (const listener of messageListeners) listener(JSON.stringify({
            jsonrpc: "2.0", id: message.id, result,
            __opencraftClient: message.__opencraftClient,
          }));
        },
        subscribeMessage(listener) { messageListeners.add(listener); return () => messageListeners.delete(listener); },
        subscribeStatus(listener) { statusListeners.add(listener); return () => statusListeners.delete(listener); },
        async close() { transportClosed = true; this.status = { state: "closed" }; },
      };
    },
  });
  cleanup.own(() => host.close());
  const origin = host.url;
  const appHostUrl = `${origin.replace(/^http/u, "ws")}/apphost`;
  const foreign = new WebSocket(appHostUrl, { origin: "https://evil.example" });
  await assert.rejects(new Promise((resolvePromise, reject) => {
    foreign.once("open", resolvePromise);
    foreign.once("error", reject);
  }), /403/u);
  const invalid = new WebSocket(appHostUrl, { origin });
  await new Promise((resolvePromise, reject) => {
    invalid.once("open", resolvePromise);
    invalid.once("error", reject);
  });
  invalid.send(JSON.stringify({ type: "host/connect", hostId: "local-codex" }));
  assert.equal(await new Promise(resolvePromise => invalid.once("close", resolvePromise)), 1008);
  const socket = new WebSocket(appHostUrl, { origin });
  cleanup.own(() => socket.terminate());
  await new Promise((resolvePromise, reject) => {
    socket.once("open", resolvePromise);
    socket.once("error", reject);
  });
  const frames = [];
  socket.on("message", raw => frames.push(JSON.parse(raw.toString())));
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = frames.find(predicate);
      if (found) return found;
      await new Promise(resolvePromise => setTimeout(resolvePromise, 10));
    }
    throw new Error(`Missing AppHost frame: ${JSON.stringify(frames)}`);
  };
  socket.send(JSON.stringify({ type: "hello", protocolVersion: 2, rendererId: "web-client" }));
  const ready = await waitFor(frame => frame.type === "ready");
  assert.equal(ready.connectionId, "web-client");
  assert.equal(ready.capabilities.connectionProbe, true);
  socket.send(JSON.stringify({ type: "connection/probe", requestId: "foreground-probe" }));
  assert.equal((await waitFor(frame => frame.type === "response" && frame.requestId === "foreground-probe")).ok, true);
  assert.equal(transportCount, 0, "probe must not activate an engine");
  socket.send(JSON.stringify({ type: "host/connect", requestId: "connect", hostId: "local-codex", leaseId: "lease" }));
  const connected = await waitFor(frame => frame.type === "response" && frame.requestId === "connect");
  assert.equal(connected.ok, true);
  assert.equal(transportCount, 0, "an identity-only lease must not allocate an engine");
  const sendRpc = (requestId, id, method) => socket.send(JSON.stringify({
    type: "host/send", requestId, hostId: "local-codex", leaseId: "lease",
    generation: connected.result.generation,
    frame: JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }),
  }));
  sendRpc("identity-probe", "identity", "runtime/machine/read");
  const identity = await waitFor(frame => frame.type === "host/frame" && JSON.parse(frame.frame).id === "identity");
  assert.equal(identity.leaseId, "lease");
  assert.ok(JSON.parse(identity.frame).result.machine.machineId);
  assert.equal(transportCount, 0, "machine discovery is independent of native engine initialization");
  sendRpc("send-init", "rpc-init", "initialize");
  const initialized = await waitFor(frame => frame.type === "host/frame" && frame.frame.includes("rpc-init"));
  assert.equal(JSON.parse(initialized.frame).result.serverInfo.name, "Codex fixture");
  sendRpc("send-accounts", "rpc-accounts", "opencraft/codex/accounts/list");
  const accounts = await waitFor(frame => frame.type === "host/frame" && frame.frame.includes("rpc-accounts"));
  assert.deepEqual(JSON.parse(accounts.frame).result, { accounts: [] });
  socket.close();
  await new Promise(resolvePromise => socket.once("close", resolvePromise));
  assert.equal(transportClosed, false);
  const reconnected = new WebSocket(appHostUrl, { origin });
  cleanup.own(() => reconnected.terminate());
  await new Promise((resolvePromise, reject) => {
    reconnected.once("open", resolvePromise);
    reconnected.once("error", reject);
  });
  const reconnectFrames = [];
  reconnected.on("message", raw => reconnectFrames.push(JSON.parse(raw.toString())));
  const waitForReconnect = async predicate => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = reconnectFrames.find(predicate);
      if (found) return found;
      await new Promise(resolvePromise => setTimeout(resolvePromise, 10));
    }
    throw new Error(`Missing reconnected AppHost frame: ${JSON.stringify(reconnectFrames)}`);
  };
  reconnected.send(JSON.stringify({ type: "hello", protocolVersion: 2, rendererId: "web-client-awake" }));
  await waitForReconnect(frame => frame.type === "ready");
  reconnected.send(JSON.stringify({ type: "host/connect", requestId: "reconnect", hostId: "local-codex", leaseId: "new-lease" }));
  const resumed = await waitForReconnect(frame => frame.type === "response" && frame.requestId === "reconnect");
  assert.equal(resumed.result.generation, connected.result.generation);
  assert.equal(transportCount, 1);
  reconnected.close();
  await new Promise(resolvePromise => reconnected.once("close", resolvePromise));
  await host.close();
  assert.equal(transportClosed, true);
});

test("Web host terminates a half-open AppHost socket after missed heartbeat", async (context) => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-apphost-heartbeat-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<!doctype html><title>Heartbeat fixture</title>");
  const appHost = new AppHostServer({
    createTransport() { throw new Error("Host activation is not expected"); },
  });
  const web = await createWorkbenchWebServer({
    root,
    appServerTarget: null,
    appHostServer: appHost,
    webSocketHeartbeatIntervalMs: 10,
  });
  const address = await web.listen({ host: "127.0.0.1", port: 0 });
  const origin = `http://127.0.0.1:${address.port}`;
  const socket = new WebSocket(`${origin.replace(/^http/u, "ws")}/apphost`, { origin });
  cleanup.own(() => socket.terminate());
  cleanup.own(() => web.close());
  cleanup.own(() => appHost.close());
  await new Promise((resolvePromise, reject) => {
    socket.once("open", resolvePromise);
    socket.once("error", reject);
  });
  await new Promise(resolvePromise => setTimeout(resolvePromise, 35));
  assert.equal(socket.readyState, WebSocket.OPEN, "a healthy peer survives repeated heartbeats");
  // Browsers answer protocol Ping frames below JavaScript. Replacing ws.pong
  // gives the fixture the equivalent of a network path that silently vanished.
  socket.pong = () => {};
  const closeCode = await new Promise((resolvePromise, reject) => {
    const timeout = setTimeout(() => reject(new Error("Half-open AppHost socket was not terminated")), 500);
    socket.once("close", code => { clearTimeout(timeout); resolvePromise(code); });
  });
  assert.equal(closeCode, 1006);
});

test("AppHost diagnostics correlate two browser sockets and reject payload fields", async (context) => {
  const cleanup = ownedCleanup(context);
  const root = await mkdtemp(join(tmpdir(), "opencraft-apphost-diagnostics-"));
  cleanup.last(()=>rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<!doctype html><title>Diagnostics fixture</title>");
  const appHost = new AppHostServer({
    createTransport() {
      return {
        status: { state: "idle" },
        async connect() { this.status = { state: "open" }; },
        async send() {},
        subscribeMessage() { return () => undefined; },
        subscribeStatus() { return () => undefined; },
        async close() { this.status = { state: "closed" }; },
      };
    },
  });
  const diagnostics = [];
  let resolveBothClosed;
  const bothClosed = new Promise(resolve => { resolveBothClosed = resolve; });
  const web = await createWorkbenchWebServer({
    root,
    appServerTarget: null,
    appHostServer: appHost,
    onAppHostDiagnostic: diagnostic => {
      diagnostics.push(diagnostic);
      if (diagnostic.event === "closed" &&
        diagnostics.filter(item => item.event === "closed").length === 2) {
        resolveBothClosed();
      }
    },
  });
  const address = await web.listen({ host: "127.0.0.1", port: 0 });
  const origin = `http://127.0.0.1:${address.port}`;
  cleanup.own(() => web.close());
  cleanup.own(() => appHost.close());
  const attempts = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  const sockets = attempts.map(attempt => new WebSocket(`${origin.replace(/^http/u, "ws")}/apphost?attempt=${attempt}`, { origin }));
  cleanup.own(() => sockets.forEach(socket => socket.terminate()));
  await Promise.all(sockets.map((socket, index) => new Promise((resolvePromise, reject) => {
    socket.once("open", () => {
      socket.send(JSON.stringify({ type: "hello", protocolVersion: 2, rendererId: attempts[index] }));
    });
    socket.once("message", raw => {
      try {
        assert.equal(JSON.parse(raw.toString()).type, "ready");
        resolvePromise();
      } catch (error) { reject(error); }
    });
    socket.once("error", reject);
  })));
  assert.deepEqual(diagnostics.filter(item => item.event === "upgrade-accepted").map(item => item.active), [1, 2]);
  assert.deepEqual(diagnostics.filter(item => item.event === "hello-accepted").map(item => item.attemptId).sort(), attempts);
  await Promise.all(sockets.map((socket, index) => new Promise((resolvePromise, reject) => {
    const requestId = `connect-${index}`;
    socket.once("message", raw => {
      try {
        const response = JSON.parse(raw.toString());
        assert.equal(response.requestId, requestId);
        assert.equal(response.ok, true);
        resolvePromise();
      } catch (error) { reject(error); }
    });
    socket.send(JSON.stringify({ type: "host/connect", requestId, hostId: "local-codex", leaseId: `lease-${index}` }));
  })));
  assert.deepEqual(diagnostics.filter(item => item.event === "host-connect").map(item => item.attemptId).sort(), attempts);

  const valid = { attemptId: attempts[1], failure: "socket-error", phase: "connecting", readyState: 0, ageMs: 43 };
  const accepted = await fetch(`${origin}/__opencraft_apphost_diagnostic`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(valid),
  });
  assert.equal(accepted.status, 202);
  assert.deepEqual(diagnostics.find(item => item.event === "client-failure"), { serverProtocolVersion: 2, event: "client-failure", ...valid });
  const timing = { ...valid, failure: "probe-timeout", phase: "ready", readyState: 1,
    eventAtMs: Date.now(), visibility: "hidden", networkState: "offline", bufferedBytes: 123,
    lastMessageAgoMs: 26000, probeElapsedMs: 26000, lastProbeRttMs: 40, timeoutMs: 5000, timerLateMs: 21000, pagePauseMs: 94000, pageResumeAgoMs: 30, pageHiddenForMs: 1200, wasClean: 0 };
  const sendDiagnostic = body => fetch(`${origin}/__opencraft_apphost_diagnostic`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await sendDiagnostic(timing)).status, 202);
  assert.deepEqual(diagnostics.filter(item => item.event === "client-failure").at(-1),
    { serverProtocolVersion: 2, event: "client-failure", ...timing });
  for (const extra of [{ networkState: "private-network" }, { bufferedBytes: -1 }, { timerLateMs: 1.5 }, { pagePauseMs: -1 }, { pageResumeAgoMs: 1.5 }, { pageHiddenForMs: -1 },
    { wasClean: 2 }, { visibility: "unknown" }, { reason: "private-error-canary" }])
    assert.equal((await sendDiagnostic({ ...timing, ...extra })).status, 400);
  const recovery = { kind: "recovery", recoveryId: "recovery-test-1", stage: "history-started", attemptId: attempts[1], eventAtMs: 1792411504000, elapsedMs: 830, requests: 2, responseBytes: 4150, projectionMs: 0.4, extraConversations: 0 };
  const recoveryAccepted = await fetch(`${origin}/__opencraft_apphost_diagnostic`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(recovery),
  });
  assert.equal(recoveryAccepted.status, 202);
  assert.deepEqual(diagnostics.find(item => item.event === "client-recovery"), { serverProtocolVersion: 2, event: "client-recovery", ...recovery });
  const viewport = { kind: "viewport", episode: "viewport-test", sourceRevision: "a".repeat(40),
    layoutHeight: 844, layoutWidth: 390, visualHeight: 440, visualWidth: 390,
    visualTop: 172, visualLeft: 0, pageTop: 232, scrollY: 60, scale: 1,
    shellTop: -8, shellHeight: 440, editorTop: 340, sendBottom: 560, editing: 1 };
  const postViewport = body => fetch(`${origin}/__opencraft_apphost_diagnostic`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await postViewport(viewport)).status, 202);
  assert.deepEqual(diagnostics.find(item => item.event === "client-viewport"), { serverProtocolVersion: 2, event: "client-viewport", ...viewport });
  const projectedViewport = { ...viewport, cssTop: 172, cssHeight: 440, clientHeight: 844,
    rootTop: -60, rootHeight: 844, bodyTop: -60, bodyHeight: 844, fixedTop: -60, fixedLeft: 0 };
  assert.equal((await postViewport(projectedViewport)).status, 202);
  assert.deepEqual(diagnostics.at(-1), { serverProtocolVersion: 2, event: "client-viewport", ...projectedViewport });
  const focusedViewport = { ...projectedViewport, editorBottom: 380, composerTop: 298, composerBottom: 390,
    draftScroll: 29, editorScroll: 7, sendTop: 336, sendHit: 1,
    touchSequence: 1, touchScreenClientY: 100, touchPageClientY: 294 };
  assert.equal((await postViewport(focusedViewport)).status, 202);
  assert.deepEqual(diagnostics.at(-1), { serverProtocolVersion: 2, event: "client-viewport", ...focusedViewport });
  const edgeViewport = { ...focusedViewport, screenHeight: 956, screenWidth: 440, standalone: 1, safeLayoutTop: 1,
    statusBarOverlayRequested: 1, edgeSamplingActive: 0,
    rowTop: 0, rowHeight: 894, headerTop: 62, headerHeight: 44, shellPaddingTop: 0, rowPaddingTop: 62 };
  assert.equal((await postViewport(edgeViewport)).status, 202);
  assert.deepEqual(diagnostics.at(-1), { serverProtocolVersion: 2, event: "client-viewport", ...edgeViewport });
  assert.equal((await postViewport({ ...edgeViewport, standalone: 2 })).status, 400);
  assert.equal((await postViewport({ ...edgeViewport, safeLayoutTop: 2 })).status, 400);
  assert.equal((await postViewport({ ...edgeViewport, statusBarOverlayRequested: 2 })).status, 400);
  assert.equal((await postViewport({ ...edgeViewport, edgeSamplingActive: 2 })).status, 400);
  const missingRequiredViewport = { ...projectedViewport }; delete missingRequiredViewport.visualHeight;
  for (const invalid of [missingRequiredViewport, { ...projectedViewport, cssTop: 1e9 },
    { ...projectedViewport, bodyTop: "private" }, { ...focusedViewport, touchScreenClientY: "private" },
    { ...focusedViewport, touchPageClientY: 1e9 }, { ...viewport, text: "private" }, { ...viewport, route: "/private" },
    { ...viewport, sourceRevision: "private" }, { ...viewport, editorTop: "private" },
    { ...viewport, shellTop: null }, { ...viewport, scale: 0 }, { ...viewport, shellTop: 1e9 }]) {
    assert.equal((await postViewport(invalid)).status, 400, "Viewport diagnostics accept bounded geometry only");
  }
  for (const stage of ["display-load", "display-save", "display-paint"]) {
    const display = { ...recovery, stage, displayVersion: 1, messages: 2, timestamps: 2,
      workClocks: 1, authoritative: 0, cacheHit: 1, storageFailure: 0,
      renderedTimes: 2, visibleTimes: 2, touch: 1, viewportWidth: 390 };
    const acceptedDisplay = await fetch(`${origin}/__opencraft_apphost_diagnostic`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(display),
    });
    assert.equal(acceptedDisplay.status, 202, stage);
    for (const privateField of [{ threadId: "private" }, { cacheKey: "private" }, { timestamps: "private" }]) {
      const rejectedDisplay = await fetch(`${origin}/__opencraft_apphost_diagnostic`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...display, ...privateField }),
      });
      assert.equal(rejectedDisplay.status, 400, "Display diagnostics contain only allowed numeric counts");
    }
  }
  for (const invalid of [{ ...recovery, params: "private-thread-content" }, { ...recovery, requests: -1 }, { ...recovery, stage: "private-thread-content" }]) {
    const rejected = await fetch(`${origin}/__opencraft_apphost_diagnostic`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(invalid),
    });
    assert.equal(rejected.status, 400);
  }
  const rejected = await fetch(`${origin}/__opencraft_apphost_diagnostic`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...valid, conversation: "private-thread-content" }),
  });
  assert.equal(rejected.status, 400);
  assert.equal(JSON.stringify(diagnostics).includes("private-thread-content"), false);
  await Promise.all(sockets.map(socket => new Promise(resolvePromise => {
    socket.once("close", resolvePromise);
    socket.close();
  })));
  let closeTimeout;
  try {
    await Promise.race([
      bothClosed,
      new Promise((_, reject) => {
        closeTimeout = setTimeout(() => reject(new Error("Server close diagnostics were not emitted")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(closeTimeout);
  }
  assert.deepEqual(diagnostics.filter(item => item.event === "closed").map(item => item.active).sort(), [0, 1]);
});


test('authenticated provider membership is explicit, validated and requires authentication configuration', () => {
  const args = ['--relay-connect-file','/private/relay.json','--access-member-provider','enterprise-identity'];
  const parsed = parseHeadlessArguments(args, {});assert.deepEqual(parsed.accessMemberProviders,['enterprise-identity']);assert.equal(parsed.accessControl,true);
  assert.deepEqual(parseHeadlessArguments(['--access-member-provider','enterprise-identity'],{}).accessMemberProviders,['enterprise-identity']); // persisted Hub trust is validated at startup
  assert.throws(()=>parseHeadlessArguments([...args,'--access-member-provider','enterprise-identity'],{}),/unique provider/);
  assert.throws(()=>parseHeadlessArguments(['--access-member-provider','*'],{}),/provider identifier/);
});

test('Headless provider policy reaches Actor admission and accepts an unenrolled verified employee', async t => {
  const cleanup = ownedCleanup(t);
  const { generateKeyPairSync, randomBytes } = await import('node:crypto');
  const { once } = await import('node:events');
  const { AssertionSigner, ASSERTION_HEADER } = await import("../../packages/identity-core/src/node.ts");
  const { createRelayServer } = await import("../../apps/relay-server/src/server.ts");
  const dir=await mkdtemp(join(tmpdir(),'headless-employee-'));cleanup.last(()=>rm(dir,{recursive:true,force:true}));
  const webRoot=join(dir,'web');await mkdir(webRoot);await writeFile(join(webRoot,'index.html'),'Employee workbench');await writeHeadlessVersion(webRoot);
  const pair=generateKeyPairSync('ed25519'),publicKey=pair.publicKey.export({format:'pem',type:'spki'}).toString(),privateKey=pair.privateKey.export({format:'pem',type:'pkcs8'}).toString();
  const scope={issuer:'fixture',instanceId:'fixture',origin:'http://fixture.test'},credential=randomBytes(32).toString('base64url');
  const signer=new AssertionSigner(scope,privateKey),relay=createRelayServer([{...scope,credential,signer,identityProvider:{authenticate:()=>null}}]);
  relay.server.listen(0,'127.0.0.1');await once(relay.server,'listening');cleanup.own(()=>relay.close());
  const relayFile=join(dir,'relay.json');await writeFile(relayFile,JSON.stringify({schemaVersion:1,...scope,credential,publicKey,relay:`http://127.0.0.1:${relay.server.address().port}`,allowLoopbackInsecure:true}),{mode:0o600});
  await assert.rejects(startHeadlessServer({root:dir,webRoot,dataDirectory:join(dir,'misconfigured'),accessMemberProviders:['enterprise-identity'],startAgentHost:async()=>{throw new Error('must not start');}}),/identity provider/);
  const options=parseHeadlessArguments(['--data-dir',join(dir,'instance'),'--relay-connect-file',relayFile,'--access-member-provider','enterprise-identity'],{});
  const server=await startHeadlessServer({...options,port:0,root:dir,webRoot,startAgentHost:async()=>({websocketUrl:'ws://127.0.0.1:1',close:async()=>{}})});cleanup.own(()=>server.close());
  await assert.rejects(access(join(options.dataDirectory, 'access-operator', 'owner.sock')), { code: 'ENOENT' });
  const identity={provider:'enterprise-identity',subject:'777777',displayName:'fixture.employee',expiresAt:Date.now()+60000};
  const read=(path,signed=true)=>new Promise((resolve,reject)=>{
    const req=request(server.url+path,{headers:{host:'fixture.test',accept:'text/html',...(signed?{[ASSERTION_HEADER]:signer.issue(identity,'GET',path)}:{staffid:'777777'})}},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,body}));});req.on('error',reject);req.end();
  });
  const document=await read('/');assert.equal(document.status,200);assert.match(document.body,/Employee workbench/);
  const session=await read('/__opencraft_access/session');assert.equal(JSON.parse(session.body).role,'member');
  assert.equal((await read('/__opencraft_actors/me')).status,200,'verified employee resolves a human Actor');
  assert.equal((await read('/__opencraft_access/members')).status,403,'ordinary employee is not an administrator');
  assert.ok([401,403].includes((await read('/',false)).status),'employee headers without a verified assertion are rejected by identity or private-origin admission');
});

test("the packaged local operator changes live admission and audits writes without a browser session", { skip: process.platform === "win32" }, async (t) => {
  const cleanup = ownedCleanup(t);
  const run = promisify(execFile);
  const { generateKeyPairSync, randomBytes } = await import("node:crypto");
  const { AssertionSigner, ASSERTION_HEADER } = await import("../../packages/identity-core/src/node.ts");
  const { createRelayServer } = await import("../../apps/relay-server/src/server.ts");
  const dir = await mkdtemp(join(tmpdir(), "oc-access-"));
  cleanup.last(() => rm(dir, { recursive: true, force: true }));
  const dataDirectory = join(dir, "instance");
  const webRoot = join(dir, "web");
  await mkdir(webRoot);
  await writeFile(join(webRoot, "index.html"), "Operator fixture");
  await writeHeadlessVersion(webRoot);
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey.export({ format: "pem", type: "spki" }).toString();
  const privateKey = pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const scope = { issuer: "fixture", instanceId: "fixture", origin: "http://fixture.test" };
  const signer = new AssertionSigner(scope, privateKey);
  const credential = randomBytes(32).toString("base64url");
  const relay = createRelayServer([{ ...scope, credential, signer, identityProvider: { authenticate: () => null } }]);
  relay.server.listen(0, "127.0.0.1");
  await once(relay.server, "listening");
  cleanup.own(() => relay.close());
  const relayFile = join(dir, "relay.json");
  await writeFile(relayFile, JSON.stringify({
    schemaVersion: 1, ...scope, credential, publicKey,
    relay: `http://127.0.0.1:${relay.server.address().port}`, allowLoopbackInsecure: true,
  }), { mode: 0o600 });
  const options = parseHeadlessArguments([
    "--data-dir", dataDirectory, "--relay-connect-file", relayFile,
    "--access-member-provider", "example-identity", "--access-operator",
  ], {});
  const { openServerCoreOwner } = await import("@opencraft/storage-node/server-owner");
  let beforeMembershipCommit;
  const start = () => startHeadlessServer({
    ...options, port: 0, root: dir, webRoot,
    startAgentHost: async () => ({ websocketUrl: "ws://127.0.0.1:1", close: async () => {} }),
    openServerCoreOwner: async (...args) => {
      const owner = await openServerCoreOwner(...args);
      return {
        ...owner,
        call: new Proxy(owner.call, {
          get(call, method, receiver) {
            if (method !== "setMembership") return Reflect.get(call, method, receiver);
            return async (...change) => {
              const prepare = beforeMembershipCommit;
              beforeMembershipCommit = undefined;
              if (prepare) await prepare(call);
              return call.setMembership(...change);
            };
          },
        }),
      };
    },
  });
  let server = await start();
  cleanup.own(() => server.close());
  const identity = {
    provider: "example-identity", subject: "operator-fixture-user",
    displayName: "Fixture User", expiresAt: Date.now() + 60_000,
  };
  const web = (path, payload) => new Promise((resolve, reject) => {
    const method = payload === undefined ? "GET" : "POST";
    const req = request(server.url + path, { method, headers: {
      host: "fixture.test",
      [ASSERTION_HEADER]: signer.issue(identity, method, path),
      ...(payload === undefined ? {} : { origin: scope.origin, "content-type": "application/json" }),
    } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => body += chunk);
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end(payload === undefined ? undefined : JSON.stringify(payload));
  });
  const cli = join(dir, "access-operator.mjs");
  await buildHumanAccountBundle(cli, "access-operator");
  const command = async (...args) => JSON.parse((await run(process.execPath, [cli, dataDirectory, ...args])).stdout);
  const socket = join(dataDirectory, "access-operator", "owner.sock");
  const socketInfo = await lstat(socket);
  assert.ok(socketInfo.isSocket());
  assert.equal(socketInfo.mode & 0o777, 0o600);
  assert.equal((await lstat(join(dataDirectory, "access-operator"))).mode & 0o777, 0o700);
  if (process.getuid?.() === 0) {
    await chmod(dir, 0o755);
    await assert.rejects(run("python3", [
      "-c", "import socket, sys; socket.socket(socket.AF_UNIX).connect(sys.argv[1])", socket,
    ], { uid: 65534, gid: 65534 }), /PermissionError: \[Errno 13\]/);
  }

  const actor = JSON.parse((await web("/__opencraft_actors/me")).body).actor;
  assert.equal(actor.kind, "human");
  const newcomer = { ...identity, subject: "newcomer" };
  const initialMemberships = await command("list");
  assert.deepEqual(initialMemberships, { members: [], actors: [{ actor_id: actor.id, role: "member", enabled: 1 }] });
  const initialAudit = await command("audit");
  assert.equal(initialAudit.events.length, 1);
  assert.equal(initialAudit.events[0].operator, "verified-provider");
  // The owner claims the verified subject after target selection and before the
  // membership write reaches it. The Gateway still has its original projection.
  beforeMembershipCommit = async (call) => {
    const { login } = await call.issueLogin(newcomer, null);
    assert.match(login.context.actorId, /^human:\/\//);
  };
  await assert.rejects(command("grant", "admin", "--binding", newcomer.provider, newcomer.subject),
    /\(409\).*membership_target_changed/);
  assert.deepEqual(await command("list"), initialMemberships);
  assert.deepEqual(await command("audit"), initialAudit);
  assert.equal((await web("/__opencraft_access/members", {
    actorId: actor.id, role: "admin", enabled: true,
  })).status, 403);
  assert.equal((await web("/members", {
    actorId: actor.id, role: "admin", enabled: true,
  })).status, 405, "the socket protocol is not mounted on the TCP listener");

  await command("grant", "admin", "--actor", actor.id);
  assert.equal(JSON.parse((await web("/__opencraft_access/session")).body).role, "admin");
  const created = await web("/__opencraft_actors/sessions", { displayName: "Fixture Session" });
  assert.equal(created.status, 201);
  const session = JSON.parse(created.body).actor;
  await assert.rejects(command("grant", "admin", "--actor", session.id), /human_actor_required/);

  const target = ["--binding", identity.provider, identity.subject];
  await command("grant", "member", ...target);
  assert.equal(JSON.parse((await web("/__opencraft_access/session")).body).role, "member");
  await command("revoke", "member", ...target);
  assert.equal((await web("/__opencraft_access/admission")).status, 403, "explicit revoke trumps implicit admission");
  assert.deepEqual((await command("list")).actors, [{ actor_id: actor.id, role: "member", enabled: 0 }]);
  const { events } = await command("audit");
  assert.equal(events.length, initialAudit.events.length + 5);
  assert.ok(events.slice(0, 5).every((event) => event.operator === "local-access-operator"));
  assert.ok(events.every((event) => event.binding !== session.id), "rejected writes make no audit record");
  await server.close();
  await assert.rejects(access(socket), { code: "ENOENT" });
  server = await start();
  assert.equal((await web("/__opencraft_access/admission")).status, 403);
  await command("grant", "member", ...target);
  assert.equal((await web("/__opencraft_access/admission")).status, 204);
});


test("local operator reports a Worker commit denial as a conflict", { skip: process.platform === "win32" }, async (t) => {
  const cleanup = ownedCleanup(t);
  const { accessOperatorSocket, startAccessOperator } = await import("../../apps/headless-server/src/access-operator.ts");
  const { openServerCoreOwner } = await import("@opencraft/storage-node/server-owner");
  const { CommitFenceDenied } = await import("@opencraft/access-control/commit-fence");
  const { createCommitFenceBuffer, sharedMemoryCommitFence } = await import("@opencraft/access-control/commit-fence/shared-memory");
  const directory = await mkdtemp(join(tmpdir(), "oc-fence-"));
  cleanup.last(() => rm(directory, { recursive: true, force: true }));
  const fence = createCommitFenceBuffer();
  const storage = await openServerCoreOwner(directory, {
    entry: new URL("../../apps/headless-server/src/server-core-worker.mjs", import.meta.url),
    data: { identityFence: fence },
    errors: [CommitFenceDenied],
  });
  cleanup.own(() => storage.close());
  // The target was valid at request time, but the authorizer refuses at commit.
  cleanup.own(sharedMemoryCommitFence(fence).serve(() => false));
  const operator = await startAccessOperator(directory, {
    actors: { findHuman: () => null },
    writes: { setMembership: (_authorize, ...args) => storage.call.setMembership(1, ...args) },
  });
  cleanup.own(() => operator.close());
  const response = await new Promise((resolve, reject) => {
    const req = request({
      socketPath: accessOperatorSocket(directory), path: "/members", method: "POST",
      headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(3000),
    }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (chunk) => { body += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end(JSON.stringify({ provider: "oidc", subject: "fixture", role: "admin", enabled: true }));
  });
  assert.equal(response.status, 409);
  assert.deepEqual(JSON.parse(response.body), { error: "membership_target_changed" });
  assert.deepEqual(await storage.call.listInstanceMemberships(), { members: [], actors: [] });
  assert.deepEqual(await storage.call.readInstanceAccessAudit(), { events: [] });
});


test('incompatible independent Core does not prevent HTTP startup or another Host connection', { timeout: 15_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'oc-incompatible-core-'));
  let app, core, backend;
  try {
    const webRoot = join(root, 'web'); await mkdir(webRoot);
    await writeFile(join(webRoot, 'index.html'), '<!doctype html><html><head></head><body>available</body></html>');
    await writeHeadlessVersion(webRoot);
    const endpoint = join(root, 'core.sock');
    core = createServer((req, res) => {
      assert.equal(req.headers.authorization, 'Bearer synthetic-token');
      res.end(JSON.stringify({ protocolVersion: 999, pid: 123, codexPid: 456, nativeSocket: join(root, 'native.sock') }));
    });
    await new Promise(done => core.listen(endpoint, done));
    backend = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise(done => backend.once('listening', done));
    backend.on('connection', socket => socket.send(JSON.stringify({ method: 'fixture/ready', params: { identity: 'independent-host-alive' } })));
    app = await startHeadlessServer({ root, webRoot, dataDirectory: join(root, 'data'), port: 0,
      codexCoreEndpoint: endpoint, codexCoreAuthToken: 'synthetic-token',
      codexExecutable: '/must-not-spawn-fallback', runtimeDirectory: root,
      startAgentHost: async () => ({ websocketUrl: `ws://127.0.0.1:${backend.address().port}`, close: async () => {} }),
    });
    assert.equal((await fetch(app.url)).status, 200);
    let health;
    // Overlay storage opens asynchronously before Core negotiation. Parallel
    // suites may delay that work; observe the failed handshake within a bounded
    // deadline instead of assuming it finishes in the first second.
    const readinessDeadline = Date.now() + 5_000;
    while (Date.now() < readinessDeadline) {
      health = await (await fetch(app.url + '/__opencraft_health')).json();
      if (health.hosts['local-codex'].state === 'unavailable') break;
      await new Promise(done => setTimeout(done, 10));
    }
    assert.equal(health.ok, false);
    assert.equal((await fetch(app.url + '/__opencraft_health')).status, 503);
    assert.equal(health.hosts['local-codex'].state, 'unavailable');
    assert.equal(health.hosts['local-codex'].code, 'codex-host-unavailable');
    assert.ok(!health.storage.some(row => row.name === 'account-pool'), 'gateway must not become a second account writer');
    const result = await new Promise((accept, reject) => {
      const socket = new WebSocket(app.url.replace('http:', 'ws:') + '/appserver', { origin: app.url });
      socket.once('message', frame => { accept(JSON.parse(String(frame)).params.identity); socket.terminate(); }); socket.once('error', reject);
    });
    assert.equal(result, 'independent-host-alive');
  } finally {
    await app?.close();
    if (core) await new Promise(done => core.close(done));
    if (backend) { for (const client of backend.clients) client.terminate(); await new Promise(done => backend.close(done)); }
    await rm(root, { recursive: true, force: true });
  }
});


for (const topology of ["embedded", "split", "bridge"]) test(`headless Codex account changes are audited with the admitted operator (${topology})`, { skip: process.platform === "win32", timeout: 30_000 }, async (t) => {
  const cleanup = ownedCleanup(t);
  const root = await mkdtemp(join(tmpdir(), "oc-account-audit-"));
  cleanup.last(() => rm(root, { recursive: true, force: true }));
  const dataDirectory = join(root, "data"), webRoot = join(root, "web"), poolDir = join(dataDirectory, "codex");
  await mkdir(webRoot);
  await mkdir(poolDir, { recursive: true });
  await writeFile(join(webRoot, "index.html"), "<!doctype html><html><body>fixture</body></html>");
  await writeHeadlessVersion(webRoot);
  const fixture = fileURLToPath(new URL("../fixtures/fake-codex-stdio-appserver.mjs", import.meta.url));
  const codexExecutable = join(root, "codex");
  await writeFile(codexExecutable, `#!/bin/sh\nexec "${process.execPath}" "${fixture}"\n`, { mode: 0o700 });
  const { AccountPoolStore } = await import("@opencraft/account-pool-host");
  const pool = new AccountPoolStore({ databasePath: join(poolDir, "account-pool.sqlite"), secretsDirectory: join(poolDir, "secrets") });
  const auth = join(root, "fixture-auth.json");
  try {
    const claims = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600,
      "https://api.openai.com/auth": { chatgpt_account_id: "upstream-fixture" } })).toString("base64url");
    await writeFile(auth, JSON.stringify({ auth_mode: "chatgpt", tokens: {
      access_token: `e30.${claims}.synthetic`, account_id: "upstream-fixture",
    } }), { mode: 0o600 });
    pool.addAccount({ id: "fixture", provider: "codex", label: "Fixture", upstreamAccountId: "upstream-fixture", priority: 1, enabled: true },
      { kind: "codex-auth-file", path: auth });
  } finally { pool.close(); }
  await rm(auth); // Keep the account record but prevent upstream requests during refresh.
  const provider = "synthetic";
  const principal = { provider, subject: "operator", displayName: "Operator", expiresAt: Date.now() + 60_000 };
  const { openServerDatabase } = await import("@opencraft/storage-node/server");
  const { ActorStore } = await import("@opencraft/access-control/actors");
  const { MembershipStore } = await import("@opencraft/access-control");
  const seed = await openServerDatabase(dataDirectory);
  let operator;
  try {
    const actors = new ActorStore(seed), membership = new MembershipStore(seed);
    try {
      operator = actors.resolveHuman(principal).actorId;
      membership.setActor(operator, "admin", true, "fixture");
    } finally { membership.close(); actors.close(); }
  } finally { await seed.close(); }
  let coreOptions = {};
  if (topology !== "embedded") {
    const { startCodexCore } = await import("@opencraft/codex-core/main");
    const { startCodexAppServer } = await import("../../apps/codex-core/src/app-server.ts");
    const proxyListener = createServer();
    await new Promise(done => proxyListener.listen(0, "127.0.0.1", done));
    cleanup.own(() => new Promise(done => proxyListener.close(done)));
    const endpoint = join(root, "c", "accounts.sock"), appServerEndpoint = join(root, "r", "control.sock");
    const authToken = "synthetic-audit-test-token".repeat(2);
    const options = { endpoint, appServerEndpoint, authToken, proxyListener, executable: process.execPath,
      runtimeDirectory: root, dataDirectory: poolDir, nativeCodexHomeDirectory: join(dataDirectory, "native-codex") };
    const core = await startCodexCore(options);
    cleanup.own(() => core.close());
    const unixFixture = fileURLToPath(new URL("../fixtures/fake-codex-unix-appserver.mjs", import.meta.url));
    const runtime = await startCodexAppServer({ ...options, endpoint: appServerEndpoint, coreEndpoint: endpoint,
      spawnAppServer: ({ args, cwd, env }) => spawn(process.execPath, [unixFixture, args[2].slice("unix://".length)],
        { cwd, env, stdio: ["pipe", "pipe", "pipe"] }),
    });
    cleanup.own(() => runtime.close());
    coreOptions = { codexCoreEndpoint: endpoint, codexCoreAuthToken: authToken };
  }
  let codexAgentBridge;
  if (topology === "bridge") {
    const { attachGateway, BridgeHost } = await import("@opencraft/agent-bridge-host");
    const { localTestBackend } = await import("../agent-bridge/fixtures/local-backend.ts");
    const host = await BridgeHost.open({ path: join(root, "bridge-host.sqlite"),
      policy: { id: "account-audit-fixture", capacity: { cpuMillis: 16_000, memoryBytes: 32 * 1024 ** 3 } },
      backend: localTestBackend(),
    });
    cleanup.own(() => host.close());
    const token = "synthetic-bridge-fixture-token".repeat(2);
    const attachment = await attachGateway(host, token);
    cleanup.own(() => attachment.close());
    codexAgentBridge = { url: attachment.url, token, serverId: "fixture-server", inboxPath: join(root, "bridge-inbox.sqlite") };
  }
  const app = await startHeadlessServer({ root, webRoot, dataDirectory, runtimeDirectory: root, port: 0,
    accessControl: true, accessMemberProviders: [provider], codexExecutable, ...coreOptions, codexAgentBridge,
    startAgentHost: async () => ({ websocketUrl: "ws://127.0.0.1:1", close: async () => {} }),
  }, { createIdentity: () => ({
    providers: [{ authenticate: req => req.headers["x-fixture-human"] === "operator" ? principal : null }],
    admissionPolicy: { prepare: async () => {}, allows: () => true, allowsBinding: () => true },
    close() {},
  }) });
  cleanup.own(() => app.close());
  const socket = new WebSocket(app.url.replace("http:", "ws:") + "/apphost", {
    origin: app.url, headers: { "x-fixture-human": "operator" },
  });
  cleanup.own(() => socket.terminate());
  await once(socket, "open");
  async function exchange(frame, matches) {
    const messages = on(socket, "message", { signal: AbortSignal.timeout(5_000) });
    try {
      socket.send(JSON.stringify(frame));
      for await (const [raw] of messages) {
        const reply = JSON.parse(String(raw));
        if (matches(reply)) return reply;
      }
    } finally { await messages.return(); }
  }
  await exchange({ type: "hello", protocolVersion: 2, rendererId: "audit-fixture" }, reply => reply.type === "ready");
  const hostId = "local-codex", leaseId = "audit-lease";
  const connected = await exchange({ type: "host/connect", requestId: "connect", hostId, leaseId }, reply => reply.requestId === "connect");
  assert.equal(connected.ok, true, JSON.stringify(connected));
  async function rpc(id, method, params = {}) {
    const reply = await exchange({ type: "host/send", requestId: id, hostId, leaseId, generation: connected.result.generation,
      frame: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }, reply => reply.type === "host/frame" && JSON.parse(reply.frame).id === id || reply.requestId === id && reply.ok === false);
    assert.equal(reply.type, "host/frame", JSON.stringify(reply));
    return JSON.parse(reply.frame);
  }
  assert.ok((await rpc("init", "initialize", { clientInfo: { name: "audit-fixture", version: "1" } })).result);
  const method = "opencraft/codex/accounts/setEnabled";
  assert.equal((await rpc("disable", method, { accountId: "fixture", enabled: false, operator: "spoofed" })).result?.accounts[0].enabled, false);
  assert.equal((await rpc("enable", method, { accountId: "fixture", enabled: true })).result?.accounts[0].enabled, true);
  assert.ok((await rpc("missing", method, { accountId: "missing", enabled: false })).error);
  assert.ok((await rpc("invalid", method, { accountId: "fixture", enabled: "false" })).error);

  const db = new DatabaseSync(join(dataDirectory, "opencraft-server.sqlite"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT operator,binding,action FROM access_audit WHERE binding LIKE 'codex-account:%' ORDER BY id").all();
    const events = rows.map(row => ({ ...row, ...JSON.parse(row.action) }));
    assert.deepEqual(events.map(event => [event.operator, event.binding, event.targetEnabled, event.outcome]), [
      [operator, "codex-account:fixture", false, "requested"], [operator, "codex-account:fixture", false, "applied"],
      [operator, "codex-account:fixture", true, "requested"], [operator, "codex-account:fixture", true, "applied"],
      [operator, "codex-account:missing", false, "requested"],
    ]);
    assert.equal(events[0].operationId, events[1].operationId);
    assert.equal(events[2].operationId, events[3].operationId);
    assert.equal(new Set(events.map(event => event.operationId)).size, 3);
    t.diagnostic("AppHost enable/disable and read-only SQLite audit agree; failed mutation has intent only");
  } finally { db.close(); }
});

test("headless Hub target is an explicit nonzero loopback port", async () => {
  assert.equal(parseHeadlessArguments(["--hub-target-port", "18080"], {}).hubTargetPort, 18080);
  assert.equal(parseHeadlessArguments([], {}).hubTargetPort, undefined);
  assert.equal(parseHeadlessArguments([], {OPENCRAFT_HUB_TARGET_PORT:"18082"}).hubTargetPort, 18082);
  assert.equal(parseHeadlessArguments(["--hub-target-port","18083"], {OPENCRAFT_HUB_TARGET_PORT:"invalid"}).hubTargetPort, 18083);
  for (const value of ["0", "-1", "65536", "1.5", "invalid"]) {
    assert.throws(() => parseHeadlessArguments([], {OPENCRAFT_HUB_TARGET_PORT:value}));
  }
  for (const value of ["0", "-1", "65536", "1.5", "invalid"]) {
    assert.throws(() => parseHeadlessArguments(["--hub-target-port", value], {}));
  }
  assert.throws(() => parseHeadlessArguments(["--hub-target-port"], {}));
  for (const value of [0, -1, 65536, 1.5, "invalid"]) {
    await assert.rejects(startHeadlessServer({ hubTargetPort: value }));
  }
});

test("new implicit Humans join the configured space and the live operator can manage their grants", { skip: process.platform === "win32" }, async (t) => {
  const cleanup = ownedCleanup(t);
  const dir = await mkdtemp(join(tmpdir(), "oc-default-space-"));
  cleanup.last(() => rm(dir, { recursive: true, force: true }));
  const dataDirectory = join(dir, "data"), webRoot = join(dir, "web");
  await mkdir(webRoot);
  await writeFile(join(webRoot, "index.html"), "<!doctype html><html><body>fixture</body></html>");
  await writeHeadlessVersion(webRoot);
  const { openServerDatabase } = await import("@opencraft/storage-node/server");
  const { ActorStore } = await import("@opencraft/access-control/actors");
  const { MembershipStore } = await import("@opencraft/access-control");
  const provider = "synthetic";
  const identify = subject => ({ provider, subject, displayName: subject, expiresAt: Date.now() + 60_000 });
  const seed = await openServerDatabase(dataDirectory);
  try {
    const actors = new ActorStore(seed);
    const membership = new MembershipStore(seed);
    const owner = actors.resolveHuman(identify("owner")).actorId;
    membership.setActor(owner, "admin", true, "fixture");
    membership.set(identify("explicit"), "member", true, "fixture");
    seed.database.prepare("INSERT INTO collaboration_spaces VALUES ('shared','Shared',?,1,0)").run(owner);
    seed.database.prepare("INSERT INTO collaboration_space_members VALUES ('shared',?,'owner',1)").run(owner);
    membership.close();
    actors.close();
  } finally { await seed.close(); }

  const options = {
    root: dir, webRoot, dataDirectory, port: 0, accessOperator: true, accessControl: true,
    accessMemberProviders: [provider],
    startAgentHost: async () => ({ websocketUrl: "ws://127.0.0.1:1", close: async () => {} }),
  };
  const identity = {
    createIdentity: () => ({
      providers: [{ authenticate: request => request.headers["x-fixture-human"] ? identify(request.headers["x-fixture-human"]) : null }],
      admissionPolicy: {
        prepare: async () => {},
        allows: principal => principal.subject !== "denied",
        allowsBinding: binding => binding.subject !== "denied",
      },
      close() {},
    }),
  };
  const start = enabled => startHeadlessServer(options, {
    ...identity, ...(enabled ? { admissionDefaultSpaceId: "shared" } : {}),
  });
  let server = await start(true);
  cleanup.own(() => server.close());
  const web = async (subject, path = "/__opencraft_actors/me") => fetch(server.url + path, {
    headers: { "x-fixture-human": subject },
  });
  const human = async subject => {
    const response = await web(subject);
    assert.equal(response.status, 200);
    return (await response.json()).actor.id;
  };
  const run = promisify(execFile);
  const cli = join(dir, "access-operator.mjs");
  await buildHumanAccountBundle(cli, "access-operator");
  const command = async (...args) => JSON.parse((await run(process.execPath, [cli, dataDirectory, ...args])).stdout);
  const list = async () => (await command("space", "member", "list", "shared")).members.map(row => row.actorId);
  const change = (action, actorId) => command("space", "member", action, "shared", "--actor", actorId);
  const [first, repeated] = await Promise.all([human("new-hire"), human("new-hire")]);
  assert.equal(first, repeated);
  const independent = await human("independent");
  const explicit = await human("explicit");
  assert.equal((await web("denied", "/__opencraft_access/admission")).status, 403);
  assert.ok((await list()).includes(first));
  assert.ok((await list()).includes(independent));
  assert.ok(!(await list()).includes(explicit));
  assert.deepEqual(await change("add", independent), { ok: true, changed: true });
  assert.deepEqual(await change("add", independent), { ok: true, changed: false });
  await assert.rejects(change("remove", await human("owner")), /\(409\).*space_owner_required/);
  await assert.rejects(command("space", "member", "list", "unknown"), /\(404\).*space_unavailable/);
  await command("revoke", "member", "--actor", first);
  await command("revoke", "member", "--binding", provider, "independent");
  assert.equal((await web("new-hire", "/__opencraft_access/admission")).status, 403);
  assert.ok(!(await list()).includes(first));
  assert.ok((await list()).includes(independent), "explicit space grant survives admission revocation");
  assert.deepEqual(await change("remove", independent), { ok: true, changed: true });
  assert.deepEqual(await change("remove", independent), { ok: true, changed: false });
  const events = (await command("audit")).events
    .filter(event => event.action.startsWith('{"action":"space-member-') && JSON.parse(event.action).spaceId === "shared")
    .map(event => [event.operator, event.binding, JSON.parse(event.action).action]);
  assert.deepEqual(events.slice(0, 3), [
    ["local-access-operator", independent, "space-member-remove"],
    ["local-access-operator", first, "space-member-auto-remove"],
    ["local-access-operator", independent, "space-member-add"],
  ]);
  assert.equal(events.filter(event => event[1] === first && event[2] === "space-member-auto-add").length, 1);
  await command("grant", "member", "--actor", first);
  await human("new-hire");
  assert.ok(!(await list()).includes(first));
  await server.close();

  server = await start(false);
  const unconfigured = await human("no-default");
  assert.ok(!(await list()).includes(unconfigured));
});
