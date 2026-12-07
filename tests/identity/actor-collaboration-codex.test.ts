import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { executionSubmissionFromRow } from '../../apps/opencraft-daemon/src/execution-lease-store';
import { ActorStore } from "../../packages/access-control/src/actors";
import { Collaboration } from "../../packages/access-control/src/collaboration";
import { AppHostServer } from "../../packages/app-host-server/src/index";
import { CodexEngineAdapter } from "../../apps/opencraft-daemon/src/codex-engine-adapter";
import { LOGICAL_CLIENT_FIELD } from '@opencraft/app-host-protocol';
import { createConversationExecution } from "../../apps/headless-server/src/conversation-execution.mjs";
import { CollaborationClient } from '@opencraft/appserver-client/collaboration';
import { WebSocketTransport } from '@opencraft/appserver-transport-websocket';
import WebSocket from 'ws';
import { createSshNativeRpcGateway } from '../../apps/headless-server/src/ssh-native-rpc-gateway.mjs';
import { ConversationResourceTransport } from '../../apps/headless-server/src/conversation-resource-transport';
import { createRoutedConversationExecution } from '@opencraft/access-control/conversation-execution';
import { ExecutionEnvironmentTransport } from "../../apps/headless-server/src/execution-environment-transport";
import { ExecutionEnvironmentRuntime, environmentScopeRequest } from "@opencraft/execution-environment";
import { openServerDatabase } from '@opencraft/storage-node/server';
import { ThreadAccessStore } from '../../packages/access-control/src/thread-access';
import { AutomationLedger, type AutomationGrant } from '../../packages/access-control/src/automation-ledger';
import type { Automation } from '../../packages/access-control/src/automation';
import { sendMessage } from '../../apps/opencraft-cli/src/send';
import { createImExecution } from '../../apps/headless-server/src/im-plugins.mjs';
import { encodeConversationRef } from '@opencraft/appserver-protocol/collaboration';
import { JsonRpcAppServerClient } from '@opencraft/appserver-client';
import { openServerCoreOwner } from '@opencraft/storage-node/server-owner';
import { createThreadParticipantsMetadata } from '@opencraft/plugin-thread-participants/server';
import { THREAD_PARTICIPANTS_LIST, type ThreadParticipants } from '@opencraft/plugin-thread-participants/contract';
import { ActorSshKeys, installationSshKeyAuthority, sshKeyOperator } from '../../apps/headless-server/src/actor-ssh-keys';
import { generateEd25519KeyPair } from '../support/ssh-ed25519.mjs';

async function fixture(t: any, { useExecutionEnvironment = false, archive = false, managedHuman = false,
  threadMetadata = false,
  readArchiveOwner = async (): Promise<{ serverId: string; ownerActorId: string } | null> => null } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'actor-codex-'));
  const executionEnvironment = useExecutionEnvironment
    ? await ExecutionEnvironmentRuntime.open(root, { create: true })
    : undefined;
  const storage = threadMetadata ? await openServerCoreOwner(root) : managedHuman ? await openServerDatabase(root) : undefined;
  const actors = new ActorStore(storage ?? join(root, 'actors.sqlite'));
  const threadAccess = storage && new ThreadAccessStore(storage, actors);
  const a = actors.createSession('source', 'operator'), b = actors.createSession('target', 'operator');
  const credential = actors.issueCredential(a.id, Date.now() + 60_000, 'operator');
  const context = actors.authenticateSession(credential.token)!;
  const creator = executionEnvironment || managedHuman ? actors.resolveHuman({
    provider: 'local', subject: 'creator', displayName: 'Creator', expiresAt: Date.now() + 60_000,
  })! : undefined;
  let service!: Collaboration;
  const frames: any[] = [];
  const archiveStates: string[] = [];
  const adapter = new CodexEngineAdapter({ executable: process.execPath, runtimeDirectory: root, dataDirectory: join(root, 'codex'), nativeCodexHomeDirectory: join(root, 'native'),
    upstreamBaseUrl: 'http://127.0.0.1:9/backend-api/codex', fetch: async () => Response.json({ ok: true }),
    executionEnvironment,
    ...(threadMetadata ? { createThreadMetadata: createThreadParticipantsMetadata() } : {}),
    spawnAppServer: ({ cwd, env }) => spawn(process.execPath, [new URL("../fixtures/fake-codex-stdio-appserver.mjs", import.meta.url).pathname], {
      cwd, env: {
        ...env,
        ...(executionEnvironment ? { OPENCRAFT_TEST_UNLOAD_ON_UNSUBSCRIBE: '1' } : {}),
        ...(archive ? { OPENCRAFT_TEST_ARCHIVE_STATE: '1' } : {}),
        ...(threadMetadata ? { OPENCRAFT_TEST_DISTINCT_THREADS: '1' } : {}),
      }, stdio: ['pipe', 'pipe', 'pipe'],
    }),
    createMaintenanceClient: async () => { throw new Error('not used'); }, logDiagnostic: () => {},
    collaboration: {
      get capabilities() { return archive ? service?.capabilities : undefined; },
      queuedContext: (thread,inputId,input)=>service.queuedReferenceContext(thread,inputId,input),
      continued: (thread,previous,turn)=>service.executionContinued(thread,previous,turn),
      prepare: (context,input)=>service.referenceContext(context,input),
      canCancel: (context,id)=>service.canCancel(context,id),
      command: (context,body,submission)=>service.command(context,body,submission), authorize:(context,thread,input)=>service.authorizeExecution(context,thread,input), started:(thread,input,turn)=>service.executionStarted(thread,input,turn), tool:(thread,turn,name,args)=>service.tool(thread,turn,name,args),
    },
    collaborationInput: { available: () => service.available, mode: id => service.inputMode(id), authorize: (thread, id, mode, turn) => service.authorizeInput(thread, id, mode, turn) },
  });
  adapter.subscribeMessage(frame => frames.push(JSON.parse(frame)));
  const host = new AppHostServer({ physicalHostLifetime: 'server', logicalClientRouting: true,
    createTransport: () => {
      if (archive) return new ConversationResourceTransport(adapter, 'local-codex', {
        assertActive() { assert.notEqual(archiveStates.at(-1), 'archived'); },
        async observe(_hostId, _threadId, state) { archiveStates.push(state); },
      });
      return executionEnvironment ? new ExecutionEnvironmentTransport(adapter, executionEnvironment, 'local-codex') : adapter;
    } });
  const execution = archive || threadMetadata ? createRoutedConversationExecution(() => host, { machineId: 'fixture', engines: archive ? ['pi'] : [] })
    : createConversationExecution(() => host, {serverId:"fixture",hostId:"local-codex"});
  service = new Collaboration(storage ?? join(root, 'collaboration.sqlite'), actors, execution,
    Date.now, () => true, undefined, undefined, undefined, archive ? readArchiveOwner : undefined,
    threadAccess && ((serverId, threadId) => threadAccess.read(serverId, threadId).creatorActorId));
  t.after(async () => {
    await service.close(); await host.close(); executionEnvironment?.close(); threadAccess?.close();
    actors.close(); await storage?.close(); await rm(root, { recursive: true, force: true });
  });
  await host.ensureHostConnected('local-codex');
  let next = 0;
  const rpc = async (method: string, params: any = {}, trusted?: string, raw = false, actor?: any) => {
    const id = `controller-${next++}`, frame = JSON.stringify({ id, method, params, collaborationRequestId: trusted, [LOGICAL_CLIENT_FIELD]: 'controller' });
    if (raw || (!trusted && !actor)) await adapter.send(frame);
    else await adapter.sendWithContext(frame, { sender: null, collaborationRequestId: trusted, actorContext:actor,
      ...(actor ? { validUntil: actor.expiresAt } : {}) });
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) { const result = frames.find(f => f.id === id); if (result) return result; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw new Error('RPC timeout: ' + method);
  };
  assert.ok((await rpc('initialize')).result);
  const started = await rpc('thread/start', { cwd: root, testNoServerRequest: true },
    undefined, false, creator);
  const threadId = started.result.thread.id;
  threadAccess?.created(execution.serverId, threadId, creator);
  await service.bind(b.id, threadId, 0, () => {});
  for (const action of ['message.send', 'execution.queue', 'execution.steer']) actors.setGrant(a.id, b.id, action, true, 'operator');
  let key = 0;
  const send = (mode: 'queue' | 'steer', expectedTurnId?: string) => service.send(context, { targetActorId: b.id, content: 'review the tests', idempotencyKey: `key-${key++}`, execution: { mode, ...(expectedTurnId ? { expectedTurnId } : {}) } });
  const settle = async (id: string, state: string) => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) { await service.pump(); if (service.getRequest(context, id).state === state) return; await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.equal(service.getRequest(context, id).state, state);
  };
  return { root, actors, a, b, context, service, host, rpc, threadId, send, settle, executionEnvironment, creator, archiveStates, storage };
}

test('personal SSH and mapped IM creation publish verified Humans through thread-participants/list', async t => {
  const f = await fixture(t, { managedHuman: true, threadMetadata: true });
  assert.ok(f.storage && 'call' in f.storage);
  const expiresAt = Date.now() + 60_000;
  const principal = { provider: 'enterprise', subject: 'ssh-human' };
  const human = f.actors.resolveHuman({ ...principal, displayName: 'Creator', expiresAt })!;
  f.actors.bindHuman(human, { provider: 'local', subject: 'also-ssh-human', displayName: 'Creator', expiresAt });
  const keys = await ActorSshKeys.open(f.storage.call, installationSshKeyAuthority({
    actors: f.actors,
    selectIdentity(context, actors) {
      assert.equal(context.actorId, human.actorId);
      assert.equal(actors.bindings(context.actorId).length, 2);
      return { principal, assertCurrent() {} };
    },
  }));
  const key = generateEd25519KeyPair();
  await keys.add(human.actorId, { name: 'Fixture', publicKey: key.public }, sshKeyOperator.self(human.actorId));
  const authorization = keys.authorize('different-ssh-login', Buffer.from(key.public.split(' ')[1]!, 'base64'))!;
  assert.ok(authorization);
  assert.equal(environmentScopeRequest(authorization.submissionContext, 'local-codex', {}).account, 'actor:' + human.actorId);
  const gateway = await createSshNativeRpcGateway(f.host, authorization);
  const ssh = new JsonRpcAppServerClient({ hostId: 'local-codex', transport: new WebSocketTransport({
    url: 'ws://127.0.0.1/rpc',
    createSocket: url => new WebSocket(url, { createConnection: () => gateway.connect() }),
  }) });
  t.after(async () => { await ssh.close(); await gateway.close(); keys.close(); });
  await ssh.connect({ clientInfo: { name: 'SSH fixture', version: '1' }, capabilities: { experimentalApi: true } });
  const sshThread = await ssh.requestRaw<{ thread: { id: string } }>('thread/start', { cwd: f.root, testNoServerRequest: true });
  const cli = await ssh.requestRaw<{ ref: { threadId: string } | null }>('opencraft/collaboration', {
    action: 'create', serverId: f.service.execution.serverId, cwd: f.root, content: 'Start from the CLI', operationKey: 'ssh-cli-create',
  });
  assert.ok(cli.ref);
  const db = new DatabaseSync(join(f.root, 'codex', 'opencraft-host-state.sqlite'), { readOnly: true });
  t.after(() => db.close());
  const readFirstSubmission = db.prepare(
    "SELECT principal_json, ownership FROM execution_submissions WHERE thread_id=? AND input_kind='start'",
  );
  const first = readFirstSubmission.get(cli.ref.threadId);
  assert.ok(first);
  const submission = executionSubmissionFromRow(first);
  assert.equal(submission?.ownership, 'human');
  assert.equal(submission?.human?.actorId, human.actorId);
  assert.deepEqual(submission?.principal, {
    ...principal, actorId: human.actorId, actorGeneration: human.generation, provenanceOnly: true,
  });
  const im = createImExecution({ actors: f.actors, collaboration: f.service, getAppHost: () => f.host });
  const imThread = await im.create(im.human(f.creator!.actorId), AbortSignal.timeout(5_000));
  const anonymous = await f.rpc('thread/start', { cwd: f.root, testNoServerRequest: true,
    threadCreator: { actorId: f.creator!.actorId, displayName: 'Forged' } });
  const bot = await f.rpc('thread/start', { cwd: f.root, testNoServerRequest: true }, undefined, false, f.context);
  const threads = [sshThread.thread.id, cli.ref.threadId, imThread.threadId, anonymous.result.thread.id, bot.result.thread.id, f.threadId];
  const { data } = await ssh.requestRaw<{data: ThreadParticipants[]}>(THREAD_PARTICIPANTS_LIST, { threadIds: threads });
  const listed = new Map(data.map(row => [row.threadId, row.humanCreator]));
  assert.deepEqual(listed.get(sshThread.thread.id), { actorId: human.actorId, displayName: 'Creator' });
  assert.deepEqual(listed.get(cli.ref.threadId), { actorId: human.actorId, displayName: 'Creator' });
  assert.deepEqual(listed.get(imThread.threadId), { actorId: f.creator!.actorId, displayName: 'Creator' });
  assert.equal(listed.get(anonymous.result.thread.id), undefined);
  assert.equal(listed.get(bot.result.thread.id), undefined);
  assert.equal(listed.get(f.threadId), undefined);
  assert.ok(data.every(row => row.creator === null), 'display names never become employee login names');
  f.actors.unbindHuman(human, principal);
  assert.equal(authorization.isCurrent(), true);
  assert.equal(authorization.submissionContext.executionBinding?.isCurrent(), false);
  f.actors.bindHuman(human, { ...principal, displayName: 'Creator', expiresAt });
  assert.equal(authorization.submissionContext.executionBinding?.isCurrent(), false, 're-linking does not revive old evidence');
  const afterRelink = await ssh.requestRaw<{ ref: { threadId: string } | null }>('opencraft/collaboration', {
    action: 'create', serverId: f.service.execution.serverId, cwd: f.root, content: 'Create after relinking', operationKey: 'ssh-cli-after-relink',
  });
  assert.ok(afterRelink.ref);
  const afterRelinkRow = readFirstSubmission.get(afterRelink.ref.threadId);
  assert.ok(afterRelinkRow);
  const afterRelinkSubmission = executionSubmissionFromRow(afterRelinkRow);
  assert.equal(afterRelinkSubmission.ownership, 'human');
  assert.equal(afterRelinkSubmission.human?.actorId, human.actorId);
  assert.equal(afterRelinkSubmission.principal, null, 'the already connected SSH client carries no stale binding');
});

test('real AppHost lane dispatches once, waits behind a busy Turn, and fences revocation before queue claim', async t => {
  const f = await fixture(t), first = f.send('queue');
  await f.settle(first.requestId!, 'injected');
  const queued = f.send('queue'); await f.service.pump();
  assert.equal(f.service.getRequest(f.context, queued.requestId!).state, 'queued');
  f.actors.setGrant(f.a.id, f.b.id, 'execution.queue', false, 'operator');
  await f.rpc('test/completeTurn', { threadId: f.threadId });
  await f.settle(queued.requestId!, 'rejected');
  const items = (await f.rpc('thread/items/list', { threadId: f.threadId })).result.data;
  assert.equal(items.length, 1); assert.equal(items[0].item.clientId, 'actor-input:' + first.requestId);
});

test('real steer is exact-Turn input; stale Turn is rejected and never auto-starts later', async t => {
  const f = await fixture(t);
  const initial = await f.rpc('turn/start', { threadId: f.threadId, input: [{ type: 'text', text: 'initial' }] });
  const turnId = initial.result.turn.id;
  const good = f.send('steer', turnId); await f.settle(good.requestId!, 'injected');
  const bad = f.send('steer', 'ended-turn'); await f.settle(bad.requestId!, 'rejected');
  await f.rpc('test/completeTurn', { threadId: f.threadId });
  const queued = f.send('queue'); await f.settle(queued.requestId!, 'injected');
  const items = (await f.rpc('thread/items/list', { threadId: f.threadId })).result.data;
  assert.equal(items.filter((i: any) => i.item.clientId === 'actor-input:' + good.requestId).length, 1);
  assert.equal(items.some((i: any) => i.item.clientId === 'actor-input:' + bad.requestId), false);
});

test('wire fields cannot forge trusted Actor queue admission or mutate a managed input', async t => {
  const f = await fixture(t);
  await f.rpc('turn/start', { threadId: f.threadId, input: [] });
  const sent = f.send('queue'); await f.service.pump();
  const queueId = f.service.getRequest(f.context, sent.requestId!).queue_id;
  for (const method of ['thread/queue/delete', 'thread/queue/update', 'thread/queue/start', 'thread/queue/steer']) {
    const reply = await f.rpc(method, { threadId: f.threadId, queuedSubmissionId: queueId, input: [], expectedTurnId: 'turn-1' }, sent.requestId!, true);
    assert.equal(reply.error.code, -32600, method);
  }
  assert.equal((await f.rpc('thread/queue/collaborationReceipt', { threadId: f.threadId }, sent.requestId!, true)).error.code, -32600);
  assert.equal((await f.rpc('thread/start',{__opencraftOrchestrationOperation:'forged',__opencraftOrchestrationSourceThreadId:f.threadId,__opencraftOrchestrationIncarnation:'forged'})).error.code,403);
  assert.ok((await f.rpc('thread/queue/add', { threadId: f.threadId, clientUserMessageId: 'actor-input:forged', input: [] }, 'forged', true)).error);
  assert.ok((await f.rpc('turn/start', { threadId: f.threadId, clientUserMessageId: 'actor-input:forged', input: [] })).error);
  await f.service.cancel(f.context, sent.requestId!, () => {});
  assert.equal(f.service.getRequest(f.context, sent.requestId!).state, 'cancelled');
});

test('the owner’s CLI and scheduled prompts reach Codex as user input and produce a reply', async t => {
  const f = await fixture(t, { managedHuman: true });
  const actor = f.creator!;
  const ref = { serverId: 'fixture', threadId: f.threadId };
  const gateway = await createSshNativeRpcGateway(f.host, { submissionContext: { sender: null, actorContext: actor } });
  const client = new CollaborationClient(new WebSocketTransport({
    url: 'ws://127.0.0.1/rpc',
    createSocket: url => new WebSocket(url, { createConnection: () => gateway.connect() }),
  }));
  t.after(async () => { await client.close(); await gateway.close(); });
  await client.connect();

  const finish = async (requestId: string, author = actor) => {
    const deadline = Date.now() + 5_000;
    let receipt = f.service.getRequest(author, requestId);
    while (receipt.state !== 'injected' && Date.now() < deadline) {
      await f.service.pump();
      await new Promise(resolve => setTimeout(resolve, 10));
      receipt = f.service.getRequest(author, requestId);
    }
    assert.equal(receipt.state, 'injected', JSON.stringify(receipt));
    const inputId = 'actor-input:' + requestId;
    const sent = (await f.rpc('test/readAcceptedInputs')).result.data.find((row: any) => row.params.clientUserMessageId === inputId);
    assert.ok(sent);
    await f.rpc('test/completeTurn', { threadId: ref.threadId, replyToInput: inputId });
    const { thread } = (await f.rpc('thread/read', { threadId: ref.threadId, includeTurns: true })).result;
    const turn = thread.turns.find((row: any) => row.id === receipt.turn_id);
    assert.equal(turn.status, 'completed');
    return { method: sent.method, text: sent.params.input[0].text, reply: turn.items.find((item: any) => item.type === 'agentMessage')?.text };
  };
  const send = (content: string, execution: { mode: 'queue' } | { mode: 'steer'; expectedTurnId: string }) =>
    sendMessage(client, ref, { content, operationKey: content, generated: false, timeoutMs: null, execution },
      { instanceId: 'fixture', actorId: actor.actorId, recordsDirectory: f.root });

  const queued = await send('Reply to the queued prompt', { mode: 'queue' });
  assert.deepEqual(await finish(queued.requestId), {
    method: 'turn/start', text: 'Reply to the queued prompt', reply: 'Fixture replied: Reply to the queued prompt',
  });
  const active = (await f.rpc('turn/start', { threadId: ref.threadId, input: [] })).result.turn;
  const steered = await send('Reply to the steering prompt', { mode: 'steer', expectedTurnId: active.id });
  assert.deepEqual(await finish(steered.requestId), {
    method: 'turn/steer', text: 'Reply to the steering prompt', reply: 'Fixture replied: Reply to the steering prompt',
  });

  const ledger = new AutomationLedger(f.storage!.database, Date.now());
  const caller = { context: actor };
  const grant = ledger.grantCommand(caller, 'create', { serverId: ref.serverId, projectId: 'fixture-project',
    target: { kind: 'cron', threadId: ref.threadId, environment: 'local-codex', prompt: 'Reply to the scheduled prompt' },
    permissionProfile: 'read-only', permissionSnapshot: 'fixture' }, 'cron-grant') as AutomationGrant;
  const automation = ledger.command(caller, 'create', { grantId: grant.id,
    schedule: { kind: 'cron', expression: '* * * * *', timezone: 'UTC' } }, 'cron-definition') as Automation;
  const { run } = ledger.claim(automation.id, automation.revision, 'scheduled-occurrence');
  const delegation = ledger.delegation(run.key, ref.threadId);
  const scheduled = ledger.enqueue(run.key, delegation.id, ref.threadId);
  const live = ledger.projection();
  f.service.automationAuthorityAllowed = id => live.some(value => value.authorityId === id && value.valid);
  assert.deepEqual(await finish(scheduled.requestId), {
    method: 'turn/start', text: 'Reply to the scheduled prompt', reply: 'Fixture replied: Reply to the scheduled prompt',
  });

  const guest = f.actors.resolveHuman({ provider: 'local', subject: 'guest', displayName: 'Creator', expiresAt: actor.expiresAt })!;
  for (const action of ['message.send', 'execution.queue', 'execution.delegate'])
    f.actors.setGrant(guest.actorId, encodeConversationRef(ref), action, true, 'operator');
  const thirdParty = f.service.sendConversation(guest, { reference: ref, content: 'Third-party prompt', idempotencyKey: 'third-party' });
  const incoming = await finish(thirdParty.requestId!, guest);
  assert.match(incoming.text, /External message .* do not automatically reply or forward/);
  assert.equal(incoming.reply, undefined);

  const im = createImExecution({ actors: f.actors, collaboration: f.service, getAppHost: () => f.host });
  const group = await im.submit(im.human(actor.actorId), ref, 'group-event', 'Group prompt', 'group');
  const groupInput = await finish(group!);
  assert.match(groupInput.text, /External message .* do not automatically reply or forward/);
  assert.equal(groupInput.reply, undefined);
  const direct = await im.submit(im.human(actor.actorId), ref, 'direct-event', 'Direct IM prompt', 'direct');
  assert.deepEqual(await finish(direct!), {
    method: 'turn/start', text: 'Direct IM prompt', reply: 'Fixture replied: Direct IM prompt',
  });
});

test('actual Headless bundle persists authenticated messages, binds execution and recovers request status', { timeout: 30_000 }, async t => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const { buildHeadlessBundle } = await import("../../scripts/packaging/package-headless-linux.mjs");
  const runtime = new URL("../../.runtime/", import.meta.url).pathname; await mkdir(runtime, { recursive: true });
  const root = await mkdtemp(join(runtime, 'actor-collaboration-artifact-'));
  let app: any;
  t.after(async () => { await app?.close(); await rm(root, { recursive: true, force: true }); });
  const bundle = join(root, 'server.mjs'); await buildHeadlessBundle(bundle);
  const { startHeadlessServer } = await import(pathToFileURL(bundle).href);
  const webRoot = join(root, 'web'), dataDirectory = join(root, 'data'); await mkdir(webRoot);
  await writeFile(join(webRoot, 'index.html'), '<!doctype html><title>Actor fixture</title>');
  await writeFile(join(webRoot, 'version.json'), JSON.stringify({ schemaVersion: 1, buildId: 'actor-loop-test', headlessServer: true, headlessHostId: 'opencraft-server' }));
  const wrapper = join(root, 'codex');
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  // The built-in MCP refreshes the native configuration on a retained thread.
  // Let this fixture retire its idle runtime when the last subscription leaves.
  await writeFile(wrapper, '#!/bin/sh\nOPENCRAFT_TEST_UNLOAD_ON_UNSUBSCRIBE=1 exec ' + quote(process.execPath) + ' ' + quote(new URL("../fixtures/fake-codex-stdio-appserver.mjs", import.meta.url).pathname) + '\n', { mode: 0o700 });
  const store = new ActorStore(join(dataDirectory, 'actors.sqlite'));
  const a = store.createSession('A', 'operator'), b = store.createSession('B', 'operator');
  const ca = store.issueCredential(a.id, Date.now() + 60_000, 'operator'), cb = store.issueCredential(b.id, Date.now() + 60_000, 'operator');
  for (const action of ['message.send', 'execution.queue']) store.setGrant(a.id, b.id, action, true, 'operator');
  const seed = new Collaboration(join(dataDirectory, 'actor-collaboration.sqlite'), store, { hostId: "local-codex", validate: async () => {}, receipt: async () => null, add: async () => { throw new Error('not used'); }, steer: async () => {}, cancel: async () => false });
  await seed.bind(b.id, 'durable-thread', 0, () => {}); await seed.close(); store.close();
  const options = { root, webRoot, dataDirectory, port: 0, codexExecutable: wrapper, runtimeDirectory: root,
    startAgentHost: async () => ({ websocketUrl: 'ws://127.0.0.1:9/rpc', async close() {} }) };
  app = await startHeadlessServer(options);
  const call = async (path: string, token?: string, body?: any) => fetch(app.url + '/__opencraft_actors/collaboration/' + path, { headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  assert.equal((await call('inbox')).status, 401);
  const sentResponse = await call('messages', ca.token, { targetActorId: b.id, content: 'review from another Session', idempotencyKey: 'one', execution: { mode: 'queue' } });
  assert.equal(sentResponse.status, 200); const sent = await sentResponse.json() as any;
  let request: any;
  for (let i = 0; i < 100; i++) { request = (await (await call('requests?id=' + sent.requestId, ca.token)).json() as any).request; if (request.state === 'injected') break; await new Promise(resolve => setTimeout(resolve, 30)); }
  assert.equal(request.state, 'injected');
  assert.equal((await (await call('inbox', cb.token)).json() as any).messages[0].author_id, a.id);
  const health = await (await fetch(app.url + '/__opencraft_health')).json() as any; assert.equal(health.ok, true);
  const pending = await (await call('messages', ca.token, { targetActorId: b.id, content: 'after current task', idempotencyKey: 'two', execution: { mode: 'queue' } })).json() as any;
  const queuedDeadline = Date.now() + 5_000;
  do {
    request = (await (await call('requests?id=' + pending.requestId, ca.token)).json() as any).request;
    if (request.state === 'queued') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  } while (Date.now() < queuedDeadline);
  assert.equal(request.state, 'queued');
  await app.close(); app = await startHeadlessServer(options);
  assert.equal((await (await call('requests?id=' + sent.requestId, ca.token)).json() as any).request.state, 'injected');
  for (let i = 0; i < 100; i++) { request = (await (await call('requests?id=' + pending.requestId, ca.token)).json() as any).request; if (request.state === 'injected') break; await new Promise(resolve => setTimeout(resolve, 30)); }
  assert.equal(request.state, 'injected', 'pending queue survives graceful shutdown and restarts with the same claim');
  assert.equal((await (await call('inbox', cb.token)).json() as any).messages.length, 2);
  const replay = await (await call('messages', ca.token, { targetActorId: b.id, content: 'review from another Session', idempotencyKey: 'one', execution: { mode: 'queue' } })).json() as any;
  assert.equal(replay.replayed, true); assert.equal(replay.requestId, sent.requestId);
});


test('conversation tools execute in the server after the source viewer disconnects, with native history and the real target Host queue',async t=>{
  const f=await fixture(t);
  const human=f.actors.resolveHuman({provider:'local',subject:'source-user',displayName:'User',expiresAt:Date.now()+60000})!;
  const reference={serverId:'fixture',threadId:'fixture-fork-1'};
  await f.rpc('thread/fork',{threadId:f.threadId});
  await f.rpc('test/setHistory',{threadId:reference.threadId,turns:[{id:'saved',items:[{type:'agentMessage',id:'answer',text:'Verified target history'}]}]});
  const started=await f.rpc('turn/start',{threadId:f.threadId,input:[{type:'text',text:'inspect target opencraft://conversation/v1/fixture/fixture-fork-1'}],clientUserMessageId:'source-input'},undefined,false,human);
  const turnId=started.result.turn.id;
  const initial=(await f.rpc('test/readAcceptedInputs')).result.data.find((r:any)=>r.params.clientUserMessageId==='source-input');
  assert.equal(initial.params.additionalContext['opencraft.conversations'].kind,'untrusted');
  assert.match(initial.params.additionalContext['opencraft.conversations'].value,/Verified target history/);
  const encoded='opencraft://conversation/v1/fixture/fixture-fork-1';
  await f.rpc('test/emitTool',{threadId:f.threadId,turnId,tool:'read_thread',arguments:{reference:encoded}});
  const waitResult=async(count:number)=>{for(let i=0;i<100;i++){const r=await f.rpc('test/readToolResults');if(r.result.data.length>=count)return r.result.data;await new Promise(r=>setTimeout(r,10));}throw Error('tool result timeout');};
  const reads=await waitResult(1);assert.equal(reads[0].result.success,true);assert.match(reads[0].result.contentItems[0].text,/Verified target history/);
  // No logical viewer owns the following tool request. The same persistent delegation remains authoritative.
  await f.rpc('thread/unsubscribe',{threadId:f.threadId});
  await f.rpc('test/emitTool',{threadId:f.threadId,turnId,tool:'send_message_to_thread',arguments:{reference:encoded,message:'Review this change',idempotencyKey:'detached-send'}});
  const results=await waitResult(2);assert.equal(results[1].result.success,true);
  const receipt=JSON.parse(results[1].result.contentItems[0].text);
  for(let i=0;i<100 && f.service.getRequest(human,receipt.requestId).state!=='injected';i++){await f.service.pump();await new Promise(r=>setTimeout(r,10));}
  assert.equal(f.service.getRequest(human,receipt.requestId).state,'injected');
  const accepted=(await f.rpc('test/readAcceptedInputs')).result.data;
  assert.equal(accepted.filter((r:any)=>r.params.threadId===reference.threadId).length,1);
  const delivered=accepted.find((r:any)=>r.params.threadId===reference.threadId).params.input.map((p:any)=>p.text).join('\n');
  assert.match(delivered,/<opencraft_thread_message from="opencraft:\/\/conversation\/v1\/fixture\//);assert.match(delivered,/Review this change/);
  assert.equal((await f.rpc('opencraft/collaboration',{action:'reference',threadId:reference.threadId})).error.code,-32070);
  f.actors.setEnabled(human.actorId,false,'operator');
  await f.rpc('test/emitTool',{threadId:f.threadId,turnId,tool:'read_thread',arguments:{reference:encoded}});
  assert.equal((await waitResult(3))[2].result.success,false);
});

test('authenticated queue delete cancels managed delivery through collaboration and projects actual permissions', async t => {
  const f = await fixture(t);
  await f.rpc('turn/start', { threadId: f.threadId, input: [] });
  const sent = f.send('queue'); await f.service.pump();
  const queueId = f.service.getRequest(f.context, sent.requestId!).queue_id;
  const listed = await f.rpc('thread/queue/list', { threadId: f.threadId }, undefined, false, f.context);
  const item = listed.result.data.find((row: any) => row.id === queueId);
  assert.deepEqual(item.actions, { edit: false, delete: true, start: false, reorder: false });
  const receiver = f.actors.issueCredential(f.b.id, Date.now() + 60_000, 'operator');
  const receiverContext = f.actors.authenticateSession(receiver.token)!;
  const receiverList = await f.rpc('thread/queue/list', { threadId: f.threadId }, undefined, false, receiverContext);
  assert.equal(receiverList.result.data.find((row: any) => row.id === queueId).actions.delete, false);
  const denied = await f.rpc('thread/queue/delete', { threadId: f.threadId, queuedSubmissionId: queueId }, undefined, false, receiverContext);
  assert.ok(denied.error, 'receiving a message does not grant cancellation');
  assert.notEqual(f.service.getRequest(f.context, sent.requestId!).state, 'cancelled');
  const result = await f.rpc('thread/queue/delete', { threadId: f.threadId, queuedSubmissionId: queueId }, undefined, false, f.context);
  assert.equal(result.result?.deleted, true, JSON.stringify(result));
  assert.equal(f.service.getRequest(f.context, sent.requestId!).state, 'cancelled');
  assert.equal((await f.rpc('thread/queue/list', { threadId: f.threadId })).result.data.length, 0);
});

test('Human receiving a message in a shared conversation cancels through the real queue lane on a credential-owned Thread', async t => {
  const f=await fixture(t, { useExecutionEnvironment: true });
  const sender=f.actors.resolveHuman({provider:'local',subject:'sender-human',displayName:'Sender',expiresAt:Date.now()+60000})!;
  const receiver=f.actors.resolveHuman({provider:'local',subject:'receiver-human',displayName:'Receiver',expiresAt:Date.now()+60000})!;
  assert.equal(f.executionEnvironment!.creator('local-codex', f.threadId)?.account, `actor:${f.creator!.actorId}`);
  const started = await f.rpc('turn/start', { threadId:f.threadId, input:[], clientUserMessageId:'initial' }, undefined, false, f.creator);
  assert.ok(started.result, JSON.stringify(started.error));
  const sent=f.service.sendConversation(sender,{reference:{serverId:'fixture',threadId:f.threadId},content:'incoming shared message',idempotencyKey:'shared-incoming'});
  await f.service.pump();
  const queueId=f.service.getRequest(sender,sent.requestId!).queue_id;
  const list=await f.rpc('thread/queue/list',{threadId:f.threadId},undefined,false,receiver);
  assert.equal(list.result.data.find((row:any)=>row.id===queueId).actions.delete,true);
  const deleted=await f.rpc('thread/queue/delete',{threadId:f.threadId,queuedSubmissionId:queueId},undefined,false,receiver);
  assert.equal(deleted.result?.deleted,true,JSON.stringify(deleted));
  assert.equal(f.service.getRequest(sender,sent.requestId!).state,'cancelled');
  assert.equal((await f.rpc('thread/queue/list',{threadId:f.threadId})).result.data.length,0);
  const ordinary = await f.rpc('thread/queue/add', {
    threadId: f.threadId, clientUserMessageId: 'ordinary', input: [{ type: 'text', text: 'ordinary' }],
  }, undefined, false, receiver);
  const ordinaryId = ordinary.result.queuedSubmission.id;
  const wrongRequest = await f.rpc('thread/queue/delete', {
    threadId: f.threadId, queuedSubmissionId: ordinaryId,
  }, sent.requestId!);
  assert.equal(wrongRequest.error?.code, -32600);
  assert.equal((await f.rpc('thread/queue/list', { threadId: f.threadId })).result.data[0]?.id, ordinaryId);
});

test('Headless SSH gateway archives through the Host and restores list, metadata and delivery', async t => {
  let checksUntilTransfer = 0;
  const serverId = 'server:fixture:codex';
  const f = await fixture(t, { archive: true, readArchiveOwner: async () => {
    if (!checksUntilTransfer || --checksUntilTransfer > 0) return null;
    return { serverId, ownerActorId: 'new-owner' };
  } });
  const actor = f.actors.resolveHuman({
    provider: 'local', subject: 'employee', displayName: 'Employee', expiresAt: Date.now() + 60_000,
  })!;
  const gateway = await createSshNativeRpcGateway(f.host, { submissionContext: { sender: null, actorContext: actor } });
  const client = new CollaborationClient(new WebSocketTransport({
    url: 'ws://127.0.0.1/rpc',
    createSocket: url => new WebSocket(url, { createConnection: () => gateway.connect() }),
  }));
  try {
    await client.connect();
    const ref = { serverId, threadId: f.threadId };
    const { servers } = await client.servers();
    assert.deepEqual(servers.map(server => [server.engine, server.capabilities.archive, server.capabilities.unarchive]),
      [['codex', true, true], ['pi', false, false]]);
    const active = async () => (await client.discover(ref.serverId)).conversations.map(row => row.ref);
    assert.deepEqual(await active(), [ref]);
    assert.deepEqual(await client.setArchived(ref, 'archive'), { ref, archived: true });
    assert.deepEqual(await active(), []);
    assert.equal((await client.metadata(ref)).archived, true);
    await assert.rejects(client.setArchived(ref, 'archive'), { data: { status: 409, code: 'archive_state_conflict' } });
    const pi = { serverId: 'server:fixture:pi', threadId: 'pi_fixture' };
    await assert.rejects(client.setArchived(pi, 'archive'), { data: { status: 409, code: 'unsupported_capability' } });
    await assert.rejects(client.setArchived(pi, 'unarchive'), { data: { status: 409, code: 'unsupported_capability' } });
    assert.deepEqual(await client.setArchived(ref, 'unarchive'), { ref, archived: false });
    await assert.rejects(client.setArchived(ref, 'unarchive'), { data: { status: 409, code: 'archive_state_conflict' } });
    assert.deepEqual(await active(), [ref]);
    assert.equal((await client.metadata(ref)).archived, false);
    checksUntilTransfer = 2;
    await assert.rejects(client.setArchived(ref, 'archive'), { data: { status: 403, code: 'conversation_action_denied' } });
    assert.equal(checksUntilTransfer, 0, 'the Host refreshed ownership immediately before the write');
    assert.deepEqual(await active(), [ref]);
    assert.deepEqual(f.archiveStates, ['archived', 'active']);

    let finalChecks = 0;
    const execution = createRoutedConversationExecution(() => f.host, { machineId: 'fixture', engines: [] });
    await assert.rejects(execution.setArchived!(ref, 'archive', {
      sender: null,
      resourceOwner: {
        id: actor.actorId,
        assertCurrent() {},
        async authorizeWrite() {
          return () => {
            finalChecks++;
            throw Object.assign(Error('Conversation action denied'), { code: 'conversation_action_denied', status: 403 });
          };
        },
      },
    }), { code: 'conversation_action_denied', status: 403 });
    assert.equal(finalChecks, 1);
    assert.deepEqual(await active(), [ref]);

    await f.rpc('test/setMetadata', { threadId: f.threadId, metadata: { archiveOutcomeUnknown: true } });
    await assert.rejects(client.setArchived(ref, 'archive'), { data: { status: 503, code: 'archive_outcome_unknown' } });
    assert.deepEqual(f.archiveStates, ['archived', 'active']);
    const sent = await client.send(ref, 'check restored delivery', 'after-archive', { mode: 'queue' });
    const deadline = Date.now() + 5_000;
    let state: string;
    do {
      await f.service.pump();
      state = (await client.delivery(ref, sent.requestId)).deliveryState;
      if (state === 'injected') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
    assert.equal(state, 'injected');
  } finally {
    await client.close();
    await gateway.close();
  }
});
