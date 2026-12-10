import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexBridge } from '../../apps/agent-bridge-host/src/codex.js';
import { CodexBridgeRuntime, MAX_COALESCED_STREAM_BYTES } from '../../apps/agent-bridge-host/src/codex-runtime.js';
import { CodexOwnerConnection } from '../../apps/agent-bridge-host/src/codex-owner.js';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import type { BridgeWireMessage } from '@opencraft/agent-bridge-protocol';
import { createBrowserGrantResolver } from '../../apps/headless-server/src/remote-browser/execution-grant.js';

test('failed bounded reconciliation leaves an old Codex session free to reattach on retry', async () => {
  const frames: any[] = [], reads: any[] = [];
  const mutations: string[] = [];
  let failPage = true;
  const runtime = new CodexBridgeRuntime({
    async request(method, params) {
      assert.notEqual(params.includeTurns, true);
      if (method === 'thread/resume') mutations.push(method);
      return { thread: { id: 'native', status: { type: 'idle' }, turns: [] } };
    },
    async readHistory(method, params) {
      assert.equal(method, 'thread/turns/list');
      assert.equal(params.itemsView, 'notLoaded');
      reads.push(params);
      if (failPage) throw Error('Synthetic read interruption');
      return params.cursor === null
        ? { data: [{ id: 'newer', status: 'completed' }], nextCursor: 'older' }
        : { data: [{ id: 'target', status: 'completed' }], nextCursor: null };
    },
    resolve() {},
  }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  const adopt = (id: string) => runtime.handle({ jsonrpc: '2.0', id, method: 'session/adopt',
    params: { threadId: 'public', providerThreadId: 'native', openTurns: ['target'] } });
  await adopt('first');
  assert.equal(frames.at(-1).error.kind, 'unknown-outcome');
  assert.throws(() => runtime.adapter.nativeSession('public'), /not bound/);
  assert.deepEqual(mutations, []);
  failPage = false;
  await adopt('second');
  assert.equal(frames.at(-1).result.thread.id, 'native');
  assert.deepEqual(reads.map(read => read.cursor), [null, null, 'older']);
  assert.deepEqual(mutations, ['thread/resume']);
  assert.ok(frames.some(frame => frame.method === 'thread/delta' &&
    frame.params.deltas.some((delta: any) => delta.op === 'turn.close' && delta.nativeTurnId === 'target' && delta.status === 'completed')));
});

test('Codex forwards all native human interactions without changing ordinary tool dispatch', () => {
  const frames: any[] = [];
  const denied: unknown[] = [];
  const runtime = new CodexBridgeRuntime({
    async request() { throw Error('Unexpected native request'); },
    resolve() {},
    reject(id) { denied.push(id); },
  }, frame => frames.push(frame));
  runtime.adapter.bind('public', 'native');
  const methods = ['item/permissions/requestApproval', 'item/tool/requestOptionPicker', 'item/tool/requestSetupCodexContextPicker'];
  for (const method of methods) runtime.interaction(method, method, { threadId: 'native' });
  assert.deepEqual(frames.map(frame => frame.params.payload.method), methods);
  runtime.interaction(4, 'item/tool/call', { threadId: 'native', tool: 'fixture-tool' });
  assert.equal(frames.at(-1).params.kind, 'codex/dynamic-tool');
  runtime.interaction(5, 'item/unknown', { threadId: 'native' });
  assert.deepEqual(denied, [5]);
});

test('Codex recovery subscribes to the active native turn without starting it again', async () => {
  const frames: any[] = [];
  const calls: string[] = [];
  const thread = { id: 'native', status: { type: 'active' } };
  const runtime = new CodexBridgeRuntime({
    async request(method, params) {
      calls.push(method);
      if (method === 'thread/read') return { thread };
      if (method === 'thread/resume') {
        assert.deepEqual(params, { threadId: 'native', excludeTurns: true });
        runtime.interaction(1, 'item/permissions/requestApproval', { threadId: 'native' });
        return { thread };
      }
      throw Error(`Unexpected native method: ${method}`);
    },
    async readHistory(method) {
      calls.push(method);
      return { data: [{ id: 'running', status: 'inProgress' }], nextCursor: null };
    },
    resolve() {},
  }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  const adopt = (id: string, recoverActive: boolean) => runtime.handle({
    jsonrpc: '2.0', id, method: 'session/adopt',
    params: { threadId: 'public', providerThreadId: 'native', recoverActive, openTurns: [] },
  });
  await adopt('ordinary', false);
  assert.equal(frames.at(-1).error.kind, 'explicit-reject');
  await adopt('recover', true);
  assert.equal(frames.at(-1).result.thread.id, 'native');
  assert.ok(frames.some(frame => frame.method === 'interaction/request' && frame.params.threadId === 'public'));
  const deltas = () => frames.flatMap(frame => frame.method === 'thread/delta' ? frame.params.deltas : []);
  assert.deepEqual(deltas().map(delta => [delta.op, delta.nativeTurnId]), [['turn.open', 'running']]);
  await runtime.handle({ jsonrpc: '2.0', id: 'duplicate', method: 'turn/start',
    params: { threadId: 'public', native: { input: [{ type: 'text', text: 'hello' }] } } });
  assert.equal(frames.at(-1).error.message, 'Turn already active');
  runtime.notification('turn/completed', { threadId: 'native', turn: { id: 'running', status: 'completed' } });
  assert.deepEqual(deltas().map(delta => [delta.op, delta.nativeTurnId]), [['turn.open', 'running'], ['turn.close', 'running']]);
  assert.deepEqual(calls, ['thread/read', 'thread/read', 'thread/resume', 'thread/turns/list']);
});

test('a late recovery read cannot reopen a turn that completed during resume', async () => {
  const frames: any[] = [];
  const calls: string[] = [];
  const reading = Promise.withResolvers<void>();
  const history = Promise.withResolvers<unknown>();
  const runtime = new CodexBridgeRuntime({
    async request(method) {
      calls.push(method);
      assert.equal(method, 'thread/resume');
      return { thread: { id: 'native', status: { type: 'active' } } };
    },
    async readHistory() {
      reading.resolve();
      return history.promise;
    },
    resolve() {},
  }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  runtime.adapter.bind('public', 'native');
  const resume = runtime.handle({ jsonrpc: '2.0', id: 'resume', method: 'session/resume', params: { threadId: 'public' } });
  await reading.promise;
  runtime.notification('turn/completed', { threadId: 'native', turn: { id: 'finished', status: 'completed' } });
  history.resolve({ data: [{ id: 'finished', status: 'inProgress' }], nextCursor: null });
  await resume;
  const deltas = frames.flatMap(frame => frame.method === 'thread/delta' ? frame.params.deltas : []);
  assert.ok(!deltas.some(delta => delta.op === 'turn.open'));
  await runtime.handle({ jsonrpc: '2.0', id: 'stop', method: 'turn/stop', params: { threadId: 'public', expectedTurnId: 'finished' } });
  assert.equal(frames.at(-1).error.kind, 'stale-target');
  assert.deepEqual(calls, ['thread/resume']);
});

for (const arrival of ['before read', 'during read', 'after read']) test(`native activity retries an empty recovery read (${arrival})`, { timeout: 4000 }, async () => {
  const frames: any[] = [];
  const firstRead = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<void>();
  let reads = 0;
  const runtime = new CodexBridgeRuntime({
    async request(method, params) {
      assert.equal(method, 'turn/interrupt');
      assert.deepEqual(params, { threadId: 'native', turnId: 'running' });
      return {};
    },
    async readHistory() {
      if (++reads === 1) {
        firstRead.resolve();
        if (arrival === 'during read') await releaseRead.promise;
        return { data: [], nextCursor: null };
      }
      return { data: [{ id: 'running', status: 'inProgress' }], nextCursor: null };
    },
    resolve() {},
  }, frame => {
    frames.push(frame);
    if (frames.some(frame => frame.method === 'thread/delta'
      && frame.params.deltas.some((delta: { op: string }) => delta.op === 'turn.open'))) opened.resolve();
  });
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  runtime.adapter.bind('public', 'native');
  runtime.notification('thread/status/changed', { threadId: 'native', status: { type: 'active', activeFlags: [] } });
  if (arrival !== 'before read') {
    await firstRead.promise;
    await new Promise(resolve => setImmediate(resolve));
  }
  const usage = () => {
    const tokens = { totalTokens: 2, inputTokens: 1, cachedInputTokens: 0,
      cacheWriteInputTokens: 0, outputTokens: 1, reasoningOutputTokens: 0 };
    runtime.notification('thread/tokenUsage/updated', {
      threadId: 'native', turnId: 'running', tokenUsage: { total: tokens, last: tokens },
    });
  };
  if (arrival === 'after read') usage();
  else {
    runtime.notification('item/started', {
      threadId: 'native', turnId: 'running', item: { id: 'answer', type: 'agentMessage', text: '' },
    });
  }
  releaseRead.resolve();
  await opened.promise;
  await runtime.handle({ jsonrpc: '2.0', id: 'stop', method: 'turn/stop', params: { threadId: 'public', expectedTurnId: 'running' } });
  assert.deepEqual(frames.at(-1).result, {});
  if (arrival === 'after read') {
    runtime.notification('turn/completed', { threadId: 'native', turn: { id: 'running', status: 'interrupted' } });
    usage();
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(reads, 2, 'late usage for an ended turn must not trigger another recovery');
});

test('history preserves bounded latest-turn queries for browser admission in multi-turn sessions', async () => {
  const calls: any[] = [], frames: any[] = [];
  const runtime = new CodexBridgeRuntime({ async request(method, params) {
    calls.push({ method, params });
    const turns = [{ id: 'active', status: 'inProgress' }, { id: 'previous', status: 'completed' }];
    return { data: turns.slice(0, Number(params.limit)), nextCursor: null };
  }, resolve() {} }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  runtime.adapter.bind('public', 'native');
  const latest = async () => {
    await runtime.handle({ jsonrpc: '2.0', id: 'latest', method: 'history/read', params: {
      threadId: 'public', limit: 1, sortDirection: 'desc', itemsView: 'notLoaded',
    } });
    const result = frames.at(-1).result;
    return result.data.length === 1 ? result.data[0] : null;
  };
  const context = { actorId: 'human', generation: 1, credentialId: null, expiresAt: Date.now() + 60000 };
  const resolver = createBrowserGrantResolver({ serverForThread: () => 'server', hostForServer: () => 'host',
    source: async () => ({ context, authorityId: 'authority', turnId: 'active' }), authorize() {}, owner: c => c.actorId,
    currentTurn: latest,
  });
  assert.equal((await resolver({ serverId: 'server', threadId: 'public', execution: { inputId: 'input' } }, true)).turnId, 'active');
  assert.deepEqual(calls.at(-1), { method: 'thread/turns/list', params: { threadId: 'native', limit: 1, cursor: null, sortDirection: 'desc', itemsView: 'notLoaded' } });
  await runtime.handle({ jsonrpc: '2.0', id: 'page', method: 'history/read', params: { threadId: 'public', cursor: 'next', limit: 7, sortDirection: 'asc' } });
  assert.deepEqual(calls.at(-1).params, { threadId: 'native', limit: 7, cursor: 'next', itemsView: 'full', sortDirection: 'asc' });
  await runtime.handle({ jsonrpc: '2.0', id: 'items', method: 'history/read', params: { threadId: 'public', turnId: 'active', cursor: 'items-next', limit: 3 } });
  assert.deepEqual(calls.at(-1), { method: 'thread/items/list', params: { threadId: 'native', turnId: 'active', limit: 3, cursor: 'items-next' } });
});

test('runtime gates initialization, preserves native permission parameters, refuses foreign resume and double approvals', async () => {
  const calls: Array<{ method: string; params: any }> = [], frames: BridgeWireMessage[] = [];
  const resolutions: unknown[] = [];
  const runtime = new CodexBridgeRuntime({ async request(method, params) { calls.push({ method, params }); return { thread: { id: 'native' } }; }, resolve(id, result) { resolutions.push({ id, result }); } }, f => frames.push(f));
  const command = async (method: string, params: unknown) => { await runtime.handle({ jsonrpc: '2.0', id: 'request', method, params }); return frames.at(-1) as any; };
  assert.equal((await command('session/create', {})).error.kind, 'explicit-reject');
  assert.equal((await command('initialize', { protocolVersion: 1, grammarRange: { min: 1, max: 1 } })).result.effectiveCapabilities.steer.withdrawal, 'none');
  assert.equal((await command('session/resume', { threadId: 'foreign' })).error.kind, 'explicit-reject');
  const native = { cwd: '/workspace', approvalPolicy: 'on-request', sandbox: 'read-only' };
  assert('result' in await command('session/create', { threadId: 'public', native }));
  assert.deepEqual(calls[0], { method: 'thread/start', params: native });
  runtime.interaction(123, 'item/commandExecution/requestApproval', { threadId: 'native', turnId: 'turn', command: 'true' });
  const callback = frames.at(-1) as any;
  assert.equal(callback.method, 'interaction/request');
  const params = { threadId: 'public', interactionId: callback.params.interactionId, result: { decision: 'accept' } };
  assert('result' in await command('interaction/resolve', params));
  assert.equal((await command('interaction/resolve', params)).error.kind, 'explicit-reject');
  assert.equal(resolutions.length, 1);
});

test('real Unix WebSocket Upgrade attaches existing owner, stale error is typed, close never stops owner', async t => {
  const root = await mkdtemp(join(tmpdir(), 'codex-owner-'));
  const native = createServer(), control = createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer private-test-token');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url === '/launch' ? { dataDirectory: root, launch: { args: [], env: { OPENCRAFT_CODEX_POOL_AUTH_TOKEN: 'synthetic-test' }, auth: { type: 'chatgptAuthTokens', accessToken: 'synthetic-test', chatgptAccountId: 'opencraft-account-pool' } } } : { protocolVersion: 1, pid: process.pid, codexPid: process.pid, nativeSocket: join(root, 'native.sock') }));
  });
  const ws = new WebSocketServer({ server: native });
  let mutations = 0, refreshed!: (value: unknown) => void;
  let nativeFault = { code: -32600, message: 'failed to load configuration: private-fixture-value' };
  const refreshResponse = new Promise(resolve => { refreshed = resolve; });
  ws.on('connection', socket => socket.on('message', raw => {
    const frame = JSON.parse(String(raw));
    if (frame.id === 'native-refresh' && frame.result) refreshed(frame.result);
    if (frame.method === 'initialized') socket.send(JSON.stringify({ id: 'native-refresh', method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized' } }));
    if (frame.method === 'initialize') socket.send(JSON.stringify({ id: frame.id, result: { userAgent: 'codex/0.167.2' } }));
    if (frame.method === 'turn/steer') { mutations++; socket.send(JSON.stringify({ id: frame.id, error: { code: -32602, message: 'no active turn to steer' } })); }
    if (frame.method === 'thread/start') { mutations++; socket.send(JSON.stringify({ id: frame.id, error: nativeFault })); }
  }));
  await new Promise<void>(resolve => native.listen(join(root, 'native.sock'), resolve));
  await new Promise<void>(resolve => control.listen(join(root, 'control.sock'), resolve));
  const owner = new CodexOwnerConnection(join(root, 'control.sock'), 'private-test-token', () => {}, () => {}, () => {});
  t.after(async () => { owner.close(); ws.close(); await Promise.all([new Promise<void>(resolve => native.close(() => resolve())), new Promise<void>(resolve => control.close(() => resolve()))]); await rm(root, { recursive: true, force: true }); });
  await owner.connect();
  assert.deepEqual(await refreshResponse, { accessToken: 'synthetic-test', chatgptAccountId: 'opencraft-account-pool' });
  await assert.rejects(owner.request('turn/steer', { threadId: 'native', expectedTurnId: 'old', input: [] }), (e: any) => e.kind === 'stale-target');
  const diagnosticLines: string[] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => diagnosticLines.push(JSON.stringify(args)));
  const frames: BridgeWireMessage[] = [];
  const runtime = new CodexBridgeRuntime(owner, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  const create = () => runtime.handle({ jsonrpc: '2.0', id: 'create', method: 'session/create', params: { threadId: 'public', native: { cwd: root } } });
  await create();
  const rejected = frames.at(-1);
  assert.ok(rejected && 'error' in rejected);
  assert.deepEqual(rejected.error.data, {
    nativeCreateFailure: { code: -32600, reason: 'configuration-load-failed', notAllocated: true },
    creationOutcome: 'not-allocated',
  });
  nativeFault = { code: -32600, message: 'unrecognized after dispatch: private-fixture-value' };
  await create();
  const uncertain = frames.at(-1);
  assert.ok(uncertain && 'error' in uncertain);
  assert.deepEqual(uncertain.error.data, {
    nativeCreateFailure: { code: -32600, reason: 'unclassified-native-rejection', notAllocated: false },
  });
  nativeFault = { code: -32600, message: 'No models are available. Set `model` explicitly or check your model catalog configuration.' };
  await create();
  const noModels = frames.at(-1);
  assert.ok(noModels && 'error' in noModels);
  assert.deepEqual(noModels.error.data, {
    nativeCreateFailure: { code: -32600, reason: 'model-catalog-unavailable', notAllocated: true },
    creationOutcome: 'not-allocated', creationRejectionCode: 'model_catalog_unavailable',
  });
  assert.equal(noModels.error.message, 'Models are temporarily unavailable. Try again later.');
  assert.throws(() => runtime.adapter.nativeSession('public'), /not bound/);
  assert.equal(mutations, 4);
  assert.match(diagnosticLines.join('\n'), /configuration-load-failed/);
  assert.doesNotMatch(diagnosticLines.join('\n') + JSON.stringify(frames), /private-fixture-value/);
  owner.close();
  assert.equal(native.listening, true); assert.equal(control.listening, true);
});

test('an accounts-only Core gives broker auth while the deployment names the native socket', async t => {
  const root = await mkdtemp(join(tmpdir(), 'codex-owner-accounts-'));
  const requested: string[] = [];
  // Like a split account Core without a runtime owner: /launch only, no runtime health.
  const control = createServer((req, res) => {
    requested.push(String(req.url));
    res.setHeader('content-type', 'application/json');
    if (req.url !== '/launch') { res.statusCode = 404; res.end(JSON.stringify({ error: 'This account Core has no runtime owner' })); return; }
    res.end(JSON.stringify({ dataDirectory: root, launch: { args: [], env: { OPENCRAFT_CODEX_POOL_AUTH_TOKEN: 'synthetic-test' }, auth: { type: 'chatgptAuthTokens', accessToken: 'synthetic-test', chatgptAccountId: 'opencraft-account-pool' } } }));
  });
  const native = createServer(), ws = new WebSocketServer({ server: native });
  let initialized!: () => void;
  const reached = new Promise<void>(resolve => { initialized = resolve; });
  ws.on('connection', socket => socket.on('message', raw => {
    const frame = JSON.parse(String(raw));
    if (frame.method === 'initialize') socket.send(JSON.stringify({ id: frame.id, result: { userAgent: 'codex/0.167.2' } }));
    if (frame.method === 'initialized') initialized();
  }));
  // A socket elsewhere than the Core's directory, like a Gateway-local workspace endpoint.
  const endpoint = join(root, 'endpoints', 'codex-native.sock');
  await mkdir(join(root, 'endpoints'));
  await new Promise<void>(resolve => native.listen(endpoint, resolve));
  await new Promise<void>(resolve => control.listen(join(root, 'core.sock'), resolve));
  const owner = new CodexOwnerConnection(join(root, 'core.sock'), 'private-test-token', () => {}, () => {}, () => {}, endpoint);
  t.after(async () => { owner.close(); ws.close(); await Promise.all([new Promise<void>(resolve => native.close(() => resolve())), new Promise<void>(resolve => control.close(() => resolve()))]); await rm(root, { recursive: true, force: true }); });
  await owner.connect();
  await reached;
  assert.deepEqual(requested, ['/launch']);
});

test('unknown paramless notifications and unrouteable server requests cannot kill native attachment', () => {
  const refused: (string | number)[] = [];
  const runtime = new CodexBridgeRuntime({ async request() { return {}; }, resolve() {}, reject(id) { refused.push(id); } }, () => {});
  assert.doesNotThrow(() => runtime.notification('future/provider-notification', null));
  assert.doesNotThrow(() => runtime.interaction(1, 'future/private-method', null));
  assert.doesNotThrow(() => runtime.interaction(2, 'item/commandExecution/requestApproval', { command: 'true' }));
  assert.deepEqual(refused, [1, 2]);
});

test('sanitized native 0.162.1 history recording preserves failed outcome without replaying a mutation', async () => {
  const { readFile } = await import('node:fs/promises');
  const recording = JSON.parse(await readFile(new URL('./recordings/codex-0.162.1-history.json', import.meta.url), 'utf8'));
  const frames: BridgeWireMessage[] = [], calls: string[] = [];
  const runtime = new CodexBridgeRuntime({ async request(method, params) { calls.push(method); assert.equal(method, 'thread/read'); assert.equal(params.threadId, 'native-recorded-thread'); return recording.response; }, resolve() {} }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  runtime.adapter.bind('recorded-public', 'native-recorded-thread');
  await runtime.handle({ jsonrpc: '2.0', id: 'read', method: 'history/read', params: { threadId: 'recorded-public', view: 'thread', includeTurns: true } });
  const reply = frames.at(-1) as any;
  assert.equal(reply.result.thread.turns[0].status, 'failed');
  assert.equal(reply.result.thread.turns[0].error.codexErrorInfo.responseTooManyFailedAttempts.httpStatusCode, 429);
  assert.deepEqual(calls, ['thread/read']);
});


test('native external resolution and owner loss retire the exact interaction without answering it', async () => {
  const frames: any[] = [], answers: unknown[] = [];
  const runtime = new CodexBridgeRuntime({ async request() { return {}; }, resolve(...answer) { answers.push(answer); } }, frame => frames.push(frame));
  runtime.adapter.bind('public', 'native');
  runtime.interaction(7, 'item/commandExecution/requestApproval', { threadId: 'native', turnId: 'turn' });
  const first = frames.at(-1).params.interactionId;
  runtime.notification('serverRequest/resolved', { threadId: 'another', requestId: 7 });
  assert.equal(frames.at(-1).method, 'interaction/request');
  runtime.notification('serverRequest/resolved', { threadId: 'native', requestId: 7 });
  assert.deepEqual(frames.at(-1).params, { threadId: 'public', interactionId: first, reason: 'resolved' });
  const count = frames.length;
  runtime.notification('serverRequest/resolved', { threadId: 'native', requestId: 7 });
  assert.equal(frames.length, count);
  runtime.interaction('7', 'item/commandExecution/requestApproval', { threadId: 'native', turnId: 'turn' });
  const second = frames.at(-1).params.interactionId;
  runtime.lost();
  assert(frames.some(frame => frame.method === 'interaction/resolved' && frame.params.interactionId === second && frame.params.reason === 'connection-lost'));
  assert.deepEqual(answers, []);
});

test('an idle existing native session is adopted under its own ID; an active or mismatched one is refused', async () => {
  const calls: any[] = [], frames: any[] = [];
  const status: Record<string, string> = { idle: 'notLoaded', busy: 'active', moved: 'idle' };
  const runtime = new CodexBridgeRuntime({ async request(method, params) {
    calls.push({ method, threadId: params.threadId });
    if (method === 'thread/read') return { thread: { id: params.threadId, status: { type: status[String(params.threadId)] } } };
    if (method === 'thread/resume') return { thread: { id: params.threadId === 'moved' ? 'elsewhere' : params.threadId } };
    return {};
  }, resolve() {} }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  let attempt = 0;
  const adopt = async (id: string) => {
    const requestId = `adopt-${++attempt}`;
    await runtime.handle({ jsonrpc: '2.0', id: requestId, method: 'session/adopt', params: { threadId: id, providerThreadId: id } });
    return frames.find(f => f.id === requestId);
  };
  assert.equal((await adopt('idle')).result.thread.id, 'idle');
  assert.equal(runtime.adapter.nativeSession('idle'), 'idle');
  assert.ok(frames.some(f => f.method === 'thread/identity' && f.params.threadId === 'idle' && f.params.providerThreadId === 'idle'));
  assert.equal((await adopt('busy')).error.kind, 'explicit-reject', 'a session with a turn running stays where it is');
  assert.ok(!calls.some(c => c.method === 'thread/resume' && c.threadId === 'busy'));
  assert.equal((await adopt('moved')).error.kind, 'explicit-reject');
  assert.throws(() => runtime.adapter.nativeSession('moved'), /not bound/u);
  assert.equal((await adopt('idle')).error.kind, 'explicit-reject', 'adopting twice is refused');
});

test('Codex Bridge accepts compiled Skill input and text over 64 KiB within the frame budget', async () => {
  const calls: unknown[] = [];
  const bridge = new CodexBridge({ async request(method, params) {
    calls.push({ method, params });
    return { turn: { id: 'native-turn' } };
  } }, () => {});
  bridge.bind('public', 'native');
  const input = [
    { type: 'text', text: 'x'.repeat(65_536), text_elements: [] },
    { type: 'skill', name: 'fixture', path: '/workspace/fixture/SKILL.md' },
  ];
  await bridge.start('public', { input });
  assert.deepEqual(calls, [{ method: 'turn/start', params: { threadId: 'native', summary: 'auto', input } }]);
});

test('opaque environment launch references reach configuration and creation without carrying values', async () => {
  const launch = {
    key: 'staged-digest',
    locator: { kind: 'turn', hostId: 'local-codex', threadId: 'native', inputId: 'input-1' },
  };
  let configured: unknown[] | undefined;
  const bridge = new CodexBridge({
    async configureExecution(...args) { configured = args; },
    async request() { return { turn: { id: 'native-turn' } }; },
  }, () => {});
  bridge.bind('public', 'native');
  await bridge.start('public', { input: [{ type: 'text', text: 'hi' }] }, undefined, undefined, undefined, launch);
  assert.equal(configured?.[4], launch);

  const frames: any[] = [], nativeRequests: any[] = [];
  const runtime = new CodexBridgeRuntime({
    async request(method, params) {
      nativeRequests.push({ method, params });
      return { thread: { id: 'created-native', status: { type: 'idle' }, turns: [] } };
    },
    resolve() {},
  }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  await runtime.handle({ jsonrpc: '2.0', id: 'create', method: 'session/create', params: {
    threadId: 'created', native: { cwd: '/' }, environmentLaunch: { ...launch, locator: { kind: 'creation', hostId: 'local-codex', operationId: 'op-1' } },
  } });
  assert.equal(frames.at(-1).result.thread.id, 'created-native');
  assert.deepEqual(nativeRequests[0].params.__opencraftEnvironmentLaunch, {
    key: 'staged-digest', locator: { kind: 'creation', hostId: 'local-codex', operationId: 'op-1' },
  });
  assert.equal(JSON.stringify(nativeRequests).includes('synthetic-secret'), false);
});

test('CodexBridgeRuntime coalesces micro-window text and command output deltas as notifications and flushes synchronously before structural events', async () => {
  const frames: any[] = [];
  const runtime = new CodexBridgeRuntime({
    async request() { return {}; },
    resolve() {},
  }, frame => frames.push(frame), false, 25);
  runtime.adapter.bind('public', 'native');

  runtime.notification('turn/started', { threadId: 'native', turn: { id: 't1' } });
  runtime.notification('item/started', {
    threadId: 'native', turnId: 't1',
    item: { id: 'msg-1', type: 'agentMessage', text: '' },
  });
  assert.equal(frames.length, 2, 'structural events emit immediately with durable request ids');
  assert.equal(typeof frames[0].id, 'string');
  assert.equal(typeof frames[1].id, 'string');

  // Burst of 5 text deltas + reasoning section deltas + command output deltas within one micro-window.
  for (const part of ['Hello', ', ', 'coalesced', ' ', 'world!']) {
    runtime.notification('item/agentMessage/delta', { threadId: 'native', turnId: 't1', itemId: 'msg-1', delta: part });
  }
  runtime.notification('item/reasoning/textDelta', { threadId: 'native', turnId: 't1', itemId: 'rsn-1', delta: 'step-a', contentIndex: 0 });
  runtime.notification('item/reasoning/textDelta', { threadId: 'native', turnId: 't1', itemId: 'rsn-1', delta: '+b', contentIndex: 0 });
  runtime.notification('item/reasoning/textDelta', { threadId: 'native', turnId: 't1', itemId: 'rsn-1', delta: 'sec-1', contentIndex: 1 });
  runtime.notification('item/commandExecution/outputDelta', { threadId: 'native', turnId: 't1', itemId: 'cmd-1', delta: 'line 1\n' });
  runtime.notification('item/commandExecution/outputDelta', { threadId: 'native', turnId: 't1', itemId: 'cmd-1', delta: 'line 2\n' });

  assert.equal(frames.length, 2, 'deltas stay buffered inside the active micro-window');

  // A structural completion flushes every buffered stream synchronously ahead of item.close.
  runtime.notification('item/completed', {
    threadId: 'native', turnId: 't1',
    item: { id: 'msg-1', type: 'agentMessage', text: 'Hello, coalesced world!' },
  });
  assert.equal(frames.length, 5);
  assert.equal(frames[2].id, undefined, 'coalesced textDelta frame is a lightweight JSON-RPC notification');
  assert.equal(frames[2].method, 'thread/delta');
  assert.deepEqual(
    frames[2].params.deltas.map((d: any) => [d.nativeKey, d.channel, d.contentIndex ?? null, d.text]),
    [
      ['msg-1', 'agentMessage', null, 'Hello, coalesced world!'],
      ['rsn-1', 'reasoning', 0, 'step-a+b'],
      ['rsn-1', 'reasoning', 1, 'sec-1'],
    ],
  );
  assert.equal(frames[3].id, undefined, 'coalesced outputDelta frame is a lightweight JSON-RPC notification');
  assert.deepEqual(frames[3].params, {
    threadId: 'public',
    method: 'item/commandExecution/outputDelta',
    params: { threadId: 'public', turnId: 't1', itemId: 'cmd-1', delta: 'line 1\nline 2\n' },
  });
  assert.equal(frames[4].method, 'thread/delta');
  assert.equal(frames[4].params.deltas[0].op, 'item.close', 'structural close arrives strictly after flushed deltas');
  assert.equal(typeof frames[4].id, 'string');

  // Timer-driven flush without a trailing structural event, plus byte-cap immediate flush.
  runtime.notification('item/agentMessage/delta', { threadId: 'native', turnId: 't1', itemId: 'msg-2', delta: 'timer-' });
  runtime.notification('item/agentMessage/delta', { threadId: 'native', turnId: 't1', itemId: 'msg-2', delta: 'flush' });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(frames.at(-1).params.deltas[0].text, 'timer-flush');

  const halfCap = 'x'.repeat(Math.floor(MAX_COALESCED_STREAM_BYTES / 2) + 16);
  const beforeCap = frames.length;
  runtime.notification('item/commandExecution/outputDelta', { threadId: 'native', turnId: 't1', itemId: 'cmd-2', delta: halfCap });
  assert.equal(frames.length, beforeCap);
  runtime.notification('item/commandExecution/outputDelta', { threadId: 'native', turnId: 't1', itemId: 'cmd-2', delta: halfCap });
  assert.equal(frames.length, beforeCap + 1, 'exceeding MAX_COALESCED_STREAM_BYTES flushes prior chunk immediately');
  runtime.close();
  assert.equal(frames.length, beforeCap + 2, 'close() flushes any remaining buffered chunk');
});

test("Codex forwards a new native archive after unarchive and before execution resume", async () => {
  const frames: BridgeWireMessage[] = [];
  const nativeCalls: string[] = [];
  const runtime = new CodexBridgeRuntime({
    async request(method, params) {
      nativeCalls.push(method);
      assert.equal(params.threadId, "native-retained");
      return { thread: { id: "native-retained" } };
    },
    resolve() {},
  }, frame => frames.push(frame));
  await runtime.handle({ jsonrpc: "2.0", id: "init", method: "initialize",
    params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  await runtime.handle({ jsonrpc: "2.0", id: "unarchive", method: "session/unarchive",
    params: { threadId: "public-retained", retainedNativeSessionId: "native-retained" } });
  runtime.notification("thread/archived", { threadId: "native-retained" });
  const notification = frames.find(frame => "method" in frame && frame.method === "thread/notification");
  assert.deepEqual(notification && "params" in notification ? notification.params : undefined, {
    threadId: "public-retained", method: "thread/archived", params: { threadId: "public-retained" },
  });
  assert.deepEqual(nativeCalls, ["thread/unarchive"]);
});

test("Codex keeps routing native lifecycle events after an externally initiated unarchive", async t => {
  const frames: BridgeWireMessage[] = [];
  const runtime = new CodexBridgeRuntime({
    async request(method) {
      assert.equal(method, "thread/start");
      return { thread: { id: "native-external" } };
    },
    resolve() {},
  }, frame => frames.push(frame));
  t.after(() => runtime.close());
  await runtime.handle({ jsonrpc: "2.0", id: "init", method: "initialize",
    params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  await runtime.handle({ jsonrpc: "2.0", id: "create", method: "session/create",
    params: { threadId: "public-external", native: { cwd: process.cwd() } } });
  assert.ok(frames.some(frame => frame.id === "create" && "result" in frame));
  const lifecycle = ["thread/archived", "thread/unarchived", "thread/archived", "thread/unarchived"];
  for (const method of lifecycle) runtime.notification(method, { threadId: "native-external" });
  assert.deepEqual(frames.flatMap(frame => "method" in frame && frame.method === "thread/notification"
    ? [frame.params] : []), lifecycle.map((method, index) => ({
      threadId: "public-external", method, params: { threadId: "public-external" },
      ...(index === 0 ? { attachmentDetached: true } : {}),
    })));
});
