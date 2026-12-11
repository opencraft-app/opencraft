import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveFetchHttpExchange } from '@opencraft/http-exchange/fetch';
import { openServerDatabase, SERVER_MIGRATIONS } from '../../packages/storage-node/src/server/index';
import { openManagedDatabase } from '../../packages/sqlite-node/src/index';
import { ActorStore } from '../../packages/access-control/src/actors';
import { OrchestrationRuntimeWorker } from '../../packages/access-control/src/orchestration-runtime-store';
import { ProjectAutomations, type AutomationExecution, type AutomationStorage } from '../../packages/access-control/src/automation-runtime';
import { automationOccurrence, automationRunKey, importedRunKey, parseAutomationSchedule, type Automation, type AutomationRun } from '../../packages/access-control/src/automation';
import type { AutomationDelivery } from '../../packages/access-control/src/automation-ledger';
import { writeImportedAutomations } from '../../packages/access-control/src/automation-import';
import { AppHostServer } from '@opencraft/app-host-server';
import { LOGICAL_CLIENT_FIELD } from '@opencraft/app-host-protocol';
import { createThreadOrchestrationExecution } from '@opencraft/access-control/thread-orchestration-execution';
import { THREAD_PARTICIPANTS_LIST, type ThreadParticipants } from '@opencraft/plugin-thread-participants/contract';
import { createThreadParticipantsMetadata } from '@opencraft/plugin-thread-participants/server';
import { AppServerIdentityOverlay } from '../../apps/opencraft-daemon/src/appserver-identity-overlay';
import { callConversationHost } from '../../apps/headless-server/src/conversation-execution.mjs';

const instant=Date.parse('2026-11-10T12:00:00Z');
const target={kind:'cron',threadId:'thread',environment:'host',prompt:'Say OK'};
async function fixture(t:any, execution?:Partial<AutomationExecution>, storage=(worker:OrchestrationRuntimeWorker):AutomationStorage=>worker) {
  const root=await mkdtemp(join(tmpdir(),'oc-project-automation-'));
  const owner=await openServerDatabase(root),actors=new ActorStore(owner);
  let now=instant;
  // ActorStore checks expiry against the wall clock; keep the fixture valid after the fake instant.
  const context=actors.resolveHuman({provider:'local',subject:'automation-owner',displayName:'Owner',expiresAt:Math.max(Date.now(),instant)+86_400_000})!;
  let worker=new OrchestrationRuntimeWorker(join(root,'opencraft-server.sqlite'));await worker.start();
  let calls=0;
  const port:AutomationExecution={async validate(){return 'permission-snapshot';},async dispatch(){calls++;return {state:'completed'};},async inspect(){return {state:'running'};},...execution};
  let service=new ProjectAutomations(storage(worker),port,()=>now);await service.start();
  const caller={context};
  const grant=await service.grant(caller,'create',{serverId:'server',projectId:'project',target,permissionProfile:'read-only'},'grant-one') as any;
  const create=async(schedule:any={kind:'cron',expression:'* * * * *',timezone:'UTC'},key='create-one')=>service.command(caller,'create',{grantId:grant.id,schedule},key) as Promise<any>;
  t.after(async()=>{await service.close();await worker.close();actors.close();await owner.close();await rm(root,{recursive:true,force:true});});
  return {owner,actors,context,caller,grant,create,get service(){return service;},get worker(){return worker;},calls:()=>calls,advance(ms:number){now+=ms;},now:()=>now,
    async flush(){
      for(let attempt=0;attempt<500;attempt++){
        const pending=owner.database.prepare("SELECT count(*) AS n FROM automation_runs WHERE state='admitted'").get()!;
        if(pending.n===0)return;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.fail('Automation dispatch did not settle its admission');
    },
    async restart(){await service.close();await worker.close();worker=new OrchestrationRuntimeWorker(join(root,'opencraft-server.sqlite'));await worker.start();service=new ProjectAutomations(storage(worker),port,()=>now);await service.start();},
  };
}

test('cron timezone and DST use a fake UTC clock, skip gaps and second folds',()=>{
  const cron=(expression:string,timezone:string)=>parseAutomationSchedule({kind:'cron',expression,timezone});
  assert.equal(automationOccurrence(cron('30 2 * * *','America/New_York'),Date.parse('2026-03-08T07:30:00Z')),null);
  assert.equal(automationOccurrence(cron('30 1 * * *','America/New_York'),Date.parse('2026-11-01T05:30:00Z')),'utc-'+Date.parse('2026-11-01T05:30:00Z'));
  assert.equal(automationOccurrence(cron('30 1 * * *','America/New_York'),Date.parse('2026-11-01T06:30:00Z')),null);
  assert.equal(automationOccurrence(cron('0 20 * * *','Asia/Shanghai'),instant),'utc-'+instant);
  assert.equal(automationOccurrence({kind:'once',at:instant},instant+60_000),null);
  assert.throws(()=>cron('61 * * * *','UTC'));
  assert.throws(()=>cron('* * * * *','invalid-zone'));
});

test('durable occurrence executes once across duplicate tick and restart; mutation conflict and pagination',async t=>{
  const f=await fixture(t),automation=await f.create();
  await f.service.tick();await f.flush();await f.service.tick();await f.flush();assert.equal(f.calls(),1);
  await f.restart();await f.service.tick();await f.flush();assert.equal(f.calls(),1);
  const view=await f.service.command(f.caller,'runs',{id:automation.id}) as any;
  assert.equal(view.items.length,1);assert.equal(view.items[0].state,'completed');
  await assert.rejects(f.create({kind:'cron',expression:'0 0 * * *',timezone:'UTC'}),{code:'automation_idempotency_conflict'});
  await f.create(undefined,'create-two');
  const page=await f.service.command(f.caller,'list',{projectId:'project',limit:1}) as any;
  assert.equal(page.items.length,1);assert.ok(page.nextCursor);
  const next=await f.service.command(f.caller,'list',{projectId:'project',limit:1,cursor:page.nextCursor}) as any;
  assert.equal(next.items.length,1);assert.notEqual(next.items[0].id,page.items[0].id);assert.equal(next.nextCursor,null);
});

test('maintenance pauses run admission and preserves pre-existing pauses', async t => {
  const f = await fixture(t);
  const active = await f.create();
  const paused = await f.create(undefined, 'create-paused');
  await f.service.command(f.caller, 'pause', { id: paused.id }, 'pause-one');
  await f.service.setMaintenancePaused(true);
  await f.service.tick();
  await f.flush();
  assert.equal(f.calls(), 0);
  await assert.rejects(f.service.command(f.caller, 'run', {
    id: active.id, occurrenceId: 'manual', runKey: automationRunKey(active.id, active.revision, 'manual'),
  }, 'manual-during-maintenance'), { code: 'site_maintenance' });
  await f.service.setMaintenancePaused(false);
  f.advance(60_000);
  await f.service.tick();
  await f.flush();
  assert.equal(f.calls(), 1);
  const { items } = await f.service.command(f.caller, 'runs', { id: paused.id }) as { items: unknown[] };
  assert.equal(items.length, 0);
});

test('the authorized release automation can run now while ordinary work is paused', async t => {
  let probeId: string | undefined;
  const f = await fixture(t, { allowsMaintenanceProbe: automation => automation.id === probeId });
  await f.service.setMaintenancePaused(true);
  const probe = await f.create();
  probeId = probe.id;
  const occurrenceId = 'release-smoke';
  const result = await f.service.command(f.caller, 'run', {
    id: probe.id, occurrenceId, runKey: automationRunKey(probe.id, probe.revision, occurrenceId),
  }, 'authorized-release-probe');
  assert.ok(result);
  await f.flush();
  assert.equal(f.calls(), 1);
  const ordinary = await f.create(undefined, 'ordinary-during-release');
  const ordinaryOccurrence = 'employee-run';
  await assert.rejects(f.service.command(f.caller, 'run', {
    id: ordinary.id, occurrenceId: ordinaryOccurrence,
    runKey: automationRunKey(ordinary.id, ordinary.revision, ordinaryOccurrence),
  }, 'ordinary-run'), { code: 'site_maintenance' });
  await f.flush();
  assert.equal(f.calls(), 1);
});

test('three consecutive definite failures pause; unknown immediately fences following ticks',async t=>{
  const f=await fixture(t,{async dispatch(){return {state:'failed'};}}),automation=await f.create();
  for(let n=0;n<3;n++){await f.service.tick();await f.flush();f.advance(60_000);}
  const show=await f.service.command(f.caller,'show',{id:automation.id}) as any;
  assert.equal(show.enabled,false);
  const runs=await f.service.command(f.caller,'runs',{id:automation.id}) as any;
  assert.equal(runs.items.length,3);assert.ok(runs.items.every((run:any)=>run.state==='failed'));
  const g=await fixture(t,{async dispatch(){return {state:'unknown'};}}),other=await g.create();
  await g.service.tick();await g.flush();g.advance(60_000);await g.service.tick();await g.flush();
  const unknown=await g.service.command(g.caller,'runs',{id:other.id}) as any;
  assert.deepEqual(unknown.items.map((run:any)=>run.state),['unknown','skipped']);
  assert.equal(unknown.items[1].result.reason,'reconciliation_required');
});

test('a tick requested while a sweep runs gets its own sweep after the clock advanced',async t=>{
  // Force the interleaving behind the intermittent CI failure: the Server timer's
  // sweep has read the clock and is waiting on the Worker when the clock moves
  // to the next minute and tick() is called again.
  let hold:Promise<void>|undefined,entered=()=>{};
  const g=await fixture(t,{async dispatch(){return {state:'unknown'};}},worker=>({
    async automation(operation,input,now){if(operation==='eligible'&&hold){const gate=hold;hold=undefined;entered();await gate;}return worker.automation(operation,input,now);},
  }));
  const automation=await g.create();
  await g.service.tick();await g.flush();
  let release=()=>{};hold=new Promise<void>(resolve=>{release=resolve;});
  const reached=new Promise<void>(resolve=>{entered=resolve;});
  const stale=g.service.tick();await reached;
  g.advance(60_000);const current=g.service.tick();
  release();await stale;await current;await g.flush();
  const runs=await g.service.command(g.caller,'runs',{id:automation.id}) as any;
  assert.deepEqual(runs.items.map((run:any)=>run.state),['unknown','skipped']);
  assert.equal(runs.items[1].occurrenceId,'utc-'+(instant+60_000));
  assert.equal(runs.items[1].result.reason,'reconciliation_required');
});

test('confirmed review preserves the uncertain receipt and resumes at a future occurrence', async t => {
  let dispatches = 0;
  const f = await fixture(t, {
    async resolveExisting(serverId, target) {
      return { serverId, target: { ...target, environment: 'host' }, projectId: null,
        permissionProfile: 'read-only', permissionSnapshot: 'scope' };
    },
    async dispatch() { return { state: ++dispatches === 1 ? 'unknown' : 'completed' }; },
    async inspect() { return { state: 'unknown' }; },
  });
  const service = f.service;
  const task = await service.command(f.caller, 'create', {
    serverId: 'server', target: { kind: 'existing-conversation', threadId: 'thread', prompt: 'Check status' },
    schedule: { kind: 'cron', expression: '* * * * *', timezone: 'UTC' },
  }, 'reviewable') as { id: string };
  const scope = { id: task.id };
  const show = () => service.command(f.caller, 'show', scope) as Promise<{ enabled: boolean; reviewRunKey?: string }>;
  const runs = async () => (await service.command(f.caller, 'runs', scope) as {
    items: { key: string; occurrenceId: string; state: string; reviewedAt?: number }[];
  }).items;
  await service.tick();
  await f.flush();
  const [unknown] = await runs();
  assert.equal(unknown?.state, 'unknown');
  assert.equal((await show()).reviewRunKey, unknown.key);
  assert.equal((await show()).enabled, false);
  assert.deepEqual(await service.reconcile(f.caller, task.id), { items: [unknown] });
  await assert.rejects(service.command(f.caller, 'resume', scope, 'too-early'), { code: 'automation_reconciliation_required' });
  await assert.rejects(service.command(f.caller, 'review', { ...scope, runKey: 'different-run' }, 'bad-review'),
    { code: 'automation_review_conflict' });
  await service.command(f.caller, 'review', { ...scope, runKey: unknown.key }, 'review-unknown');
  assert.equal((await show()).enabled, false);
  assert.deepEqual(await runs(), [{ ...unknown, reviewedAt: f.now() }]);
  f.advance(60_001);
  await service.command(f.caller, 'resume', scope, 'resume-future');
  await service.tick();
  assert.equal(dispatches, 1, 'resuming must skip the already-started minute');
  f.advance(60_000);
  await service.tick();
  await f.flush();
  assert.equal(dispatches, 2);
  assert.deepEqual((await runs()).map(run => [run.occurrenceId, run.state]),
    [[unknown.occurrenceId, 'unknown'], ['utc-' + (instant + 120_000), 'completed']]);
});

test('an imported plan ends at the original window without admitting an expired occurrence', async t => {
  const f = await fixture(t);
  function imported(id: string, nextRunAt: number, endAt: number): Automation {
    return {
      id, serverId: 'server', projectId: null, creatorActorId: f.context.actorId, grantId: '', revision: 1, enabled: false,
      blockedReason: 'authorization_required', permissionProfile: '', concurrencyPolicy: 'skip',
      failurePolicy: { consecutiveFailures: 3 }, createdAt: f.now(),
      target: { kind: 'existing-conversation', threadId: 'thread', prompt: 'Imported prompt', environment: 'host' },
      legacy: { scheduleId: id, status: 'active', createdBy: null, permissions: null, skills: [] },
      schedule: { kind: 'imported', anchorAt: nextRunAt, nextRunAt, intervalMinutes: 1, calendar: null, timeZone: 'UTC',
        window: { startAt: null, endAt, weekdays: [0, 1, 2, 3, 4, 5, 6] } },
    };
  }
  const expired = imported('legacy-expired', f.now() - 1000, f.now());
  const expiresOnTick = imported('legacy-expires-at-tick', f.now() + 1000, f.now() + 2000);
  const blocked = imported('legacy-waiting-for-review', f.now() - 1000, f.now() + 2000);
  const paused = imported('legacy-paused-with-waiting-run', f.now() - 1000, f.now() + 2000);
  paused.legacy!.status = 'paused';
  const inFlight = imported('legacy-in-flight', f.now() + 1000, f.now() + 2000);
  const waiting = [expired, blocked, paused].map(task => {
    const occurrenceId = 'schedule:' + task.id + ':' + (f.now() - 1000);
    const key = importedRunKey(task.id, occurrenceId);
    task.reviewRunKey = key;
    return { key, occurrenceId, automationId: task.id, revision: task.revision, state: 'unknown' as const,
      at: f.now() - 1000, result: { legacy: { id: occurrenceId, state: 'waiting' } } };
  });
  writeImportedAutomations(f.owner.database, [expired, expiresOnTick, blocked, paused, inFlight], waiting);
  await f.restart();
  await f.service.tick();
  const show = (task: Automation) => f.service.command(f.caller, 'show', { id: task.id }) as Promise<Automation>;
  const ended = await show(expired);
  assert.equal(ended.enabled, false);
  assert.equal(ended.legacy?.status, 'completed');
  assert.equal(ended.reviewRunKey, undefined);
  const pending = await show(expiresOnTick);
  assert.equal(pending.enabled, true);
  const onReview = await show(blocked);
  assert.equal(onReview.enabled, false);
  assert.equal(onReview.reviewRunKey, waiting[1].key);
  const armed = await show(inFlight);
  f.advance(1000);
  const { run, fresh } = await f.worker.automation('claim', {
    id: armed.id, revision: armed.revision, occurrenceId: 'schedule:' + armed.id + ':' + f.now(),
  }, f.now());
  assert.equal(fresh, true);
  assert.equal(run.state, 'admitted');

  f.advance(1000);
  await assert.rejects(f.worker.automation('claim', {
    id: pending.id, revision: pending.revision, occurrenceId: 'schedule:' + pending.id + ':' + (instant + 1000),
  }, f.now()), { code: 'automation_revision_conflict' });
  await f.service.tick();
  const running = await f.service.command(f.caller, 'show', { id: armed.id }) as Automation;
  assert.equal(running.legacy?.status, 'active');
  assert.equal(running.enabled, true);
  await f.worker.automation('settle', { key: run.key, state: 'running' }, f.now());
  await f.service.tick();
  assert.equal((await f.service.command(f.caller, 'show', { id: armed.id }) as Automation).enabled, true);
  const completion = await f.worker.automation('settle', { key: run.key, state: 'completed' }, f.now());
  assert.equal(completion.state, 'completed');
  assert.equal(completion.occurrenceId, run.occurrenceId);
  assert.equal((await f.service.command(f.caller, 'show', { id: armed.id }) as Automation).legacy?.status, 'completed');

  const closed = await f.service.command(f.caller, 'show', { id: pending.id }) as Automation;
  assert.equal(closed.enabled, false);
  assert.equal(closed.legacy?.status, 'completed');
  assert.equal(f.calls(), 0);
  assert.deepEqual(await f.service.command(f.caller, 'runs', { id: pending.id }), { items: [], effectiveRole: 'owner', nextCursor: null });
  for (const original of waiting) {
    const task = await f.service.command(f.caller, 'show', { id: original.automationId }) as Automation;
    assert.equal(task.legacy?.status, original.automationId === paused.id ? 'paused' : 'completed');
    assert.equal(task.reviewRunKey, undefined);
    const { items } = await f.service.command(f.caller, 'runs', { id: original.automationId }) as {
      items: { key: string; occurrenceId: string; state: string; result: unknown }[];
    };
    assert.equal(items.length, 1);
    assert.equal(items[0].key, original.key);
    assert.equal(items[0].occurrenceId, original.occurrenceId);
    assert.equal(items[0].state, 'failed');
    assert.deepEqual(items[0].result, { ...original.result, reason: 'schedule_window_ended' });
  }
});

test('running overlap is skipped; restart creates unknown without replay',async t=>{
  const f=await fixture(t,{async dispatch(){return {state:'running'};}}),automation=await f.create();
  await f.service.tick();await f.flush();f.advance(60_000);await f.service.tick();await f.flush();
  let runs=await f.service.command(f.caller,'runs',{id:automation.id}) as any;
  assert.deepEqual(runs.items.map((run:any)=>run.state),['running','skipped']);
  await f.restart();f.advance(60_000);await f.service.tick();await f.flush();
  runs=await f.service.command(f.caller,'runs',{id:automation.id}) as any;
  assert.deepEqual(runs.items.map((run:any)=>run.state),['unknown','skipped','skipped']);
});

test('grant revoke refuses trigger; manual occurrence requires full key and remains single',async t=>{
  const f=await fixture(t),automation=await f.create();
  await assert.rejects(f.service.command(f.caller,'run',{id:automation.id,occurrenceId:'manual-1'},'manual-key'),{code:'automation_run_key_required'});
  const args={id:automation.id,occurrenceId:'manual-1',runKey:automationRunKey(automation.id,1,'manual-1')};
  await f.service.command(f.caller,'run',args,'manual-key');await f.flush();
  await f.service.command(f.caller,'run',args,'manual-key');await f.flush();assert.equal(f.calls(),1);
  await f.service.grant(f.caller,'revoke',{id:f.grant.id},'revoke-key');
  f.advance(60_000);await f.service.tick();await f.flush();assert.equal(f.calls(),1);
  const runs=await f.service.command(f.caller,'runs',{id:automation.id}) as any;
  assert.ok(runs.items.some((run:any)=>run.result?.reason==='grant_revoked'));
});

test('automation delegation cannot create another automation and revocation invalidates descendant root',async t=>{
  const f=await fixture(t,{async dispatch(){return {state:'running'};}}),automation=await f.create();
  const claim=await f.worker.automation('claim',{id:automation.id,revision:1,occurrenceId:'manual-derive'},f.now());
  const delegation=await f.worker.automation('delegation',{key:claim.run.key,sourceThreadId:'thread'},f.now());
  await assert.rejects(f.service.command({context:f.context,authorityId:delegation.id},'create',{grantId:f.grant.id,schedule:automation.schedule},'recursive-key'),{code:'automation_recursive_creation_denied'});
  assert.equal((await f.service.checkDelegation(delegation.id)).valid,true);
  await f.service.grant(f.caller,'revoke',{id:f.grant.id},'revoke-key');
  assert.equal((await f.service.checkDelegation(delegation.id)).valid,false);
});

test('Server migration upgrades previous version with business data and rejects altered checksum',async t=>{
  const root=await mkdtemp(join(tmpdir(),'oc-automation-upgrade-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const path=join(root,'server.sqlite'),old=openManagedDatabase({path,migrations:SERVER_MIGRATIONS.slice(0,-1),legacyPolicy:'reject'});
  old.database.prepare("INSERT INTO thread_notes VALUES('server','thread',X'0102',1)").run();old.database.close();
  const upgraded=openManagedDatabase({path,migrations:SERVER_MIGRATIONS,legacyPolicy:'reject'});
  assert.equal(upgraded.database.prepare('SELECT count(*) AS n FROM thread_notes').get()!.n,1);
  assert.ok(upgraded.database.prepare("SELECT name FROM sqlite_master WHERE name='automation_runs'").get());
  upgraded.database.close();
  const changed=SERVER_MIGRATIONS.map((migration,index)=>index===SERVER_MIGRATIONS.length-1?{...migration,sql:migration.sql+'\n-- changed'}:migration);
  assert.throws(()=>openManagedDatabase({path,migrations:changed,legacyPolicy:'reject'}));
});

test('Host scripts execute once through the selected sandbox pool and retain bounded output',async t=>{
  const {BridgeHost,attachGateway}=await import('../../apps/agent-bridge-host/src/index');
  const {localTestBackend}=await import('./fixtures/local-backend');
  const root=await mkdtemp(join(tmpdir(),'oc-script-authority-'));
  const options={path:join(root,'host.sqlite'),policy:{id:'test',capacity:{cpuMillis:4000,memoryBytes:8*1024**3}},backend:localTestBackend(),automation:{hostId:'host',environment:'environment'}};
  let host=await BridgeHost.open(options);let gateway=await attachGateway(host,'x'.repeat(32));
  t.after(async()=>{await gateway.close();await host.close();await rm(root,{recursive:true,force:true});});
  const body={key:'automation:1:manual-1',hostId:'host',environment:'environment',permissionProfile:'sandbox-policy:test',cwd:root,
    argv:[process.execPath,'-e',"require('node:fs').appendFileSync('effect','one');process.stdout.write('OK');process.stderr.write('diagnostic')"]};
  const run=()=>fetch(gateway.url+'/script/run',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(32),'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await run()).status,200);
  let receipt:any;
  for(let attempt=0;attempt<100;attempt++){
    receipt=await host.scriptResult(body.key);if(receipt.state==='completed')break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(receipt.state,'completed');assert.equal(receipt.result.stdout,'OK');assert.equal(receipt.result.stderr,'diagnostic');assert.equal(receipt.result.exit.code,0);
  await gateway.close();await host.close();host=await BridgeHost.open({...options,backend:localTestBackend()});gateway=await attachGateway(host,'x'.repeat(32));
  assert.equal((await run()).status,200);
  const {readFile}=await import('node:fs/promises');assert.equal(await readFile(join(root,'effect'),'utf8'),'one');
  await assert.rejects(host.script({...body,argv:[process.execPath,'-e','process.exit(1)']}));
  await assert.rejects(host.script({...body,key:'automation:1:manual-2',environment:'foreign'}));
  const missing={...body,key:'automation:1:missing',argv:['/nonexistent-opencraft-script']};
  await host.script(missing);
  for(let n=0;n<100;n++){receipt=await host.scriptResult(missing.key);if(['completed','failed','unknown'].includes(receipt.state))break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(receipt.state,'failed');
});

test('legacy scripts can run again after temporary authorization or Host policy refusal', async t => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { createProjectAutomations } = await import('../../apps/headless-server/src/project-automations.mjs');
  const f = await fixture(t);
  await f.service.close();
  const setAccess = (enabled: boolean) =>
    f.actors.setGrant(f.context.actorId, f.actors.managementResource, 'actors.manage', enabled, f.context.actorId);
  setAccess(true);
  const target = { kind: 'script', hostId: 'host', environment: 'environment', cwd: tmpdir(), argv: ['script'] };
  let permissionProfile = 'sandbox-policy:current', dispatches = 0;
  const host = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/script/capabilities') {
      response.end(JSON.stringify({ hostId: target.hostId, environment: target.environment, permissionProfile }));
    } else if (request.url === '/script/run') {
      dispatches++;
      request.resume();
      response.end(JSON.stringify({ state: 'completed' }));
    } else response.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await once(host, 'listening');
  const url = 'http://127.0.0.1:' + (host.address() as import('node:net').AddressInfo).port;
  const { Collaboration } = await import('@opencraft/access-control/collaboration');
  const collaboration = new Collaboration(f.owner, f.actors, {
    serverId: 'server', hostId: 'host', async validate() {}, async receipt() { return null; },
    async add() { return null; }, async steer() {}, async cancel() { return false; },
  });
  const bridge = { url, token: 'fixture' };
  const storage: AutomationStorage = {
    automation(operation, input, now) {
      if (operation === 'command' && 'key' in input && input.key === 'access-revoked-before-script-write') setAccess(false);
      return f.worker.automation(operation, input, now);
    },
  };
  const runtime = createProjectAutomations(storage, {}, collaboration, bridge, bridge);
  t.after(async () => {
    await runtime.close();
    await collaboration.close();
    await new Promise<void>((resolve, reject) => host.close(error => error ? reject(error) : resolve()));
  });
  await t.test('story 9: the Editor role does not grant script create or edit', async () => {
    const editor = f.actors.resolveHuman({ provider: 'local', subject: 'script-editor', displayName: 'Editor', expiresAt: Date.now() + 60_000 })!;
    const schedule = { kind: 'cron', expression: '0 0 1 1 *', timezone: 'UTC' };
    const command = (context: typeof editor, command: string, args: object, idempotencyKey?: string) =>
      collaboration.command(context, { action: 'automation', command, arguments: args, idempotencyKey });
    const task = await command(f.context, 'create', { target, schedule }, 'managed-script') as Automation;
    assert.equal((await command(editor, 'show', { id: task.id }) as Automation).effectiveRole, 'editor');
    assert.equal((await command(editor, 'people', {}) as { canManageScripts: boolean }).canManageScripts, false);
    assert.equal((await command(f.context, 'people', {}) as { canManageScripts: boolean }).canManageScripts, true);
    await assert.rejects(command(editor, 'access.take-over', { id: task.id }, 'cannot-take-over-script'),
      { code: 'automation_resource_denied' });
    await assert.rejects(command(editor, 'create', { target, schedule }, 'cannot-create-script'), { code: 'automation_resource_denied' });
    await assert.rejects(command(editor, 'update', { id: task.id, revision: task.revision, schedule }, 'cannot-edit-script'),
      { code: 'automation_resource_denied' });
    await assert.rejects(command(f.context, 'create', { target, schedule }, 'access-revoked-before-script-write'),
      { code: 'automation_resource_denied' });
    setAccess(true);
  });
  const grant = await runtime.grant(f.caller, 'create', { serverId: 'server', projectId: 'project', target, permissionProfile }, 'legacy-grant') as { id: string };
  const task = await runtime.command(f.caller, 'create', {
    grantId: grant.id, schedule: { kind: 'cron', expression: '0 0 1 1 *', timezone: 'UTC' },
  }, 'legacy-script') as { id: string; revision: number };
  const run = async (occurrenceId: string) => {
    const runKey = automationRunKey(task.id, task.revision, occurrenceId);
    await runtime.command(f.caller, 'run', { id: task.id, occurrenceId, runKey }, occurrenceId);
    for (let attempt = 0; attempt < 100; attempt++) {
      const { items } = await runtime.command(f.caller, 'runs', { id: task.id }) as { items: { key: string; state: string; result?: { reason?: string } }[] };
      const row = items.find(item => item.key === runKey);
      if (row && ['completed', 'failed', 'unknown'].includes(row.state)) return row;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('The script occurrence did not settle');
  };
  setAccess(false);
  assert.equal((await run('without-access')).result?.reason, 'authorization_refused');
  setAccess(true);
  permissionProfile = 'sandbox-policy:different';
  assert.equal((await run('policy-changed')).result?.reason, 'authorization_refused');
  assert.equal(dispatches, 0);
  permissionProfile = 'sandbox-policy:current';
  assert.equal((await run('restored')).state, 'completed');
  assert.equal(dispatches, 1);
});

test('all automation CLI commands use the execution launcher, JSON, help, pagination and explicit mutation keys',async t=>{
  const {createServer}=await import('node:http');
  const {issueThreadCli}=await import('../../packages/session-capabilities/src/thread-cli-provider');
  const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');
  const exec=promisify(execFile),root=await mkdtemp(join(tmpdir(),'oc-automation-cli-')),requests:any[]=[];
  const server=createServer(async(request,response)=>{
    let body='';for await(const chunk of request)body+=chunk;
    requests.push(JSON.parse(body));response.setHeader('content-type','application/json');response.end(JSON.stringify({result:{items:[],nextCursor:'next-page'}}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address() as any;
  const launcher=await issueThreadCli(root,{serverId:'server',threadId:'thread',execution:{inputId:'input'}} as any,{url:`http://127.0.0.1:${address.port}/thread-cli`,token:'test'});
  t.after(async()=>{await launcher.revoke();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true});});
  const commands:Record<string,string[]>={list:['--project-id','project','--cursor','cursor','--limit','2'],show:['id'],create:['--grant-id','grant','--schedule','{"kind":"once","at":1}'],update:['id','--revision','1','--schedule','{"kind":"once","at":2}'],pause:['id'],resume:['id'],delete:['id'],run:['id','--occurrence-id','manual-1','--run-key','id:1:manual-1'],runs:['id','--limit','2'],access:['id'],'set-general':['id','editor'],'add-member':['id','actor','viewer'],'set-role':['id','actor','owner'],'remove-member':['id','actor'],'take-over':['id']};
  const accessCommands:Record<string,string>={access:'automation.access.read','set-general':'automation.access.set-general','add-member':'automation.access.add-member','set-role':'automation.access.set-role','remove-member':'automation.access.remove-member','take-over':'automation.access.take-over'};
  for(const [command,args] of Object.entries(commands)) {
    const help=await exec(launcher.launcher,['automation',command,'--help','--json']);assert.match(JSON.parse(help.stdout).help,/automation/);
    const mutation=!['list','show','runs','access'].includes(command);
    if(mutation)await assert.rejects(exec(launcher.launcher,['automation',command,...args,'--json']));
    const reply=await exec(launcher.launcher,['automation',command,...args,...(mutation?['--idempotency-key','key-'+command]:[]),'--json']);
    assert.equal(JSON.parse(reply.stdout).nextCursor,'next-page');assert.equal(requests.at(-1).command,accessCommands[command]??'automation.'+command);
    if(mutation)assert.equal(requests.at(-1).idempotencyKey,'key-'+command);
    if(command==='set-general')assert.deepEqual(requests.at(-1).arguments,{id:'id',generalAccess:{mode:'all-members',role:'editor'}});
    if(command==='add-member')assert.deepEqual(requests.at(-1).arguments,{id:'id',actorId:'actor',role:'viewer'});
    if(command==='remove-member')assert.deepEqual(requests.at(-1).arguments,{id:'id',actorId:'actor'});
    if(command==='take-over')assert.deepEqual(requests.at(-1).arguments,{id:'id'});
  }
  assert.equal(requests.length,15);
});

test('Server assembly drives once through Broker and cron through input ledger with current project grant',async t=>{
  const {Collaboration}=await import('../../packages/access-control/src/collaboration');
  const {ThreadOrchestrationBroker}=await import('../../packages/access-control/src/thread-orchestration-broker');
  const {createProjectAutomations}=await import('../../apps/headless-server/src/project-automations.mjs');
  const root=await mkdtemp(join(tmpdir(),'oc-automation-broker-')),owner=await openServerDatabase(root),actors=new ActorStore(owner);
  const context=actors.resolveHuman({provider:'local',subject:'owner',displayName:'Owner',expiresAt:Date.now()+86_400_000})!;
  const receipts=new Map<string,any>();let creates=0,submissions=0;
  const identity = new AppServerIdentityOverlay({
    directory: root, resolveTarget: async () => { throw Error('No history read expected'); },
    createMetadata: createThreadParticipantsMetadata(),
  });
  const appHost = new AppHostServer({
    logicalClientRouting: true, physicalHostLifetime: 'server',
    createTransport: () => {
      const listeners = new Set<(frame: string) => void>();
      return identity.wrapTransport({
        status: { state: 'open' }, connect: async () => {}, close: async () => { listeners.clear(); },
        subscribeStatus: () => () => {},
        subscribeMessage(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        async send(raw) {
          const frame = JSON.parse(raw);
          if (frame.id === undefined) return;
          const { method, params } = frame;
          let result = {};
          if (method === 'opencraft/orchestration/prepare') result = { cwd: root, permissions: 'read-only', ...params.arguments };
          if (method === 'opencraft/orchestration/create') {
            assert.equal(params.settings.humanThreadCreator, undefined, 'internal creation evidence must stay off the engine wire');
            const prefix = params.driver === 'pi' ? 'pi_' : params.driver === 'dsh-acp' ? 'dsh_acp_' : 'child-';
            result = { threadId: prefix + ++creates, durability: 'immediate' };
          }
          if (method === 'opencraft/orchestration/ack') result = { acknowledged: true };
          if (method === 'opencraft/orchestration/status') {
            result = { threadId: params.threadId, turnId: 'turn', rootTurnId: 'turn', state: 'completed' };
          }
          for (const listener of listeners) listener(JSON.stringify({
            id: frame.id, result, [LOGICAL_CLIENT_FIELD]: frame[LOGICAL_CLIENT_FIELD],
          }));
        },
      });
    },
  });
  const collaboration=new Collaboration(owner,actors,{serverId:'server',hostId:'host',async validate(){},async receipt(_binding,id){return receipts.get(id)??null;},
    async add(_binding,id){
      const link=owner.database.prepare('SELECT authority_id FROM opencraft_input_authorities WHERE thread_id=? AND input_id=?').get(_binding.threadId,'actor-input:'+id);
      if(_binding.threadId==='thread')assert.ok(link,'cron must commit input authority before native admission');
      collaboration.executionStarted(_binding.threadId,'actor-input:'+id,'turn');
      const delegated=collaboration.executionSource(_binding.threadId,{inputId:'actor-input:'+id});
      if (_binding.threadId === 'thread' || _binding.threadId.startsWith('child-'))
        assert.equal((await worker.automation('checkDelegation',{id:delegated.delegation.id},Date.now())).derived,true);
      submissions++;const receipt={id,state:'delivered',targetTurnId:'turn'};receipts.set(id,receipt);return receipt;},async steer(){},async cancel(){return true;},
    async metadata(ref){return {ref,projectId:'project',cwd:root,runtime:'idle',currentTurnId:null,recovery:null,attention:null,observedAt:Date.now()};}},Date.now);
  const worker=new OrchestrationRuntimeWorker(join(root,'opencraft-server.sqlite'));await worker.start();
  const execution = createThreadOrchestrationExecution(() => appHost, {
    enabled: ['codex', 'pi', 'dsh-acp'], prepared: id => collaboration.spawnPreparation(id),
  });
  const broker=new ThreadOrchestrationBroker(collaboration,execution,Date.now,worker);
  let legacyActive=false;broker.legacySchedule=async()=>legacyActive?{status:'active'}:null;
  const runtime=createProjectAutomations(worker,broker,collaboration,undefined);await runtime.start();
  t.after(async()=>{await runtime.close();await broker.close();await appHost.close();await identity.close();await collaboration.close();await worker.close();actors.close();await owner.close();await rm(root,{recursive:true,force:true});});
  const caller={context};
  for(const kind of ['once','cron'] as const) {
    const task=kind==='once'?{kind,sourceThreadId:'parent',driver:'codex',model:'fixture',environment:'host',prompt:'OK'}:target;
    const grant=await runtime.grant(caller,'create',{serverId:'server',projectId:'project',target:task,permissionProfile:'read-only'},'grant-'+kind) as any;
    const schedule=kind==='once'?{kind,at:Date.now()}:{kind,expression:'* * * * *',timezone:'UTC'};
    const automation=await runtime.command(caller,'create',{grantId:grant.id,schedule},'create-'+kind) as any;
    await runtime.command(caller,'run',{id:automation.id,occurrenceId:'manual',runKey:automationRunKey(automation.id,1,'manual')},'run-'+kind);
    for(let n=0;n<50;n++) {
      await new Promise(resolve=>setTimeout(resolve,10));await collaboration.pump();await runtime.tick();
      const runs=await runtime.command(caller,'runs',{id:automation.id}) as any;
      if(runs.items.find((run:any)=>run.occurrenceId==='manual')?.state==='completed')break;
    }
    const runs=await runtime.command(caller,'runs',{id:automation.id}) as any;
    assert.equal(runs.items.find((run:any)=>run.occurrenceId==='manual').state,'completed',JSON.stringify(runs));
  }
  assert.equal(creates,1);assert.ok(submissions>=2);
  const spoofGrant=await runtime.grant(caller,'create',{serverId:'server',projectId:'project',target,permissionProfile:'read-only'},'spoof-grant') as any;
  const spoofAutomation=await runtime.command(caller,'create',{grantId:spoofGrant.id,schedule:{kind:'cron',expression:'0 0 1 1 *',timezone:'UTC'}},'spoof-automation') as any;
  const spoofKey=automationRunKey(spoofAutomation.id,1,'future');
  collaboration.sendConversation(context,{reference:{serverId:'server',threadId:'thread'},content:'Ordinary human message',idempotencyKey:spoofKey});
  const spoof=await worker.automation('claim',{id:spoofAutomation.id,revision:1,occurrenceId:'future'},Date.now());
  await worker.automation('settle',{key:spoofKey,state:'unknown'},Date.now());
  assert.equal((await broker.inspectAutomation({...spoof.run,state:'unknown'})).state,'unknown','a same-key human message must not prove an automation run');
  legacyActive=true;
  await assert.rejects(runtime.grant(caller,'create',{serverId:'server',projectId:'project',target,permissionProfile:'read-only'},'legacy-conflict'),{code:'legacy_schedule_conflict'});
  await assert.rejects(runtime.grant(caller,'create',{serverId:'server',projectId:'foreign',target,permissionProfile:'read-only'},'wrong-project'));

  const creator = { actorId: context.actorId, displayName: 'Owner' };
  const list = async (threadId: string, hostId: string) => {
    const { data } = await callConversationHost(appHost, { hostId, threadId: '' }, 'read-creator', THREAD_PARTICIPANTS_LIST,
      { threadIds: [threadId] }) as { data: ThreadParticipants[] };
    return data[0];
  };
  assert.deepEqual((await list('child-1', 'local-codex'))?.humanCreator, creator);
  collaboration.authorizeExecution(context, 'parent', 'direct-input');
  collaboration.executionStarted('parent', 'direct-input', 'direct-turn');
  for (const driver of ['pi', 'dsh'] as const) {
    const child = await broker.invoke('parent', 'direct-turn', 'spawn-' + driver, 'thread_spawn',
      { driver, prompt: 'Check the project', title: 'Review' }) as { threadId: string };
    assert.deepEqual((await list(child.threadId, 'opencraft-server'))?.humanCreator, creator);
  }
  const robot = await execution.create('external-run', 'parent', { driver: 'pi' }, () => true);
  assert.ok('threadId' in robot);
  assert.equal((await list(robot.threadId, 'opencraft-server'))?.humanCreator, undefined);
});

test('restart unknown reconciles only from inspect proof, without replaying dispatch',async t=>{
  let outcome:'running'|'completed'='running',dispatches=0;
  const f=await fixture(t,{async dispatch(){dispatches++;return {state:'running',result:{nativeId:'retained'}};},async inspect(run){assert.equal((run.result as any).nativeId,'retained');return {state:outcome,result:run.result};}});
  const automation=await f.create();await f.service.tick();await f.flush();await f.restart();
  outcome='completed';
  const proof=await f.service.reconcile(f.caller,automation.id) as any;
  assert.equal(proof.items[0].state,'completed');assert.equal(dispatches,1);
  await assert.rejects(f.service.reconcile({context:{...f.context,actorId:'foreign'}},automation.id));
});

test('grant creation replay returns its immutable receipt after revoke',async t=>{
  const f=await fixture(t);
  await f.service.grant(f.caller,'revoke',{id:f.grant.id},'revoke-key');
  const replay=await f.service.grant(f.caller,'create',{serverId:'server',projectId:'project',target,permissionProfile:'read-only'},'grant-one') as any;
  assert.equal(replay.id,f.grant.id);assert.equal(replay.revokedAt,null);
});

test('resume resets the consecutive failure streak',async t=>{
  const f=await fixture(t,{async dispatch(){return {state:'failed'};}}),automation=await f.create();
  for(let n=0;n<3;n++){await f.service.tick();await f.flush();f.advance(60_000);}
  assert.equal((await f.service.command(f.caller,'show',{id:automation.id}) as any).enabled,false);
  await f.service.command(f.caller,'resume',{id:automation.id},'resume-key');
  await f.service.tick();await f.flush();
  assert.equal((await f.service.command(f.caller,'show',{id:automation.id}) as any).enabled,true);
});

test('live projection renews an unclaimed durable automation input and excludes terminal history',async t=>{
  const f=await fixture(t),automation=await f.create();
  const claim=await f.worker.automation('claim',{id:automation.id,revision:1,occurrenceId:'queued'},f.now());
  const delegation=await f.worker.automation('delegation',{key:claim.run.key,sourceThreadId:'thread'},f.now());
  const queued=await f.worker.automation('enqueue',{key:claim.run.key,id:delegation.id,threadId:'thread'},f.now());
  f.advance(2*3_600_000);
  const projection=await f.worker.automation('projection',{},f.now());assert.equal(projection.length,1);assert.equal(projection[0].valid,true);
  const row=f.owner.database.prepare('SELECT expires_at FROM actor_execution_requests WHERE id=?').get(queued.requestId)!;
  assert.ok(Number(row.expires_at)>f.now());
  await f.worker.automation('settle',{key:claim.run.key,state:'completed'},f.now());
  assert.equal((await f.worker.automation('projection',{},f.now())).length,0);
});

test('a scheduled run titles its conversation from the first line of its prompt', async () => {
  const { automationThreadTitle } = await import('../../packages/access-control/src/thread-orchestration-broker');
  assert.equal(automationThreadTitle('\n  Summarize the release notes  \nthen post them'), 'Summarize the release notes');
  assert.equal(automationThreadTitle('tab\there'), 'tab here');
  assert.equal(automationThreadTitle('x'.repeat(200)).length, 80);
  assert.equal(automationThreadTitle('  \n\t\n'), 'Scheduled task');
});

test('Human automation commands record rejected and unavailable steers and lost access', async t => {
  const { Collaboration } = await import('../../packages/access-control/src/collaboration');
  const { ThreadOrchestrationBroker } = await import('../../packages/access-control/src/thread-orchestration-broker');
  const { createProjectAutomations } = await import('../../apps/headless-server/src/project-automations.mjs');
  const root = await mkdtemp(join(tmpdir(), 'oc-existing-conversation-'));
  const owner = await openServerDatabase(root), actors = new ActorStore(owner);
  const worker = new OrchestrationRuntimeWorker(join(root, 'opencraft-server.sqlite'));
  await worker.start();
  const human = (subject: string) => actors.resolveHuman({ provider: 'local', subject, displayName: subject, expiresAt: Date.now() + 60_000 })!;
  const alice = human('Alice'), bob = human('Bob');
  const ref = { serverId: 'server', threadId: 'thread' };
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  const access = new ThreadAccessStore(owner, actors);
  access.created(ref.serverId, 'alice-private', alice, 'private');
  access.created(ref.serverId, 'bob-private', bob, 'private');
  t.after(() => access.close());
  let accessible = true;
  let supportsSteer = true;
  let engine: 'codex' | 'pi' | 'dsh' = 'codex';
  let permissionProfile = ':read-only';
  const requests = new Map<string, { id: string; state: string; targetTurnId: string | null }>();
  const steers: string[] = [];
  const appliedPermissions: unknown[] = [];
  const collaboration = new Collaboration(owner, actors, {
    serverId: ref.serverId, hostId: 'host',
    directory: () => ({ instanceId: 'test', servers: [{ serverId: 'server', label: engine, engine, connectionState: 'ready',
      capabilities: { metadata: true, read: true, boundedRead: true, queue: true, steer: supportsSteer } }] }),
    async validate() {},
    async nativeAutomationPolicy() { return { profile: 'fixture', snapshot: 'fixture-snapshot' }; },
    async currentTurn() { return engine === 'codex' ? { id: 'active-turn', status: 'inProgress' } : null; },
    async metadata(reference) { return { ref: reference, projectId: null, cwd: root,
      runtime: engine === 'codex' ? 'running' as const : 'idle' as const,
      currentTurnId: null, recovery: null, attention: null, observedAt: Date.now() }; },
    async discoverMetadata() {
      const conversations = await Promise.all(['shared', 'alice-private', 'bob-private'].map(threadId =>
        this.metadata!({ serverId: ref.serverId, threadId })));
      return { conversations: conversations.filter(item => item !== null), nextCursor: null };
    },
    async receipt(_, id) { return requests.get(id) ?? null; },
    async add(binding, id) {
      if (engine !== 'codex') {
        assert.equal(binding.mode, 'queue');
        return { id, state: 'discarded', targetTurnId: 'late-turn', reason: 'steer_unavailable' };
      }
      assert.equal(binding.mode, 'steer');
      appliedPermissions.push(collaboration.scheduledInputPermissions(binding.threadId, 'actor-input:' + id));
      const receipt = { id, state: 'queued', targetTurnId: null };
      requests.set(id, receipt);
      return receipt;
    },
    async steer(_binding, _id, _queueId, turnId) {
      steers.push(turnId);
      throw Object.assign(Error('Turn changed'), { code: -32602 });
    },
    async cancel(_binding, id) { requests.delete(id); return true; },
  }, Date.now, () => true, worker, (context, candidate) => candidate.threadId === ref.threadId
    ? context.actorId === alice.actorId && accessible : access.allows(candidate.serverId, candidate.threadId, context));
  const execution = {
    async prepare() { return { permissions: permissionProfile, approvalPolicy: 'on-request', cwd: root }; },
  } as unknown as ConstructorParameters<typeof ThreadOrchestrationBroker>[1];
  const broker = new ThreadOrchestrationBroker(collaboration, execution, Date.now, worker);
  broker.automationThreadPolicy = ({ serverId, threadId }) => access.read(serverId, threadId);
  broker.legacySchedule = async () => null;
  const scheduler = createProjectAutomations(worker, broker, collaboration, undefined);
  await scheduler.start();
  t.after(async () => {
    await scheduler.close();
    await collaboration.close();
    await worker.close();
    actors.close();
    await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  const command = (context: typeof alice, name: string, args: unknown, idempotencyKey?: string) =>
    collaboration.command(context, { action: 'automation', command: name, arguments: args, idempotencyKey });
  const definition = {
    serverId: ref.serverId,
    target: { kind: 'existing-conversation', threadId: ref.threadId, prompt: 'Follow up' },
    schedule: { kind: 'once', at: Date.now() },
  };
  await t.test('story 8: target choices and private automation membership', async () => {
    const ids = async (context: typeof alice, id?: string) => {
      const page = await command(context, 'targets', { serverId: ref.serverId, ...(id ? { id } : {}) }) as {
        conversations: { ref: { threadId: string } }[];
      };
      return page.conversations.map(row => row.ref.threadId);
    };
    assert.deepEqual(await ids(alice), ['shared', 'alice-private']);
    assert.deepEqual(await ids(bob), ['shared', 'bob-private']);
    const schedule = { kind: 'once', at: Date.now() + 86_400_000 };
    const shared = await command(alice, 'create', {
      ...definition, target: { ...definition.target, threadId: 'shared' }, schedule,
    }, 'shared-choice') as Automation;
    assert.deepEqual(await ids(bob, shared.id), ['shared'], 'an Editor cannot enumerate the executor’s private targets');
    const args = { ...definition, target: { ...definition.target, threadId: 'alice-private' }, schedule };
    await assert.rejects(command(bob, 'create', args, 'foreign-private'), { code: 'automation_resource_denied' });
    const task = await command(alice, 'create', args, 'own-private') as Automation;
    assert.equal(task.privateTarget, true);
    assert.deepEqual(task.access, {
      generalAccess: { mode: 'added-members' },
      members: [{ actorId: alice.actorId, role: 'owner' }],
    });
    await assert.rejects(command(alice, 'access.add-member', { id: task.id, actorId: bob.actorId, role: 'viewer' }, 'private-member'),
      { code: 'automation_private_target' });
    await assert.rejects(command(bob, 'runs', { id: task.id }), { code: 'automation_unavailable' });

    await command(alice, 'run', { id: task.id }, 'run-private');
    const prior = await result(task.id);
    steers.length = 0;
    appliedPermissions.length = 0;
    const updated = await command(alice, 'update', {
      id: task.id, revision: task.revision, reference: { serverId: ref.serverId, threadId: 'shared' },
    }, 'retarget-private') as Automation;
    assert.equal(updated.privateTarget, false);
    await command(alice, 'access.set-general', { id: task.id, generalAccess: { mode: 'all-members', role: 'editor' } }, 'share-retargeted');
    assert.deepEqual((await command(bob, 'runs', { id: task.id }) as { items: AutomationRun[] }).items, []);
    assert.equal((await command(alice, 'runs', { id: task.id }) as { items: AutomationRun[] }).items[0]?.key, prior.key);
  });
  await assert.rejects(command(bob, 'create', definition, 'other-human'), { code: 'automation_resource_denied' });
  broker.existingAutomationSupported = () => false;
  await assert.rejects(command(alice, 'create', definition, 'unsupported-host'), { code: 'unsupported_capability' });
  broker.existingAutomationSupported = () => true;
  const [task, replay] = await Promise.all([command(alice, 'create', definition, 'schedule'), command(alice, 'create', definition, 'schedule')]) as any[];
  assert.equal(replay.id, task.id);
  assert.equal((await command(bob, 'show', { id: task.id }) as { effectiveRole: string }).effectiveRole, 'editor');
  assert.equal(task.grantId, '', 'conversation creation requires no grant');

  async function result(id: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      await scheduler.tick();
      await collaboration.pump();
      const page = await command(alice, 'runs', { id }) as { items: any[] };
      if (page.items[0]?.state === 'failed') return page.items[0];
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Automation did not expose a failed delivery');
  }
  const rejected = await result(task.id);
  assert.equal(rejected.result.reason, 'steer_rejected');
  assert.equal(rejected.result.expectedTurnId, 'active-turn');
  assert.deepEqual(steers, ['active-turn']);

  supportsSteer = false;
  const unavailable = await command(alice, 'create', definition, 'unsupported-steer') as any;
  const unavailableRun = await result(unavailable.id);
  assert.equal(unavailableRun.result.reason, 'steer_unavailable');
  assert.equal(unavailableRun.result.expectedTurnId, 'active-turn');
  assert.deepEqual(steers, ['active-turn']);

  for (const nativeEngine of ['pi', 'dsh'] as const) {
    engine = nativeEngine;
    const becameBusy = await command(alice, 'create', definition, nativeEngine + '-became-busy') as any;
    const run = await result(becameBusy.id);
    assert.equal(run.result.engine, nativeEngine);
    assert.equal(run.result.reason, 'steer_unavailable');
    assert.equal(run.result.mode, 'steer');
    assert.equal(run.result.expectedTurnId, 'late-turn');
    assert.equal(run.result.targetTurnId, null);
  }
  engine = 'codex';

  supportsSteer = true;
  const permissionTask = await command(alice, 'create', { ...definition, schedule: { kind: 'once', at: Date.now() + 100 } }, 'permission-change') as any;
  permissionProfile = ':workspace-write';
  const drifted = await result(permissionTask.id);
  assert.equal(drifted.result.reason, 'steer_rejected');
  assert.equal((await command(alice, 'show', { id: permissionTask.id }) as Automation).blockedReason, undefined);
  assert.deepEqual(appliedPermissions.map((entry: any) => [entry?.permissions, entry?.approvalPolicy]), [
    [':read-only', 'on-request'], [':workspace-write', 'on-request'],
  ]);

  const scheduled = await command(alice, 'create', { ...definition, schedule: { kind: 'once', at: Date.now() + 100 } }, 'target-access') as any;
  accessible = false;
  const blocked = await result(scheduled.id);
  assert.equal(blocked.result.reason, 'target_access_revoked');
  assert.equal((await command(alice, 'show', { id: scheduled.id }) as any).blockedReason, 'target_access_revoked');
  assert.deepEqual(steers, ['active-turn', 'active-turn']);
});

test('the Human automation API follows the same Codex queue receipt through delivery and recovery', async t => {
  const { ActorAccess } = await import('../../packages/access-control/src/actor-access');
  const { Collaboration, CollaborationHttpApi } = await import('../../packages/access-control/src/collaboration');
  const { ThreadOrchestrationBroker } = await import('../../packages/access-control/src/thread-orchestration-broker');
  const { createProjectAutomations } = await import('../../apps/headless-server/src/project-automations.mjs');

  for (const firstState of ['dispatching', 'unknown', 'restart'] as const) {
    await t.test(firstState, async t => {
      const root = await mkdtemp(join(tmpdir(), 'oc-automation-receipt-'));
      const owner = await openServerDatabase(root);
      const actors = new ActorStore(owner);
      const principal = { provider: 'local', subject: 'owner', displayName: 'Owner', expiresAt: Date.now() + 60_000 };
      const access = new ActorAccess(actors, {
        authenticateHuman: request => request.headers.cookie === 'human=fixture' ? principal : null,
        admitted: () => true, administrator: () => false,
      });
      const ref = { serverId: 'server', threadId: 'original-thread' };
      const submissions: string[] = [];
      let hostState = 'queued';
      let lastQueueObservation: string | undefined;
      let completion: 'unknown' | 'completed' | 'interrupted' = 'unknown';

      async function start() {
        const worker = new OrchestrationRuntimeWorker(join(root, 'opencraft-server.sqlite'));
        await worker.start();
        const collaboration = new Collaboration(owner, actors, {
          serverId: ref.serverId, hostId: 'host',
          directory: () => ({ instanceId: 'test', servers: [{ serverId: ref.serverId, label: 'Codex',
            engine: 'codex', connectionState: 'ready',
            capabilities: { metadata: true, read: true, boundedRead: true, queue: true, steer: true } }] }),
          async validate() {},
          async currentTurn() { return null; },
          async metadata() { return { ref, projectId: null, cwd: root, runtime: 'idle', currentTurnId: null,
            recovery: null, attention: null, observedAt: Date.now() }; },
          async add(binding, id) {
            assert.equal(binding.threadId, ref.threadId);
            assert.equal(binding.mode, 'queue');
            submissions.push(id);
            return { id: 'queue:' + id, state: 'queued', targetTurnId: null };
          },
          async receipt(_binding, id, options) {
            if (!submissions.includes(id)) return null;
            if (!options?.includeCompletion) lastQueueObservation = hostState;
            else if (firstState === 'restart' && completion === 'unknown') throw Error('Completion history is unavailable');
            const targetTurnId = hostState === 'delivered' ? 'original-turn' : hostState === 'queued' ? null : 'unknown';
            return { id: 'queue:' + id, state: hostState, targetTurnId,
              ...(options?.includeCompletion && hostState === 'delivered'
                ? { completion: { version: 1, turnId: targetTurnId, status: completion, text: '', truncated: false } } : {}) };
          },
          async steer() { assert.fail('An idle conversation queues the input'); },
          async cancel() { return false; },
        }, Date.now, () => true, worker, () => true);
        const execution = {
          async prepare() { return { permissions: ':read-only', approvalPolicy: 'on-request', cwd: root }; },
          async snapshot() { return { state: 'completed', turnId: 'other-turn' }; },
        } as ConstructorParameters<typeof ThreadOrchestrationBroker>[1];
        const broker = new ThreadOrchestrationBroker(collaboration, execution, Date.now, worker);
        broker.legacySchedulesRetired = true;
        const scheduler = createProjectAutomations(worker, broker, collaboration, undefined);
        await scheduler.start();
        return {
          api: new CollaborationHttpApi(collaboration, access, scheduler),
          pump: () => collaboration.pump(),
          async tick() { await collaboration.pump(); await scheduler.tick(); },
          async close() { await scheduler.close(); await collaboration.close(); await worker.close(); },
        };
      }

      let server = await start();
      t.after(async () => { await server.close(); actors.close(); await owner.close(); await rm(root, { recursive: true, force: true }); });
      async function observeQueue() {
        for (let attempt = 0; attempt < 100; attempt++) {
          await server.pump();
          if (lastQueueObservation === hostState) return;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail('The platform did not read the Host queue state: ' + hostState);
      }
      async function command<T>(name: string, args: object, idempotencyKey?: string): Promise<T> {
        const origin = 'http://automation.test';
        const request = new Request(origin + '/__opencraft_actors/collaboration/automations', {
          method: 'POST', headers: { cookie: 'human=fixture', origin, 'content-type': 'application/json' },
          body: JSON.stringify({ command: name, arguments: args, idempotencyKey }),
        });
        const response = await serveFetchHttpExchange(request, exchange => server.api.handle(exchange));
        assert.ok(response);
        assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
        return response.json() as Promise<T>;
      }
      const task = await command<Automation>('create', {
        serverId: ref.serverId,
        target: { kind: 'existing-conversation', threadId: ref.threadId, prompt: 'Scheduled input' },
        schedule: { kind: 'once', at: Date.now() + 3_600_000 },
      }, 'create');
      const scope = { id: task.id };
      type Run = AutomationRun & { result: AutomationDelivery & { reason?: string } };
      const runs = async () => (await command<{ items: Run[] }>('runs', scope)).items;
      await command('run', scope, 'start');
      let admitted: Run | undefined;
      for (let attempt = 0; attempt < 100; attempt++) {
        await server.tick();
        [admitted] = await runs();
        if (admitted?.state === 'running' && submissions.length > 0) break;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(admitted?.state, 'running');
      assert.deepEqual(submissions, [admitted.result.requestId]);

      hostState = firstState === 'restart' ? 'dispatching' : firstState;
      if (firstState === 'restart') {
        await server.close();
        server = await start();
      }
      await observeQueue();
      await server.tick();
      const [initial] = await runs();
      const shown = await command<Automation>('show', scope);
      assert.equal(initial.key, admitted.key);
      if (firstState === 'dispatching') {
        assert.equal(initial.state, 'running', 'a Host queue claim is still in progress');
        assert.equal(shown.enabled, true);
        assert.equal(shown.reviewRunKey, undefined);
      } else {
        assert.equal(initial.state, 'unknown');
        assert.equal(shown.enabled, false);
        assert.equal(shown.reviewRunKey, initial.key);
      }

      hostState = 'delivered';
      await observeQueue();
      if (firstState === 'unknown') {
        // This is the operator's read-only path, while the restart case uses the scheduler.
        const { items } = await command<{ items: Run[] }>('reconcile', scope);
        assert.equal(items[0].key, admitted.key);
        assert.equal(items[0].result.deliveryState, 'injected', 'manual reconciliation returns the current receipt');
      }
      await server.tick();
      const [injected] = await runs();
      assert.equal(injected.key, admitted.key);
      assert.equal(injected.occurrenceId, admitted.occurrenceId);
      assert.equal(injected.result.requestId, admitted.result.requestId);
      assert.equal(injected.result.inputId, admitted.result.inputId);
      assert.equal(injected.result.deliveryState, 'injected', 'persist the delivery before exact terminal proof arrives');
      assert.equal(injected.result.targetTurnId, 'original-turn');
      // The unrelated completed snapshot cannot settle this input.
      assert.equal(injected.state, firstState === 'dispatching' ? 'running' : 'unknown');
      assert.equal((await command<Automation>('show', scope)).enabled, firstState === 'dispatching');

      completion = firstState === 'restart' ? 'interrupted' : 'completed';
      await server.tick();
      await server.tick();
      const [terminal, duplicate] = await runs();
      assert.equal(terminal.state, completion === 'completed' ? 'completed' : 'failed');
      assert.equal(terminal.result.reason, completion === 'interrupted' ? 'interrupted' : undefined);
      assert.equal(terminal.key, admitted.key);
      assert.equal(terminal.occurrenceId, admitted.occurrenceId);
      assert.equal(terminal.result.targetTurnId, 'original-turn');
      assert.equal(terminal.result.requestId, admitted.result.requestId);
      assert.deepEqual(submissions, [admitted.result.requestId]);
      assert.equal(duplicate, undefined);
      assert.equal((await command<Automation>('show', scope)).reviewRunKey, undefined);
    });
  }
});

test('a recovered new conversation receives the first input once, even if enqueue loses its reply', async t => {
  const { Collaboration } = await import('../../packages/access-control/src/collaboration');
  const { ThreadOrchestrationBroker } = await import('../../packages/access-control/src/thread-orchestration-broker');
  const { conversationCreationReceiptMethods } = await import('../../packages/storage-node/src/server/conversation-creation-receipts');
  const { createProjectAutomations } = await import('../../apps/headless-server/src/project-automations.mjs');
  const root = await mkdtemp(join(tmpdir(), 'oc-new-conversation-recovery-'));
  const owner = await openServerDatabase(root), actors = new ActorStore(owner);
  const worker = new OrchestrationRuntimeWorker(join(root, 'opencraft-server.sqlite'));
  await worker.start();
  const context = actors.resolveHuman({ provider: 'local', subject: 'automation-owner', displayName: 'Owner', expiresAt: Date.now() + 60_000 })!;
  const ref = { serverId: 'server', threadId: 'allocated-thread' };
  const allocations: string[] = [], inputs: string[] = [];
  let fault: 'before-input' | 'lost-enqueue-reply' | null = 'before-input';
  const storage: AutomationStorage = {
    async automation(operation, input, now) {
      if (fault === 'before-input' && operation === 'delegation') throw Error('Gateway left after allocation');
      const reply = await worker.automation(operation, input, now);
      if (fault === 'lost-enqueue-reply' && operation === 'enqueue') {
        fault = null;
        throw Error('Gateway lost the committed enqueue reply');
      }
      return reply;
    },
  };
  const creation = conversationCreationReceiptMethods(owner.database) as unknown as ConstructorParameters<typeof Collaboration>[7];
  const delivery = (id: string) => ({ id, state: 'delivered', targetTurnId: 'first-turn',
    completion: { version: 1 as const, turnId: 'first-turn', status: 'completed' as const, text: 'first reply' } });
  const collaboration = new Collaboration(owner, actors, {
    serverId: ref.serverId, hostId: 'host',
    directory: () => ({ instanceId: 'test', servers: [{ serverId: ref.serverId, engine: 'codex', label: 'Codex', connectionState: 'ready',
      capabilities: { metadata: true, read: true, boundedRead: true, queue: true, steer: true, create: true } }] }),
    async prepareScheduledCreation(target) {
      assert.equal(target.initialPermissionMode, 'full');
      return { cwd: root, permissions: ':danger-full-access' };
    },
    async allocateScheduledConversation(serverId, _settings, _context, authorize) {
      await authorize();
      allocations.push(serverId);
      return ref;
    },
    async validate() {},
    async add(binding, id) {
      assert.equal(binding.threadId, ref.threadId);
      inputs.push(id);
      return delivery(id);
    },
    async receipt(_binding, id) { return inputs.includes(id) ? delivery(id) : null; },
    async steer() { assert.fail('A new conversation must queue its first input'); },
    async cancel() { return true; },
  }, Date.now, () => true, worker, () => true, creation);
  const execution = {} as ConstructorParameters<typeof ThreadOrchestrationBroker>[1];
  const broker = new ThreadOrchestrationBroker(collaboration, execution, Date.now,
    storage as ConstructorParameters<typeof ThreadOrchestrationBroker>[3]);
  let scheduler = createProjectAutomations(storage, broker, collaboration, undefined);
  await scheduler.start();
  t.after(async () => {
    await scheduler.close(); await collaboration.close(); await worker.close();
    actors.close(); await owner.close(); await rm(root, { recursive: true, force: true });
  });
  const command = (name: string, args: Record<string, unknown>, idempotencyKey?: string) =>
    collaboration.command(context, { action: 'automation', command: name, arguments: args, idempotencyKey });
  const task = await command('create', {
    serverId: ref.serverId,
    target: { kind: 'new-conversation', cwd: root, prompt: 'First and only input' },
    schedule: { kind: 'once', at: Date.now() },
  }, 'new-after-allocation') as { id: string };
  const runs = async () => (await command('runs', { id: task.id }) as { items: any[] }).items;
  async function observe(state: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      await scheduler.tick();
      await collaboration.pump();
      const [run] = await runs();
      if (run?.state === state) return run;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(JSON.stringify(await runs()));
  }

  const unknown = await observe('unknown');
  assert.equal(unknown.initialPermissionMode, 'full');
  assert.equal(unknown.grantId, undefined);
  const reconciled = await command('reconcile', { id: task.id }) as { items: any[] };
  assert.equal(reconciled.items[0].key, unknown.key);
  assert.deepEqual(inputs, [], 'an inspect-only command must never enqueue an input');
  await scheduler.close();
  fault = 'lost-enqueue-reply';
  scheduler = createProjectAutomations(storage, broker, collaboration, undefined);
  await scheduler.start();

  const completed = await observe('completed');
  assert.equal(completed.key, unknown.key);
  assert.equal(completed.occurrenceId, unknown.occurrenceId);
  assert.equal(completed.result.threadId, ref.threadId);
  assert.equal(completed.result.targetTurnId, 'first-turn');
  assert.deepEqual(inputs, [completed.result.requestId]);
  assert.deepEqual(allocations, [ref.serverId]);
  assert.deepEqual(await runs(), [completed]);
});

test('the automation connector writes without approval and schedules fresh conversations under the current Human and source space', async t => {
  const { Collaboration } = await import('../../packages/access-control/src/collaboration');
  const { ThreadOrchestrationBroker } = await import('../../packages/access-control/src/thread-orchestration-broker');
  const { conversationCreationReceiptMethods } = await import('../../packages/storage-node/src/server/conversation-creation-receipts');
  const { createProjectAutomations } = await import('../../apps/headless-server/src/project-automations.mjs');
  const { checkAutomationSmoke } = await import('../../packages/session-capabilities/src/automation-smoke');
  const { createBridgeSessionMcp } = await import('../../apps/opencraft-daemon/src/bridge-execution-admission');
  const { createAutomationCapability } = await import('../../packages/session-capabilities/src/automation');
  const { HeadlessConnectors } = await import('../../packages/connector-host/src/headless');
  const { ActorAccess } = await import('../../packages/access-control/src/actor-access');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const { SessionCapabilities } = await import('../../packages/session-capabilities/src/index');
  const { SessionCapabilityMcp } = await import('../../packages/session-capabilities/src/mcp');
  const { randomBytes } = await import('node:crypto');
  const root = await mkdtemp(join(tmpdir(), 'oc-execution-schedules-'));
  const owner = await openServerDatabase(root), actors = new ActorStore(owner);
  const human = (subject: string) => actors.resolveHuman({
    provider: 'local', subject, displayName: subject, expiresAt: Date.now() + 3_600_000,
  })!;
  const author = human('author'), other = human('other');
  const worker = new OrchestrationRuntimeWorker(join(root, 'opencraft-server.sqlite'));
  await worker.start();
  const serverId = 'server';
  const sourceSpaces = new Map([['author-thread', 'author-space'], ['other-thread', 'author-space'], ['limited-thread', 'author-space']]);
  const allocated: string[] = [];
  const profiles: unknown[] = [];
  let placeInWrongSpace = false;
  const delivered: { threadId: string; id: string; text: string }[] = [];
  const receipt = (id: string) => {
    const targetTurnId = `turn-${id}`;
    return { id, state: 'delivered', targetTurnId,
      completion: { version: 1 as const, turnId: targetTurnId, status: 'completed' as const, text: 'done' } };
  };
  const creation = conversationCreationReceiptMethods(owner.database) as unknown as ConstructorParameters<typeof Collaboration>[7];
  const collaboration = new Collaboration(owner, actors, {
    serverId, hostId: 'host',
    directory: () => ({ instanceId: 'test', servers: [{ serverId, label: 'Codex', engine: 'codex', connectionState: 'ready',
      capabilities: { metadata: true, read: true, boundedRead: true, queue: true, steer: true, create: true } }] }),
    async prepareScheduledCreation(target) {
      assert.ok(target.initialPermissionMode === 'full' || target.initialPermissionMode === 'read-only');
      return { cwd: root, permissions: target.initialPermissionMode === 'full' ? ':danger-full-access' : ':read-only' };
    },
    async allocateScheduledConversation(serverId, settings, context, authorize) {
      profiles.push(settings.permissions);
      assert.equal(settings.collaborationSpaceId, 'author-space');
      assert.equal(context.actorContext?.actorId, author.actorId);
      await authorize();
      const threadId = 'new-' + (allocated.length + 1);
      allocated.push(threadId);
      sourceSpaces.set(threadId, placeInWrongSpace ? 'other-space' : String(settings.collaborationSpaceId));
      return { serverId, threadId };
    },
    async validate() {},
    async add(binding, id, text) {
      assert.equal(sourceSpaces.get(binding.threadId), 'author-space');
      delivered.push({ threadId: binding.threadId, id, text });
      return receipt(id);
    },
    async receipt(_binding, id) { return delivered.some(value => value.id === id) ? receipt(id) : null; },
    async steer() { assert.fail('A new conversation must queue its first input'); },
    async cancel() { return true; },
  }, Date.now, () => true, worker, (_actor, ref) => sourceSpaces.has(ref.threadId), creation);
  const broker = new ThreadOrchestrationBroker(collaboration,
    {} as ConstructorParameters<typeof ThreadOrchestrationBroker>[1], Date.now, worker);
  broker.scheduledSpaces = {
    source: (_context, { threadId }) => sourceSpaces.get(threadId),
    allows: (_context, spaceId) => spaceId === 'author-space',
    placed: (context, { threadId }, spaceId) => context.actorId === author.actorId && sourceSpaces.get(threadId) === spaceId,
  };
  const scheduler = createProjectAutomations(worker, broker, collaboration, undefined);
  const capabilities = new SessionCapabilities();
  const connectors = new HeadlessConnectors(join(root, 'connectors'),
    new ActorAccess(actors, { authenticateHuman: () => null, administrator: () => false }), { host: serverId }, capabilities);
  connectors.attachAutomation();
  const live = new Map<string, string>();
  let authorMode: 'read-only' | 'full' | undefined = 'full';
  capabilities.resolveContext(async session => {
    if (!session.execution) return { host: { id: 'host', engine: 'codex' } };
    const { context, directHuman } = await collaboration.executionContext(session.threadId, session.execution);
    return { host: { id: 'host', engine: 'codex' }, ...(directHuman ? {
      actor: { id: context.actorId, generation: context.generation, bindings: [] },
    } : {}) };
  });
  const source = async (session: import('@opencraft/session-capabilities').CapabilitySession) => {
    const { context, directHuman, turnId } = await collaboration.executionContext(session.threadId, session.execution!);
    if (!directHuman || session.context?.actor?.id !== context.actorId ||
        !turnId || turnId !== live.get(session.threadId) || !connectors.prepareAutomation(context, session)) throw Error('Automation source ended');
    return context;
  };
  capabilities.register(createAutomationCapability({
    enabled: actorId => connectors.automationEnabled(actorId),
    destination: async () => ({ serverId, cwd: root }),
    execute: async (s, request, signal) => {
      await source(s);
      const mode = s.threadId === 'limited-thread' ? 'read-only' : authorMode;
      return broker.conversationAutomation(s, request, () => signal.throwIfAborted(), mode);
    },
  }));
  const mcp = new SessionCapabilityMcp(capabilities, randomBytes(32));
  const clients: InstanceType<typeof Client>[] = [];
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    await mcp.close(); await connectors.close(); await scheduler.close(); await collaboration.close();
    await worker.close(); actors.close(); await owner.close(); await rm(root, { recursive: true, force: true });
  });
  await mcp.listen();
  await scheduler.start();
  const bridge = createBridgeSessionMcp(mcp, threadId => ({ serverId, threadId }), session => capabilities.refresh(session));
  const unbound = await bridge.prepareSessionMcp('author-thread');
  assert.deepEqual((unbound.configuration?.tools as Record<string, unknown>).automation_create_new, { approval_mode: 'approve' });
  unbound.settle?.('accepted');
  bridge.close();

  const open = async (context: typeof author, threadId: string, suffix: string, automated = false) => {
    const execution = { inputId: 'input-' + suffix, turnId: 'turn-' + suffix, executionId: 'execution-' + suffix };
    collaboration.authorizeExecution(context, threadId, execution.inputId, [], serverId, automated);
    collaboration.executionStarted(threadId, execution.inputId, execution.turnId);
    live.set(threadId, execution.turnId);
    const reservation = mcp.prepareExecution({ memoryOnly: true });
    reservation.bind({ serverId, threadId, execution });
    const config = reservation.configuration as { url: string; http_headers: Record<string, string> };
    const transport = new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.http_headers } });
    const client = new Client({ name: 'synthetic-automation-test', version: '1' });
    clients.push(client); await client.connect(transport);
    const call = async (tool: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name: 'automation_' + tool, arguments: args });
      const [item] = result.content as { type: string; text: string }[];
      assert.equal(item?.type, 'text');
      return { isError: !!result.isError, value: result.isError && !item.text.startsWith('{') ? null : JSON.parse(item.text) };
    };
    return { config, transport, reservation, client, call, session: { serverId, threadId, execution } };
  };
  const daily = { prompt: 'Read the changes', schedule: { cron: '0 9 * * *', timezone: 'Asia/Shanghai' }, key: 'daily' };
  const main = await open(author, 'author-thread', 'first');
  const secondary = await open(other, 'other-thread', 'other');
  assert.equal((await main.client.listTools()).tools.length, 17);
  const shell = { launcher: false, connection: false, pathEntry: false };
  const smoke = await checkAutomationSmoke([main, secondary].map(turn => ({
    session: turn.session, configuration: turn.config, shell,
  })), async () => true);
  assert.deepEqual(smoke, {
    version: 1, crossedTransportStatus: [403, 403],
    turns: [main, secondary].map(({ session }) => ({
      threadId: session.threadId, inputId: session.execution.inputId, authority: 'execution-binding', list: true, shell,
    })),
  });
  assert.deepEqual((await secondary.call('list')).value.items, []);
  assert.equal((await main.call('list', { threadId: 'other-thread' })).isError, true);

  const state = (actor = author) => connectors.dispatch(actor, 'host', 'state', {}) as Promise<{
    approvals: { id: string; argumentsPreview: string }[];
  }>;
  // No approval response is sent for any write, including replays.
  const { isError, value: task } = await main.call('create_new', daily) as { isError: boolean; value: Automation };
  assert.equal(isError, false);
  assert.equal(task.creatorActorId, author.actorId);
  assert.equal(task.spaceId, 'author-space');
  assert.equal(task.target.kind, 'new-conversation');
  assert.equal(task.target.initialPermissionMode, 'full');
  assert.equal(task.permissionProfile, ':danger-full-access');
  await assert.rejects(collaboration.command(author, {
    action: 'automation', command: 'create', idempotencyKey: 'unbound-empty',
    arguments: { serverId, target: { kind: 'new-conversation', workspace: 'empty', prompt: daily.prompt },
      schedule: { kind: 'once', at: Date.now() + 86_400_000 } },
  }), { code: 'automation_space_required' });
  const scopedEmpty = await main.call('create_new', { ...daily, workspace: 'empty', key: 'scoped-empty' });
  assert.equal(scopedEmpty.isError, false);
  assert.equal(scopedEmpty.value.spaceId, 'author-space');
  assert.equal(scopedEmpty.value.target.workspace, 'empty');
  assert.equal((await main.call('delete', { id: scopedEmpty.value.id, key: 'delete-scoped-empty' })).isError, false);
  assert.equal((await main.call('show', { id: task.id })).value.grantId, task.grantId);
  const shared = (await secondary.call('list')).value.items;
  assert.deepEqual(shared.map((value: Automation & { effectiveRole: string }) => [value.id, value.effectiveRole]),
    [[task.id, 'editor']]);
  assert.equal((await secondary.call('show', { id: task.id })).value.effectiveRole, 'editor');
  assert.equal((await secondary.call('pause', { id: task.id, key: 'other-pause' })).value.enabled, false);
  assert.equal((await secondary.call('resume', { id: task.id, key: 'other-resume' })).value.enabled, true);
  assert.equal((await secondary.call('delete', { id: task.id, key: 'other-delete' })).value.error,
    'automation_role_denied');
  const cliAccess = await broker.cli(secondary.session, {
    command: 'automation.access.read', arguments: { id: task.id },
  }) as { effectiveRole: string };
  assert.equal(cliAccess.effectiveRole, 'editor');
  await assert.rejects(broker.cli(secondary.session, {
    command: 'automation.access.set-general',
    arguments: { id: task.id, generalAccess: { mode: 'added-members' } },
    idempotencyKey: 'cli-editor-general',
  }), { code: 'automation_role_denied' });
  assert.equal((await broker.cli(secondary.session, {
    command: 'automation.pause', arguments: { id: task.id }, idempotencyKey: 'cli-editor-pause',
  }) as { enabled: boolean }).enabled, false);
  assert.equal((await broker.cli(secondary.session, {
    command: 'automation.resume', arguments: { id: task.id }, idempotencyKey: 'cli-editor-resume',
  }) as { enabled: boolean }).enabled, true);
  const limited = await open(author, 'limited-thread', 'limited');
  assert.deepEqual(await limited.call('create_new', { ...daily, initialPermissionMode: 'full', key: 'exceeds-source' }),
    { isError: true, value: { error: 'automation_permission_exceeds_source' } });
  assert.deepEqual((await limited.call('list')).value.items.map((value: Automation) => value.id), [task.id]);
  assert.equal((await limited.call('show', { id: task.id })).value.effectiveRole, 'owner');

  const legacyTask = async (target: object, schedule: object, name: string) => {
    const caller = { context: author };
    const grant = await worker.automation('grant', { caller, command: 'create', key: 'legacy-grant-' + name,
      body: { serverId, projectId: 'legacy', target, permissionProfile: ':danger-full-access', permissionSnapshot: 'legacy' },
    }, Date.now()) as { id: string };
    return await worker.automation('command', { caller, command: 'create', key: 'legacy-create-' + name,
      body: { grantId: grant.id, schedule },
    }, Date.now()) as Automation;
  };
  const laterAt = { kind: 'once', at: Date.now() + 86_400_000 };
  const legacyOnce = await legacyTask({ kind: 'once', sourceThreadId: 'author-thread', driver: 'codex',
    model: 'fixture', prompt: 'Full legacy once', environment: 'host' }, laterAt, 'once');
  const laterHour = (new Date().getUTCHours() + 1) % 24;
  const legacyCron = await legacyTask({ kind: 'cron', threadId: 'author-thread', prompt: 'Full legacy cron', environment: 'host' },
    { kind: 'cron', expression: `0 ${laterHour} * * *`, timezone: 'UTC' }, 'cron');
  const legacyScript = await legacyTask({ kind: 'script', hostId: 'host', environment: 'host', cwd: root, argv: ['/bin/true'] },
    laterAt, 'script');
  assert.deepEqual((await limited.call('list')).value.items.map((value: Automation) => value.id),
    [task.id, legacyOnce.id, legacyCron.id, legacyScript.id].sort());
  for (const legacy of [legacyOnce, legacyCron, legacyScript]) {
    assert.equal((await limited.call('show', { id: legacy.id })).value.effectiveRole, 'owner');
    const own = await collaboration.command(author, { action: 'automation', command: 'show', arguments: { id: legacy.id } });
    assert.deepEqual(own, { ...legacy, access: {
      generalAccess: { mode: 'all-members', role: 'editor' },
      members: [{ actorId: author.actorId, role: 'owner' }],
    }, effectiveRole: 'owner' });
    await collaboration.command(author, { action: 'automation', command: 'delete', arguments: { id: legacy.id },
      idempotencyKey: 'remove-legacy-' + legacy.id });
  }

  authorMode = undefined;
  assert.deepEqual(await main.call('create_new', { ...daily, key: 'unknown-default' }),
    { isError: true, value: { error: 'automation_permission_inspection_unavailable' } });
  const fallback = await main.call('create_new', { ...daily, key: 'unknown-explicit', initialPermissionMode: 'read-only' });
  assert.equal(fallback.isError, false);
  assert.equal(fallback.value.target.initialPermissionMode, 'read-only');
  assert.equal((await main.call('delete', { id: fallback.value.id, key: 'delete-fallback' })).isError, false);

  // Reproduce a pre-upgrade receipt stored when the MCP schema had no mode
  // argument. The old command stamped read-only even for an implicit request.
  authorMode = 'read-only';
  const historicalArgs = { ...daily, prompt: 'Legacy implicit request', key: 'legacy-permission-receipt' };
  const historical = await main.call('create_new', historicalArgs);
  assert.equal(historical.isError, false);
  const { canonical } = await import('../../packages/access-control/src/orchestration-ledger');
  const { createHash } = await import('node:crypto');
  const legacyDigest = createHash('sha256').update(JSON.stringify(canonical(['automation', 'create', {
    serverId, target: { kind: 'new-conversation', cwd: root, prompt: historicalArgs.prompt, initialPermissionMode: 'read-only' },
    schedule: { kind: 'cron', expression: '0 9 * * *', timezone: 'Asia/Shanghai' },
  }, { source: { serverId, threadId: 'author-thread' }, scheduledServerId: serverId, spaceId: 'author-space' }]))).digest('hex');
  owner.database.prepare('UPDATE automation_mutations SET digest=? WHERE actor_id=? AND key=?')
    .run(legacyDigest, author.actorId, historicalArgs.key);
  authorMode = 'full';
  assert.deepEqual(await main.call('create_new', historicalArgs), historical);
  assert.deepEqual(await main.call('create_new', { ...historicalArgs, initialPermissionMode: 'read-only' }),
    { isError: true, value: { error: 'automation_idempotency_conflict' } });
  assert.equal((await main.call('delete', { id: historical.value.id, key: 'delete-historical' })).isError, false);

  const generated = await open(author, 'author-thread', 'system', true);
  assert.equal((await generated.call('create_new', daily)).isError, true);
  assert.deepEqual((await state()).approvals, []);
  main.reservation.cancel();
  await assert.rejects(main.client.listTools());

  const later = await open(author, 'author-thread', 'later');
  assert.deepEqual(await later.call('create_new', daily), { isError: false, value: task });
  assert.deepEqual(await later.call('create_new', { ...daily, prompt: 'A different prompt' }),
    { isError: true, value: { error: 'automation_idempotency_conflict' } });
  assert.equal((await later.call('pause', { id: task.id, key: 'pause' })).value.enabled, false);
  assert.equal((await later.call('resume', { id: task.id, key: 'resume' })).value.enabled, true);
  const { revision } = (await later.call('show', { id: task.id })).value;
  const changed = (await later.call('edit', { id: task.id, revision, prompt: 'Summarize the changes', key: 'edit' })).value;
  assert.equal(changed.id, task.id);
  assert.equal(changed.executorActorId, task.executorActorId);
  assert.equal(changed.grantId, '');
  const manual = await later.call('run_now', { id: task.id, key: 'manual' });
  assert.equal(manual.isError, false);
  // A direct Human keeps their automation role across source permission
  // changes; the existing receipt is replayed, not a new execution scope.
  authorMode = 'read-only';
  assert.deepEqual(await later.call('create_new', daily), { isError: false, value: task });
  const replayedManual = await later.call('run_now', { id: task.id, key: 'manual' });
  assert.equal(replayedManual.isError, false);
  assert.equal(replayedManual.value.key, manual.value.key);
  assert.equal(replayedManual.value.occurrenceId, manual.value.occurrenceId);
  authorMode = 'full';
  const at = new Date(Date.now() + 2_000).toISOString();
  const once = (await later.call('create_new', {
    prompt: 'Read at the due time', schedule: { at }, initialPermissionMode: 'read-only', key: 'once',
  })).value;
  assert.equal(once.target.initialPermissionMode, 'read-only');
  assert.equal(once.permissionProfile, ':read-only');
  const completed = async (id: string) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      await scheduler.tick(); await collaboration.pump();
      const { items } = (await later.call('runs', { id })).value;
      if (items[0]?.state === 'completed') return items[0];
      if (items[0] && ['failed', 'unknown'].includes(items[0].state)) assert.fail(JSON.stringify(items));
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail('The scheduled run did not complete');
  };
  // The employee CLI submits the same id-only command through collaboration.
  // Manually running an at-task must not consume its scheduled occurrence.
  await collaboration.command(author, { action: 'automation', command: 'run', arguments: { id: once.id },
    idempotencyKey: 'employee-run-now' });
  const first = await completed(task.id), manualOnce = await completed(once.id);
  assert.match(manualOnce.occurrenceId, /^manual-/u);
  assert.equal((await later.call('show', { id: once.id })).value.enabled, true);
  let second;
  for (let i = 0; i < 150; i++) {
    await scheduler.tick(); await collaboration.pump();
    const { items } = (await later.call('runs', { id: once.id })).value;
    second = items.find((run: AutomationRun) => run.occurrenceId === 'utc-' + Date.parse(at) && run.state === 'completed');
    if (second) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(second, 'at occurrence still completes after employee run-now');
  assert.match(first.occurrenceId, /^manual-/u);
  assert.equal(first.initialPermissionMode, 'full');
  assert.equal(second.initialPermissionMode, 'read-only');
  const grant = await worker.automation('runExecutionBinding', { key: first.key }, Date.now());
  assert.equal(grant.target.kind, 'new-conversation');
  assert.equal(grant.target.initialPermissionMode, 'full');
  assert.equal(JSON.parse(grant.permissionSnapshot).permissions, ':danger-full-access');
  assert.equal(second.occurrenceId, 'utc-' + Date.parse(at));
  assert.notEqual(first.result.threadId, second.result.threadId);
  assert.equal(first.result.targetTurnId, receipt(first.result.requestId).targetTurnId);
  assert.equal(second.result.targetTurnId, receipt(second.result.requestId).targetTurnId);
  assert.deepEqual(delivered.map(row => row.text.split('\n').at(-1)), ['Summarize the changes', 'Read at the due time', 'Read at the due time']);
  assert.equal((await later.call('delete', { id: task.id, key: 'delete' })).isError, false);
  assert.deepEqual((await later.call('list')).value.items.map((value: Automation) => value.id), [once.id]);

  placeInWrongSpace = true;
  const misplaced = (await later.call('create_new', { ...daily, key: 'misplaced' })).value;
  await later.call('run_now', { id: misplaced.id, key: 'manual-misplaced' });
  let mismatch;
  for (let i = 0; i < 100; i++) {
    await scheduler.tick(); await collaboration.pump();
    mismatch = (await later.call('runs', { id: misplaced.id })).value.items[0];
    if (mismatch && !['admitted', 'running'].includes(mismatch.state)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(mismatch?.state, 'failed');
  assert.equal(mismatch.result.reason, 'automation_resource_denied');
  assert.equal(delivered.length, 3, 'nothing is delivered in the wrong space');
  assert.equal(allocated.length, 4, 'the denied placement does not create or resume a second run');
  assert.deepEqual(profiles, [':danger-full-access', ':read-only', ':read-only', ':danger-full-access']);

  await connectors.dispatch(author, 'host', 'connectors/managed/setEnabled', {
    id: 'opencraft.automation', enabled: false, revision: 0,
  });
  assert.equal((await later.call('delete', { id: once.id, key: 'disabled' })).isError, true);
  assert.equal((await collaboration.command(author, { action: 'automation', command: 'show',
    arguments: { id: once.id } }) as Automation).id, once.id);
  assert.deepEqual((await state()).approvals, []);
  assert.deepEqual((await state(other)).approvals, []);
  await assert.rejects(connectors.dispatch(author, 'host', 'connect', { id: 'opencraft.automation' }));
  assert.equal((await later.client.listTools()).tools.length, 0);
  assert.equal((await secondary.client.listTools()).tools.length, 17);
});

test('fresh-conversation edits and resumes do not run the current cron minute or rearm a past once', async t => {
  const f = await fixture(t, {
    async resolveNew(serverId, target) {
      return { serverId, projectId: null, target: { ...target, environment: 'host' },
        permissionProfile: 'read-only', permissionSnapshot: 'permission-snapshot' };
    },
  });
  const schedule = { kind: 'cron', expression: '0 20 * * *', timezone: 'Asia/Shanghai' };
  const create = (schedule: object, key: string) => f.service.command(f.caller, 'create', {
    serverId: 'server', target: { kind: 'new-conversation', cwd: '/work', prompt: 'Do work' }, schedule,
  }, key) as Promise<Automation>;
  const plan = await create(schedule, 'new-cron');
  await f.service.tick(); await f.flush();
  assert.equal(f.calls(), 1);
  f.advance(5_000);
  await f.service.command(f.caller, 'update', { id: plan.id, revision: plan.revision, prompt: 'New prompt' }, 'edit-cron');
  await f.service.tick(); await f.flush();
  await f.service.command(f.caller, 'pause', { id: plan.id }, 'pause-cron');
  await f.service.command(f.caller, 'resume', { id: plan.id }, 'resume-cron');
  await f.service.tick(); await f.flush();
  assert.equal(f.calls(), 1, 'the matching minute was already consumed');
  f.advance(24 * 3600_000);
  await f.service.tick(); await f.flush();
  assert.equal(f.calls(), 2, 'the next scheduled minute still runs');
  const once = await create({ kind: 'once', at: f.now() + 1000 }, 'new-once');
  f.advance(1001);
  await f.service.tick(); await f.flush();
  await assert.rejects(f.service.command(f.caller, 'resume', { id: once.id }, 'resume-once'),
    { code: 'automation_no_future_occurrence' });
});

async function sharingFixture(t: TestContext, execution?: Partial<AutomationExecution>) {
  const { Collaboration } = await import('@opencraft/access-control/collaboration');
  const { MembershipStore } = await import('@opencraft/access-control');
  const seenExecutors: string[] = [];
  const removed = new Set<string>();
  let actorStore: ActorStore;
  const f = await fixture(t, {
    executorContext(actorId) {
      const actor = actorStore?.get(actorId);
      if (actor?.enabled && !removed.has(actorId))
        return { actorId, generation: actor.generation, credentialId: null, expiresAt: Date.now() + 60_000 };
    },
    async resolveExisting(serverId, target) {
      return { serverId, target: { ...target, environment: 'host' }, projectId: null,
        permissionProfile: 'read-only', permissionSnapshot: 'scope' };
    },
    async dispatch(_automation, _run, grant) {
      seenExecutors.push(grant.actorId);
      return { state: 'completed' };
    },
    ...execution,
  });
  const human = (subject: string) => f.actors.resolveHuman({
    provider: 'local', subject, displayName: subject, expiresAt: Date.now() + 86_400_000,
  })!;
  actorStore = f.actors;
  const owner = f.context, editor = human('editor'), viewer = human('viewer'), admin = human('admin');
  const membership = new MembershipStore(f.owner);
  membership.setActor(admin.actorId, 'admin', true, owner.actorId);
  membership.close();
  const collaboration = new Collaboration(f.owner, f.actors);
  t.after(() => collaboration.close());
  collaboration.automations = f.service;
  const command = (context: typeof owner, name: string, args: object = {}, idempotencyKey?: string) => {
    collaboration.automations = f.service;
    return collaboration.command(context, { action: 'automation', command: name, arguments: args, idempotencyKey }) as Promise<any>;
  };
  const create = (key: string, name?: string) => command(owner, 'create', {
    serverId: 'server', ...(name === undefined ? {} : { name }), target: { kind: 'existing-conversation', threadId: 'thread', prompt: 'Shared prompt' },
    schedule: { kind: 'once', at: f.now() + 60_000 },
  }, key);
  return { ...f, get service() { return f.service; }, ownerContext: owner, editor, viewer, admin, command, create, seenExecutors, removed };
}

test('automation names are normalized and round-trip through shared list and detail', async t => {
  const f = await sharingFixture(t);
  const { id } = await f.create('named', '  Daily handoff  ');
  assert.equal((await f.command(f.editor, 'show', { id })).name, 'Daily handoff');
  assert.equal((await f.command(f.editor, 'list')).items[0].name, 'Daily handoff');
});

test('automation API: a second Human reads and edits the default shared automation and runs it as its creator', async t => {
  const f = await sharingFixture(t);
  const { command, editor, ownerContext: owner } = f;
  const { id } = await f.create('shared');
  const shown = await command(editor, 'show', { id });
  assert.deepEqual(shown.access, {
    generalAccess: { mode: 'all-members', role: 'editor' },
    members: [{ actorId: owner.actorId, role: 'owner' }],
  });
  assert.equal(shown.effectiveRole, 'editor');
  assert.deepEqual((await command(editor, 'list')).items, [shown]);
  const edit = await command(editor, 'update', { id, revision: shown.revision, prompt: 'Updated prompt' }, 'edit');
  assert.equal(edit.target.prompt, 'Updated prompt');
  assert.equal(edit.creatorActorId, owner.actorId);
  assert.equal((await command(editor, 'pause', { id }, 'pause')).enabled, false);
  assert.equal((await command(editor, 'resume', { id }, 'resume')).enabled, true);
  const run = await command(editor, 'run', { id }, 'run');
  await f.flush();
  const history = await command(editor, 'runs', { id });
  assert.equal(history.effectiveRole, 'editor');
  assert.deepEqual(history.items.map(({ key, state }: AutomationRun) => [key, state]), [[run.key, 'completed']]);
  assert.deepEqual(f.seenExecutors, [owner.actorId]);
});

test('automation API: narrowing hides definitions and runs, enforces roles, and preserves admin access', async t => {
  const f = await sharingFixture(t);
  const { command, editor, viewer, admin, ownerContext: owner } = f;
  const { id } = await f.create('narrow');
  const general = { id, generalAccess: { mode: 'added-members' } };
  const denied = { code: 'automation_role_denied', status: 403 };
  const missing = { code: 'automation_unavailable', status: 404 };
  await assert.rejects(command(editor, 'delete', { id }, 'forbidden-delete'), denied);
  await assert.rejects(command(editor, 'access.set-general', general, 'forbidden-general'), denied);
  await command(editor, 'pause', { id }, 'pause-before-revocation');
  await command(owner, 'access.set-general', general, 'narrow-access');
  assert.deepEqual((await command(editor, 'list')).items, []);
  for (const read of ['show', 'runs', 'access.read']) await assert.rejects(command(editor, read, { id }), missing);
  await assert.rejects(command(editor, 'pause', { id }, 'pause-before-revocation'), missing);
  const addition = { id, actorId: viewer.actorId, role: 'viewer' };
  const access = await command(owner, 'access.add-member', addition, 'add-viewer');
  assert.deepEqual(await command(owner, 'access.add-member', addition, 'add-viewer'), access);
  assert.equal((await command(viewer, 'access.read', { id })).effectiveRole, 'viewer');
  const shown = await command(viewer, 'show', { id });
  assert.deepEqual((await command(viewer, 'list')).items, [shown]);
  assert.deepEqual((await command(viewer, 'runs', { id })).items, []);
  await assert.rejects(command(viewer, 'update', { id, revision: shown.revision, prompt: 'Forbidden' }, 'forbidden-edit'), denied);
  await assert.rejects(command(owner, 'access.remove-member', { id, actorId: owner.actorId }, 'last-owner-remove'),
    { code: 'automation_owner_required' });
  await assert.rejects(command(owner, 'access.set-role', { id, actorId: owner.actorId, role: 'editor' }, 'last-owner-demote'),
    { code: 'automation_owner_required' });
  assert.equal((await command(admin, 'list')).items[0].effectiveRole, 'owner');
  await command(admin, 'access.set-role', { ...addition, role: 'owner' }, 'admin-promote');
  const self = { id, actorId: owner.actorId };
  const ownDemotion = { ...self, role: 'viewer' };
  const demoted = await command(owner, 'access.set-role', ownDemotion, 'demote-self');
  assert.equal(demoted.effectiveRole, 'viewer');
  assert.deepEqual(await command(owner, 'access.set-role', ownDemotion, 'demote-self'), demoted);
  await command(admin, 'access.set-role', { ...self, role: 'owner' }, 'restore-owner');
  const removed = await command(owner, 'access.remove-member', self, 'self-remove');
  assert.equal(removed.effectiveRole, null);
  assert.deepEqual(await command(owner, 'access.remove-member', self, 'self-remove'), removed);
  await assert.rejects(command(owner, 'access.read', { id }), missing);
  const updated = await command(admin, 'access.read', { id });
  assert.deepEqual(updated.members, [{ actorId: viewer.actorId, role: 'owner' }]);
  await command(admin, 'delete', { id }, 'admin-delete');
  assert.deepEqual((await command(viewer, 'list')).items, []);
});

test('automation API: creator-less legacy imports default to all members without inventing an owner', async t => {
  const f = await sharingFixture(t);
  const id = 'import-without-creator';
  writeImportedAutomations(f.owner.database, [{
    id, serverId: 'server', projectId: null, creatorActorId: '', grantId: '', revision: 1, enabled: false,
    blockedReason: 'authorization_required', permissionProfile: '', concurrencyPolicy: 'skip',
    failurePolicy: { consecutiveFailures: 3 }, createdAt: f.now(),
    target: { kind: 'existing-conversation', threadId: 'thread', environment: 'host', prompt: 'Imported prompt' },
    schedule: { kind: 'imported', nextRunAt: null, anchorAt: f.now(), intervalMinutes: null,
      timeZone: 'UTC', calendar: null, window: null },
    legacy: { scheduleId: id, status: 'paused', createdBy: null, permissions: null, skills: [] },
  }], []);
  for (const actor of [f.ownerContext, f.editor, f.viewer]) {
    assert.deepEqual(await f.command(actor, 'access.read', { id }), {
      id, generalAccess: { mode: 'all-members', role: 'editor' }, members: [], effectiveRole: 'editor',
    });
    assert.deepEqual((await f.command(actor, 'list')).items.map((task: Automation) => task.id), [id]);
  }
  assert.equal((await f.command(f.admin, 'access.read', { id })).effectiveRole, 'owner');
});

test('automation API: the private conversation creator can take over a creator-less legacy import', async t => {
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  const f = await sharingFixture(t);
  const access = new ThreadAccessStore(f.owner, f.actors);
  t.after(() => access.close());
  const { command, ownerContext: owner, editor, admin } = f;
  access.created('server', 'thread', owner, 'private');
  const id = 'private-import-without-creator';
  const runKey = importedRunKey(id, 'legacy-occurrence');
  const nextRunAt = f.now() + 60_000;
  writeImportedAutomations(f.owner.database, [{
    id, serverId: 'server', projectId: null, creatorActorId: '', grantId: '', revision: 1, enabled: false,
    reviewRunKey: runKey, blockedReason: 'executor_unavailable', permissionProfile: 'read-only', concurrencyPolicy: 'skip',
    failurePolicy: { consecutiveFailures: 3 }, createdAt: f.now(),
    target: { kind: 'existing-conversation', threadId: 'thread', environment: 'host', prompt: 'Private imported prompt' },
    schedule: { kind: 'imported', nextRunAt, anchorAt: nextRunAt, intervalMinutes: 1,
      timeZone: 'UTC', calendar: null, window: null },
    legacy: { scheduleId: id, status: 'active', createdBy: null, permissions: null, skills: [] },
  }], [{
    key: runKey, occurrenceId: 'legacy-occurrence', automationId: id, revision: 1,
    state: 'unknown', at: f.now() - 1, result: { legacy: { state: 'unknown' } },
  }]);

  assert.deepEqual((await command(editor, 'list')).items, []);
  for (const name of ['show', 'access.take-over'])
    await assert.rejects(command(editor, name, { id }, 'unrelated-takeover'), { code: 'automation_unavailable', status: 404 });

  const imported = await command(owner, 'show', { id });
  assert.equal(imported.privateTarget, true);
  assert.equal(imported.executorActorId, null);
  assert.equal(imported.effectiveRole, 'owner');
  assert.deepEqual(await command(owner, 'access.read', { id }), {
    id, generalAccess: { mode: 'added-members' }, members: [{ actorId: owner.actorId, role: 'owner' }], effectiveRole: 'owner',
  });
  const adminView = await command(admin, 'show', { id });
  assert.equal(adminView.effectiveRole, 'owner');
  assert.equal(adminView.reviewRunKey, undefined);
  assert.equal(adminView.reviewRequired, true);
  for (const name of ['runs', 'reconcile'])
    await assert.rejects(command(admin, name, { id }), { code: 'automation_unavailable', status: 404 });
  await assert.rejects(command(admin, 'review', { id, runKey }, 'admin-review'), { code: 'automation_review_conflict' });
  assert.deepEqual((await command(admin, 'list')).items.map((task: Automation) => task.id), [id]);
  await assert.rejects(command(admin, 'access.take-over', { id }, 'admin-takeover'), { code: 'automation_private_target' });

  assert.equal((await command(owner, 'runs', { id })).items[0].key, runKey);
  await command(owner, 'review', { id, runKey }, 'owner-review');
  const takenOver = await command(owner, 'access.take-over', { id }, 'owner-takeover');
  assert.equal(takenOver.executorActorId, owner.actorId);
  assert.equal(takenOver.enabled, true);
  f.advance(60_000);
  await f.service.tick();
  await f.flush();
  assert.deepEqual(f.seenExecutors, [owner.actorId]);
  await assert.rejects(command(editor, 'show', { id }), { code: 'automation_unavailable', status: 404 });
});

test('automation API: a conversation made private stops sharing its attached automation', async t => {
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  const f = await sharingFixture(t);
  const access = new ThreadAccessStore(f.owner, f.actors);
  t.after(() => access.close());
  const owner = f.ownerContext;
  access.created('server', 'thread', owner);
  const { id } = await f.create('target-privacy');
  assert.equal((await f.command(f.editor, 'show', { id })).effectiveRole, 'editor');
  access.set('server', 'thread', 'private', 1, owner);
  assert.deepEqual((await f.command(f.editor, 'list')).items, []);
  for (const command of ['show', 'runs', 'access.read'])
    await assert.rejects(f.command(f.editor, command, { id }), { code: 'automation_unavailable', status: 404 });
  await assert.rejects(f.command(owner, 'access.add-member', { id, actorId: f.editor.actorId, role: 'viewer' }, 'share-private'),
    { code: 'automation_private_target' });
});

test('automation API: a fenced Owner can stop a private automation and an admin can read and delete it', async t => {
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  const f = await sharingFixture(t);
  const access = new ThreadAccessStore(f.owner, f.actors);
  t.after(() => access.close());
  const ref = ['server', 'thread'] as const;
  access.created(...ref, f.viewer);
  const { id } = await f.create('subsequently-private-target');
  const { command, ownerContext: owner, admin, editor } = f;
  await command(owner, 'pause', { id }, 'public-pause');
  const before = await command(owner, 'resume', { id }, 'public-resume');
  access.set(...ref, 'private', 1, f.viewer);
  assert.equal((await command(admin, 'show', { id })).effectiveRole, 'owner');
  for (const actor of [owner, editor, f.viewer]) {
    assert.deepEqual((await command(actor, 'list')).items, []);
    await assert.rejects(command(actor, 'show', { id }), { code: 'automation_unavailable' });
    await assert.rejects(command(actor, 'runs', { id }), { code: 'automation_unavailable' });
  }
  const paused = await command(owner, 'pause', { id }, 'private-pause');
  assert.deepEqual(paused, { id, enabled: false, revision: before.revision + 1 });
  assert.deepEqual(await command(owner, 'pause', { id }, 'private-pause'), paused);
  const prior = await command(owner, 'pause', { id }, 'public-pause');
  assert.deepEqual(Object.keys(prior).sort(), ['enabled', 'id', 'revision']);
  for (const actor of [editor, f.viewer]) {
    await assert.rejects(command(actor, 'pause', { id }, 'editor-pause'), { code: 'automation_unavailable' });
    await assert.rejects(command(actor, 'delete', { id }, 'editor-delete'), { code: 'automation_unavailable' });
  }
  const deleted = await command(admin, 'delete', { id }, 'admin-delete-fenced');
  assert.deepEqual(deleted, { id, enabled: false, revision: paused.revision + 1 });
  assert.deepEqual(await command(admin, 'delete', { id }, 'admin-delete-fenced'), deleted);
  access.set(...ref, 'shared', 2, f.viewer);
  assert.deepEqual((await command(owner, 'list')).items, []);
});

test('automation API: default Editor can replay their own demotion after the target becomes private', async t => {
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  const f = await sharingFixture(t);
  const access = new ThreadAccessStore(f.owner, f.actors);
  t.after(() => access.close());
  const ref = ['server', 'thread'] as const;
  access.created(...ref, f.viewer);
  const { id } = await f.create('shared-demotion');
  await f.command(f.admin, 'access.add-member', { id, actorId: f.editor.actorId, role: 'owner' }, 'other-owner');
  const self = { id, actorId: f.ownerContext.actorId, role: 'viewer' };
  const moved = await f.command(f.ownerContext, 'access.set-role', self, 'self-demote-shared');
  assert.equal(moved.effectiveRole, 'editor');
  assert.deepEqual(await f.command(f.ownerContext, 'access.set-role', self, 'self-demote-shared'), moved);
  access.set(...ref, 'private', 1, f.viewer);
  await assert.rejects(f.command(f.ownerContext, 'access.read', { id }), { code: 'automation_unavailable' });
  assert.deepEqual(await f.command(f.ownerContext, 'access.set-role', self, 'self-demote-shared'), moved);
});

test('automation API: deleting a private-target automation retires uncertain runs without retrying them', async t => {
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  let inspections = 0;
  let authorityId: string | undefined;
  const f = await sharingFixture(t, {
    async dispatch(_automation, _run, _grant, delegation) {
      authorityId = delegation?.id;
      return { state: 'unknown' };
    },
    async inspect() { inspections++; return { state: 'unknown' }; },
  });
  const access = new ThreadAccessStore(f.owner, f.actors);
  t.after(() => access.close());
  const ref = ['server', 'thread'] as const;
  access.created(...ref, f.viewer);
  const { id } = await f.create('uncertain-target');
  const { key } = await f.command(f.ownerContext, 'run', { id }, 'uncertain-run');
  await f.flush();
  const before = await f.command(f.ownerContext, 'show', { id });
  assert.equal(before.reviewRunKey, key);
  assert.ok(authorityId);
  await assert.rejects(f.command(f.admin, 'delete', { id }, 'delete-before-privacy'), { code: 'automation_reconciliation_required' });
  access.set(...ref, 'private', 1, f.viewer);
  assert.deepEqual(await f.command(f.admin, 'delete', { id }, 'retire-uncertain'),
    { id, enabled: false, revision: before.revision + 1 });
  assert.equal((await f.service.checkDelegation(authorityId)).valid, false);
  const inspectionsAtDelete = inspections;
  await f.service.tick();
  assert.equal(inspections, inspectionsAtDelete);
  assert.deepEqual((await f.worker.automation('unknownRuns', {}, f.now())).filter(run => run.key === key)
    .map(run => ({ state: run.state, reviewedAt: run.reviewedAt })), [{ state: 'unknown', reviewedAt: f.now() }]);
});

test('automation API: old authorization pauses clear on restart and the next occurrence dispatches without a grant', async t => {
  const f = await sharingFixture(t);
  const tasks = ['authorization_required', 'grant_revoked', 'permissions_changed'].map((reason, index): Automation => ({
    id: 'old-auth-' + index, serverId: 'server', projectId: null, creatorActorId: f.ownerContext.actorId, grantId: 'obsolete',
    revision: 1, enabled: false, blockedReason: reason as Automation['blockedReason'], permissionProfile: '',
    concurrencyPolicy: 'skip', failurePolicy: { consecutiveFailures: 3 }, createdAt: f.now(),
    target: { kind: 'existing-conversation', threadId: 'thread', environment: 'host', prompt: 'Previously blocked' },
    schedule: { kind: 'once', at: f.now() + 60_000 },
  }));
  writeImportedAutomations(f.owner.database, tasks, []);
  await f.restart();
  f.advance(60_000);
  await f.service.tick();
  await f.flush();
  for (const { id } of tasks) {
    assert.equal((await f.command(f.editor, 'show', { id })).blockedReason, undefined);
    const { items } = await f.command(f.editor, 'runs', { id });
    assert.deepEqual(items.map((run: AutomationRun) => [run.state, run.grantId]), [['completed', undefined]]);
  }
  assert.deepEqual(f.seenExecutors, tasks.map(() => f.ownerContext.actorId));
});

test('automation API: a disabled or no longer admitted executor pauses and an Editor can take over', async t => {
  for (const mode of ['disabled', 'not admitted'] as const) await t.test(mode, async t => {
    const f = await sharingFixture(t);
    const { id } = await f.create('old-executor');
    if (mode === 'disabled') f.actors.setEnabled(f.ownerContext.actorId, false, f.admin.actorId);
    else f.removed.add(f.ownerContext.actorId);
    await f.service.tick();
    const paused = await f.command(f.editor, 'show', { id });
    assert.equal(paused.enabled, false);
    assert.equal(paused.blockedReason, 'executor_unavailable');
    assert.equal(paused.executorActorId, f.ownerContext.actorId);
    await assert.rejects(f.command(f.editor, 'resume', { id }, 'resume-unavailable'), { code: 'executor_unavailable' });
    const takeover = () => f.command(f.editor, 'access.take-over', { id }, 'take-over');
    const changed = await takeover();
    assert.deepEqual(await takeover(), changed);
    assert.equal(changed.executorActorId, f.editor.actorId);
    assert.equal(changed.enabled, true);
    assert.equal(changed.effectiveRole, 'editor');
    assert.equal((await f.command(f.editor, 'show', { id })).creatorActorId, f.ownerContext.actorId);
    assert.equal((await f.command(f.editor, 'show', { id })).blockedReason, undefined);
    f.advance(60_000);
    await f.service.tick();
    await f.flush();
    assert.deepEqual(f.seenExecutors, [f.editor.actorId]);
  });
});

test('automation API: taking over fences an upgrade-era queued input, even if the original executor takes it back', async t => {
  const f = await sharingFixture(t);
  const id = 'previous-version-allocation', grantId = 'previous-version-grant', authorityId = 'pending-input-authority';
  const target = { kind: 'new-conversation' as const, environment: 'host', cwd: '/work', prompt: 'Old queued input' };
  const previous: Automation = {
    id, serverId: 'server', projectId: null, creatorActorId: f.ownerContext.actorId, grantId, revision: 1,
    enabled: true, schedule: { kind: 'once', at: f.now() + 60_000 }, target, permissionProfile: ':read-only',
    concurrencyPolicy: 'skip', failurePolicy: { consecutiveFailures: 3 }, createdAt: f.now(),
  };
  const key = automationRunKey(id, 1, 'previously-queued');
  // Seed the durable form written by the old release: the queued occurrence
  // references its grant, and has no per-occurrence executor binding.
  writeImportedAutomations(f.owner.database, [previous], [{
    key, automationId: id, revision: 1, occurrenceId: 'previously-queued', state: 'running', grantId, at: f.now(),
  }]);
  f.owner.database.prepare('INSERT INTO automation_grants VALUES(?,?,?,?,?,?,NULL,?)').run(
    grantId, 'server', '', f.ownerContext.actorId, f.ownerContext.generation,
    JSON.stringify({ taskId: id, target, permissionProfile: ':read-only', permissionSnapshot: 'old' }), f.now(),
  );
  f.owner.database.prepare('INSERT INTO automation_delegations VALUES(?,?,?)').run(authorityId, key, grantId);

  assert.equal((await f.service.checkDelegation(authorityId)).valid, true);
  assert.equal((await f.command(f.editor, 'access.take-over', { id }, 'replace-legacy-executor')).executorActorId, f.editor.actorId);
  assert.equal((await f.service.checkDelegation(authorityId)).valid, false);
  assert.equal((await f.command(f.ownerContext, 'access.take-over', { id }, 'restore-legacy-executor')).executorActorId, f.ownerContext.actorId);
  assert.equal((await f.service.checkDelegation(authorityId)).valid, false);
});

test('automation API: sharing a retargeted automation cannot expose or acknowledge its private review', async t => {
  const { ThreadAccessStore } = await import('@opencraft/access-control/thread-access');
  const f = await sharingFixture(t, {
    async dispatch() { return { state: 'unknown' }; },
    async inspect() { return { state: 'unknown' }; },
  });
  const access = new ThreadAccessStore(f.owner, f.actors);
  t.after(() => access.close());
  access.created('server', 'thread', f.ownerContext, 'private');
  const { id } = await f.create('private-review');
  const { key } = await f.command(f.ownerContext, 'run', { id }, 'private-unknown');
  await f.flush();
  const paused = await f.command(f.ownerContext, 'show', { id });
  assert.equal(paused.reviewRunKey, key);
  await f.command(f.ownerContext, 'update', {
    id, revision: paused.revision, reference: { serverId: 'server', threadId: 'shared' },
  }, 'share-new-target');
  await f.command(f.ownerContext, 'access.set-general', { id, generalAccess: { mode: 'all-members', role: 'editor' } }, 'allow-editors');
  const shown = await f.command(f.editor, 'show', { id });
  const { items } = await f.command(f.editor, 'list');
  assert.equal(shown.reviewRunKey, undefined);
  assert.equal(shown.reviewRequired, true);
  assert.deepEqual(items[0], shown);
  assert.deepEqual((await f.command(f.editor, 'runs', { id })).items, []);
  assert.deepEqual((await f.command(f.editor, 'reconcile', { id })).items, []);
  await assert.rejects(f.command(f.editor, 'review', { id, runKey: key }, 'review-hidden'), { code: 'automation_review_conflict' });
  await assert.rejects(f.command(f.editor, 'resume', { id }, 'resume-unreviewed'), { code: 'automation_reconciliation_required' });
  await f.command(f.ownerContext, 'review', { id, runKey: key }, 'review-own');
  assert.equal((await f.command(f.editor, 'resume', { id }, 'resume-reviewed')).enabled, true);
});

test('automation API: admission lost during run preparation is reported as an unavailable executor', async t => {
  const f = await sharingFixture(t, {
    async prepareConversation(_execution, context) {
      f.removed.add(context.actorId);
      throw Object.assign(new Error('Admission removed while checking the target'), { code: 'automation_resource_denied' });
    },
  });
  const { id } = await f.create('executor-left-during-preparation');
  await f.command(f.editor, 'run', { id }, 'run-before-executor-left');
  await f.flush();
  const shown = await f.command(f.editor, 'show', { id });
  assert.equal(shown.enabled, false);
  assert.equal(shown.blockedReason, 'executor_unavailable');
  assert.deepEqual(f.seenExecutors, []);
});
