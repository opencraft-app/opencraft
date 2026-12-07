import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeHeadlessCodexHost, maintainHeadlessCodexHost, maintainIndependentEngineHost } from '../../apps/headless-server/src/headless-host-readiness.mjs';
import { AppHostServer } from '@opencraft/app-host-server';
import { createRoutedConversationExecution } from '@opencraft/access-control/conversation-execution';

test('Codex-only catalog lists one engine and reads projects without the legacy Host', async () => {
  const execution = createRoutedConversationExecution(() => undefined, {
    machineId: 'fixture',
    engines: [],
    readProjects: async () => ({
      data: [{ id: 'project', name: 'Project', roots: [{ path: '/work/project' }] }],
      nextCursor: null,
    }),
  });
  assert.deepEqual(execution.directory().servers.map(server => server.engine), ['codex']);
  const page = await execution.projects('server:fixture:codex', null);
  assert.deepEqual(page.projects.map(project => project.id), ['project']);
  assert.equal(execution.owns('server:fixture:pi'), false);
  assert.equal(execution.owns('server:fixture:dsh'), false);
});

test('Codex-only project creation and scheduled permissions use the Codex Host', async () => {
  const sent = [];
  const host = { accept(port) {
    const off = port.subscribe(message => {
      if (message.type === 'hello') port.postMessage({ type: 'ready' });
      if (message.type === 'host/connect') port.postMessage({ type: 'response', requestId: 'connect', ok: true, result: { generation: 1 } });
      if (message.type !== 'host/send') return;
      assert.equal(message.hostId, 'local-codex');
      const { id, method, params } = JSON.parse(message.frame);
      sent.push({ method, params });
      const results = {
        initialize: {}, 'configRequirements/read': { requirements: null },
        'permissionProfile/list': { data: [{ id: ':read-only', allowed: true }], nextCursor: null },
        'thread/start': { thread: { id: 'thread-1' } }, 'turn/start': { turn: { id: 'turn-1' } },
      };
      assert.ok(Object.hasOwn(results, method), `unexpected ${method}`);
      port.postMessage({ type: 'host/frame', hostId: message.hostId, generation: 1, frame: JSON.stringify({ id, result: results[method] }) });
    });
    return { close: () => { if (typeof off === 'function') off(); } };
  } };
  const cwd = process.cwd();
  const execution = createRoutedConversationExecution(() => host, { machineId: 'fixture', engines: [],
    readProjects: async () => ({ data: [{ id: 'project', roots: [{ path: cwd }] }], nextCursor: null }),
  });
  const target = { serverId: 'server:fixture:codex', projectId: 'project', initialPermissionMode: 'read-only' };
  const context = { sender: null, resourceOwner: { assertCurrent() {} } };
  assert.deepEqual(await execution.prepareScheduledCreation(target, context),
    { cwd, runtimeWorkspaceRoots: [cwd], projectId: 'project', permissions: ':read-only', approvalPolicy: 'on-request' });
  const result = await execution.create(target, 'first message', 'key', context);
  assert.equal(result.creationState, 'created');
  assert.equal(result.firstMessageState, 'submitted');
  assert.deepEqual(sent.find(row => row.method === 'thread/start').params,
    { cwd, runtimeWorkspaceRoots: [cwd], projectId: 'project', permissions: 'opencraft:permission-mode:read-only' });
});
import { MemoryTransport } from '@opencraft/appserver-transport-memory';

function hostFixture() {
  let available = false, opens = 0, closes = 0, state = 'failed';
  const host = {
    hostState: () => state,
    accept(port) {
      opens++; let receive, closed = false;
      port.subscribe(frame => {
        if (frame.type === 'hello') queueMicrotask(() => port.postMessage({ type: 'ready' }));
        if (frame.type === 'host/connect') queueMicrotask(() => {
          state = available ? 'open' : 'failed';
          port.postMessage({ type: 'response', requestId: 'connect', ok: available, result: { generation: 1 } });
        });
        if (frame.type === 'host/send') queueMicrotask(() => port.postMessage({ type: 'host/frame', hostId: 'local-codex', generation: 1, frame: JSON.stringify({ id: 'init', result: {} }) }));
      });
      return { close() { if (!closed) { closes++; closed = true; } } };
    },
  };
  return { host, enable(value) { available = value; if (!value) state = 'failed'; }, counts: () => ({ opens, closes }) };
}

test('Host readiness backs off, recovers, monitors connection loss and retires on close', { timeout: 3000 }, async () => {
  const f = hostFixture(), reports = [];
  const worker = maintainHeadlessCodexHost(f.host, { retryMs: 30, maxRetryMs: 120, pollMs: 10, report: value => reports.push(value) });
  try {
    for (let n = 0; n < 100 && worker.snapshot().attempt < 3; n++) await delay(5);
    assert.equal(worker.snapshot().state, 'unavailable');
    assert.equal(reports.length, 1, 'same failure does not log every retry');
    assert.ok(f.counts().opens <= 4, 'failed dependency is not retried in a tight loop');
    f.enable(true);
    for (let n = 0; n < 100 && worker.snapshot().state !== 'ready'; n++) await delay(5);
    assert.equal(worker.snapshot().state, 'ready');
    assert.deepEqual(f.counts(), { opens: f.counts().opens, closes: f.counts().opens });
    f.enable(false);
    for (let n = 0; n < 100 && worker.snapshot().state === 'ready'; n++) await delay(5);
    assert.equal(worker.snapshot().state, 'unavailable');
  } finally { worker.close(); }
  const count = f.counts().opens; await delay(150); assert.equal(f.counts().opens, count);
});

test('readiness cancellation and timeout release transient clients without admitting late replies', async () => {
  let closes = 0;
  const host = { accept() { return { close() { closes++; } }; } };
  const abort = new AbortController();
  const pending = initializeHeadlessCodexHost(host, { signal: abort.signal });
  abort.abort(); await assert.rejects(pending); assert.equal(closes, 1);
  await assert.rejects(initializeHeadlessCodexHost(host, { timeoutMs: 10 }), /timed out/);
  assert.equal(closes, 2);
  await assert.rejects(initializeHeadlessCodexHost(host, { signal: abort.signal }));
  assert.equal(closes, 2, 'already cancelled attempt must not acquire a client');
});

test('an independent Host makes DSH and Pi ready without a CLI catalog read', async t => {
  const connections = [];
  const appHost = new AppHostServer({
    physicalHostLifetime: 'server',
    createTransport(hostId) {
      connections.push(hostId);
      return new MemoryTransport({ server: { receive() {} } });
    },
  });
  t.after(() => appHost.close());
  const execution = createRoutedConversationExecution(() => appHost, { machineId: 'fixture', engines: ['dsh', 'pi'] });
  const states = () => Object.fromEntries(execution.directory().servers.map(({ engine, connectionState }) => [engine, connectionState]));
  assert.deepEqual(states(), { codex: 'unknown', dsh: 'unknown', pi: 'unknown' });
  const ready = Promise.withResolvers();
  const worker = maintainIndependentEngineHost(appHost, { report: status => {
    if (status.state === 'ready') ready.resolve();
  } });
  t.after(() => worker.close());
  await ready.promise;
  assert.deepEqual(states(), { codex: 'unknown', dsh: 'ready', pi: 'ready' });
  assert.deepEqual(connections, ['opencraft-server']);
});
