import { encodeConversationRef } from '../../packages/appserver-protocol/src/collaboration';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ActorStore } from '../../packages/access-control/src/actors';
import { ThreadAccessStore, ThreadAccessSession, THREAD_ACCESS_SET, THREAD_ACCESS_READ } from '../../packages/access-control/src/thread-access';
import { Collaboration } from '../../packages/access-control/src/collaboration';
import { parsePrincipal } from '../../packages/identity-core/src/index';
import { LEGACY_THREAD_PARTICIPANTS_CHANGED, LEGACY_THREAD_PARTICIPANTS_LIST, THREAD_PARTICIPANTS_CHANGED, THREAD_PARTICIPANTS_LIST } from '../../plugins/thread-participants/src/contract';

async function fixture(t: any, spaces?: { allows(actorId: string | undefined, serverId: string, threadId: string): boolean }) {
  const dir = await mkdtemp(join(tmpdir(),'thread-access-'));
  const actors = new ActorStore(join(dir,'actors.sqlite'));
  const human = (subject: string) => actors.resolveHuman(parsePrincipal({provider:'local',subject,displayName:subject,expiresAt:Date.now()+60_000}));
  const alice = human('alice'), bob = human('bob');
  let store = new ThreadAccessStore(join(dir,'policy.sqlite'),actors,{spaces});
  const sessions: ThreadAccessSession[] = [];
  const lane = (context: typeof alice | undefined, server = 'server') => {
    const out: any[] = [];
    const session = new ThreadAccessSession(store,(_id,override) => override ?? server,context,frame => out.push(JSON.parse(frame)));
    sessions.push(session);
    return {session,out, async request(method: string,params: unknown = {},id = 1) {
      const consumed = await session.receive(JSON.stringify({id,method,params}));
      return {consumed,response:out.findLast(row => row.id === id)};
    }, result(id: number,result: unknown) { const frame = session.project(JSON.stringify({id,result})); return frame === null ? null : JSON.parse(frame); }};
  };
  t.after(async () => { for(const s of sessions)s.close();store.close();actors.close();await rm(dir,{recursive:true,force:true}); });
  return {dir,actors,alice,bob,lane,get store(){return store;},restart(){store.close();store=new ThreadAccessStore(join(dir,'policy.sqlite'),actors);}};
}

test('only immutable creator can change policy; unknown historical and anonymous conversations cannot be claimed',async t => {
  const f = await fixture(t); f.store.created('server','thread',f.alice);
  assert.throws(() => f.store.set('server','thread','private',1,f.bob));
  assert.throws(() => f.store.set('server','legacy','private',1,f.alice));
  f.store.created('server','anonymous');f.store.created('server','anonymous',f.alice);
  assert.equal(f.store.projection('server','anonymous',f.alice).canChangeAccess,false);
  f.store.created('server','thread',f.bob);
  assert.equal(f.store.read('server','thread').creatorActorId,f.alice.actorId);
  f.store.set('server','thread','private',1,f.alice);
  assert.equal(f.store.allows('server','thread',f.bob),false);
  assert.equal(f.store.allows('server','thread',f.alice),true);
  assert.equal(f.store.allows('server','thread'),false);
  assert.equal(f.store.allows('other-server','thread',f.bob),true);
  assert.throws(() => f.store.set('server','thread','shared',1,f.alice), /refresh/);
  f.restart();assert.equal(f.store.read('server','thread').accessMode,'private');
});

test('creation uses trusted context, fork is independent and client creator fields confer no ownership',async t => {
  const f = await fixture(t), alice=f.lane(f.alice),bob=f.lane(f.bob);
  await alice.request('thread/start',{creatorActorId:f.bob.actorId});
  alice.result(1,{thread:{id:'parent',name:'parent'}});
  f.store.set('server','parent','private',1,f.alice);
  await bob.request('thread/start');bob.result(1,{thread:{id:'child',parentThreadId:'parent'}});
  assert.equal(f.store.read('server','child').accessMode,'shared');
  assert.equal(f.store.read('server','parent').creatorActorId,f.alice.actorId);
});

test('private metadata is absent from list, search, pinned discovery and loaded IDs; empty pages remain valid',async t => {
  const f=await fixture(t),bob=f.lane(f.bob);f.store.created('server','secret',f.alice);f.store.set('server','secret','private',1,f.alice);
  for (const method of ['thread/list','thread/search','opencraft/thread-pins/list','thread/loaded/list']) {
    await bob.request(method);
    const secret=method==='thread/loaded/list'?'secret':method==='thread/search'?{thread:{id:'secret',name:'SECRET'},snippet:'SECRET'}:{id:'secret',name:'SECRET'};
    assert.deepEqual(bob.result(1,{data:[secret],nextCursor:null,totalCount:1}).result,{data:[],nextCursor:null});
  }
  await bob.request('thread/list');assert.deepEqual(bob.result(1,{data:[{id:'visible',name:'Visible'},{id:'secret',name:'SECRET'}],nextCursor:'opaque'}).result.data,[{id:'visible',name:'Visible',accessMode:'shared',engineServerId:'server'}]);
  await bob.request('thread/searchOccurrences',{threadId:'visible'});
  assert.equal(bob.result(1,{data:[{turnId:'turn',snippet:'match'}]}).result.data.length,1);
});

test('direct reads and writes reject before native execution; async results and subscriptions are revoked',async t => {
  const f=await fixture(t),bob=f.lane(f.bob),fresh=f.lane(f.bob);f.store.created('server','secret',f.alice);
  await bob.request('thread/read',{threadId:'secret'});bob.result(1,{thread:{id:'secret',name:'SECRET'}});
  await bob.request('thread/turns/list',{threadId:'secret'},2);
  f.store.set('server','secret','private',1,f.alice);
  assert.equal(bob.out.some(row=>row.method==='opencraft/thread-access/revoked'),true);
  assert.equal(fresh.out.some(row=>row.params?.threadId==='secret'),false,'unseen visitors learn no private ID');
  assert.equal(bob.result(2,{data:[{text:'SECRET'}]}).error.code,-32004);
  assert.equal(bob.session.project(JSON.stringify({method:'thread/name/updated',params:{threadId:'secret',name:'SECRET'}})),null);
  assert.equal(bob.session.project(JSON.stringify({method:'opencraft/thread-catalog/changed',params:{change:{type:'upsert',thread:{id:'secret',name:'SECRET'}}}})),null);
  for(const method of ['thread/read','thread/name/set','turn/start','thread/queue/list','thread/delete']) {
    const result=await bob.request(method,{threadId:'secret'});assert.equal(result.consumed,true);assert.equal(result.response.error.code,-32004);
  }
  assert.equal(JSON.stringify(bob.out).includes('SECRET'),false);
});

test('server computes canChangeAccess, checks CAS, and reopening does not grant another editor',async t => {
  const f=await fixture(t),alice=f.lane(f.alice),bob=f.lane(f.bob);f.store.created('server','thread',f.alice);
  assert.equal((await bob.request(THREAD_ACCESS_READ,{threadId:'thread'})).response.result.canChangeAccess,false);
  assert.equal((await bob.request(THREAD_ACCESS_SET,{threadId:'thread',accessMode:'private',expectedRevision:1})).response.error.code,-32004);
  assert.equal((await alice.request(THREAD_ACCESS_SET,{threadId:'thread',accessMode:'private',expectedRevision:1})).response.result.revision,2);
  assert.equal((await alice.request(THREAD_ACCESS_SET,{threadId:'thread',accessMode:'shared',expectedRevision:1})).response.error.code,-32009);
  assert.equal((await alice.request(THREAD_ACCESS_SET,{threadId:'thread',accessMode:'shared',expectedRevision:2})).response.result.accessMode,'shared');
  assert.equal(f.store.projection('server','thread',f.bob).canChangeAccess,false);
});

test('task links and participant batches cannot expose private metadata; another server remains independent',async t=>{
  const f=await fixture(t),bob=f.lane(f.bob);f.store.created('server','secret',f.alice);f.store.set('server','secret','private',1,f.alice);
  assert.equal((await bob.request('opencraft/ioa/thread-participants/list',{threadIds:['secret']})).consumed,true);
  await bob.request('tasks/read');
  const result=bob.result(1,{title:'Independent task',conversations:[{serverId:'server',threadId:'secret',title:'SECRET'},{serverId:'other',threadId:'secret',title:'Other'}]});
  assert.equal(JSON.stringify(result).includes('SECRET'),false);
  assert.equal(result.result.conversations.length,1);
});

test('only readers of a Thread can list or observe its participants, under the core name and the alias',async t=>{
  const f=await fixture(t),alice=f.lane(f.alice),bob=f.lane(f.bob);
  f.store.created('server','secret',f.alice);f.store.set('server','secret','private',1,f.alice);f.store.created('server','open',f.alice);
  for (const method of [THREAD_PARTICIPANTS_LIST,LEGACY_THREAD_PARTICIPANTS_LIST]) {
    const denied=await bob.request(method,{threadIds:['open','secret']});
    assert.equal(denied.consumed,true,'one unreadable Thread denies the whole batch before the Host');
    assert.equal(denied.response.error.data.code,'THREAD_NOT_FOUND');
    assert.equal((await bob.request(method,{threadIds:['open']})).consumed,false,'a shared Thread reaches the Host');
    assert.equal((await alice.request(method,{threadIds:['secret']})).consumed,false,'the creator reads their private Thread');
  }
  for (const method of [THREAD_PARTICIPANTS_CHANGED,LEGACY_THREAD_PARTICIPANTS_CHANGED]) {
    const frame=JSON.stringify({method,params:{threadId:'secret',revision:2}});
    assert.equal(bob.session.project(frame),null,'non-readers learn no private change');
    assert.notEqual(alice.session.project(frame),null);
  }
});

test('cross-conversation tools obey private policy even with an existing explicit grant',async t=>{
  const f=await fixture(t);f.store.created('server','secret',f.alice);f.store.set('server','secret','private',1,f.alice);
  const execution:any={hostId:'h',serverId:'server'};
  const service=new Collaboration(join(f.dir,"collaboration.sqlite"),f.actors,execution,Date.now,()=>true,undefined,(context,ref)=>f.store.allows(ref.serverId,ref.threadId,context));
  t.after(()=>service.close());
  assert.equal(service.conversationAllowed(f.alice,{serverId:'server',threadId:'secret'},'conversation.read'),true);
  assert.equal(service.conversationAllowed(f.bob,{serverId:'server',threadId:'secret'},'conversation.read'),false);
  f.actors.setGrant(f.bob.actorId,encodeConversationRef({serverId:'server',threadId:'secret'}),'conversation.read',true,f.alice.actorId);
  assert.equal(service.conversationAllowed(f.bob,{serverId:'server',threadId:'secret'},'conversation.read'),false);
});

test('revoked approval responses and uncorrelated directory responses cannot bypass access',async t=>{
  const f=await fixture(t),bob=f.lane(f.bob);f.store.created('server','thread',f.alice);
  assert.ok(bob.session.project(JSON.stringify({id:'approval',method:'item/commandExecution/requestApproval',params:{threadId:'thread',command:'synthetic'}})));
  f.store.set('server','thread','private',1,f.alice);
  assert.equal(await bob.session.receive(JSON.stringify({id:'approval',result:{decision:'accept'}})),true);
  assert.equal(bob.session.project(JSON.stringify({id:'unmatched',result:{data:[{id:'thread',name:'SECRET'}]}})),null);
  await bob.request('thread/read',{threadId:'missing'},99);
  const missing=bob.session.project(JSON.stringify({id:99,error:{code:-32600,message:'Thread missing not found',data:{code:'THREAD_NOT_FOUND'}}}));
  assert.equal(JSON.parse(missing!).error.code,-32004);
});


test('catalog categories use trusted policy for paged lists and upserts, never provider hints', async t => {
  const f=await fixture(t),alice=f.lane(f.alice),bob=f.lane(f.bob);
  f.store.created('server','mine',f.alice); f.store.set('server','mine','private',1,f.alice);
  const rows=[{id:'mine',cwd:'/work',updatedAt:1,accessMode:'shared'},{id:'public',cwd:'/work',updatedAt:2,accessMode:'private'}];
  await alice.request('thread/list');
  const own=alice.result(1,{data:structuredClone(rows),nextCursor:'page2'}).result;
  assert.deepEqual(own.data.map((row:any)=>[row.id,row.accessMode]),[['mine','private'],['public','shared']]);
  assert.equal(own.nextCursor,'page2');
  await bob.request('thread/list');
  assert.deepEqual(bob.result(1,{data:structuredClone(rows)}).result.data.map((row:any)=>[row.id,row.accessMode]),[['public','shared']]);
  const upsert=JSON.stringify({method:'opencraft/thread-catalog/changed',params:{change:{type:'upsert',thread:rows[0]}}});
  assert.equal(JSON.parse(alice.session.project(upsert)!).params.change.thread.accessMode,'private');
  assert.equal(bob.session.project(upsert),null);
  f.store.set('server','mine','shared',2,f.alice);
  assert.equal(JSON.parse(alice.session.project(upsert)!).params.change.thread.accessMode,'shared');
});

test('directory creation relation is per authenticated reader and overrides provider claims', async t => {
  const f=await fixture(t), alice=f.lane(f.alice), bob=f.lane(f.bob), anonymous=f.lane(undefined);
  f.store.created('server','new',f.alice);
  const row={id:'new',cwd:'/synthetic',updatedAt:2,createdAt:1,createdByViewer:true};
  for(const [lane,expected] of [[alice,true],[bob,false],[anonymous,undefined]] as const) {
    await lane.request('thread/list');
    assert.equal(lane.result(1,{data:[row],nextCursor:null}).result.data[0].createdByViewer,expected);
    const notification=lane.session.project(JSON.stringify({method:'opencraft/thread-catalog/changed',params:{change:{type:'upsert',thread:row}}}));
    assert.equal(JSON.parse(notification!).params.change.thread.createdByViewer,expected);
  }
  await alice.request('thread/list');
  assert.equal(alice.result(1,{data:[{...row,id:'unknown'}],nextCursor:null}).result.data[0].createdByViewer,undefined,'absence is unknown, never a provider assertion');
  f.store.set('server','new','private',1,f.alice);
  assert.equal(bob.session.project(JSON.stringify({method:'opencraft/thread-catalog/changed',params:{change:{type:'upsert',thread:row}}})),null,'relationship never grants access');
});

test('handoff rejects another human private source before native creation and inherits owner visibility',async t=>{
  const f=await fixture(t),alice=f.lane(f.alice),bob=f.lane(f.bob);
  f.store.created('server','private-source',f.alice);f.store.set('server','private-source','private',1,f.alice);
  const params={agentId:'codex',handoffSource:{threadId:'private-source'}};
  const refused=await bob.request('thread/start',params);
  assert.equal(refused.consumed,true);assert.equal(refused.response.error.code,-32004);
  assert.equal((await f.lane(undefined).request('thread/start',params)).consumed,true);
  assert.equal((await alice.request('thread/start',params)).consumed,false);
  assert.equal(alice.result(1,{thread:{id:'new-codex'}}).result.thread.id,'new-codex');
  assert.equal(f.store.read('server','new-codex').accessMode,'private');
  assert.equal(f.store.read('server','new-codex').creatorActorId,f.alice.actorId);
  assert.equal((await bob.request('thread/read',{threadId:'new-codex'},2)).consumed,true);
  f.restart();assert.equal(f.store.allows('server','new-codex',f.bob),false);
});

test('handoff rechecks the source at receipt delivery and never copies source content to another user',async t=>{
  const f=await fixture(t),alice=f.lane(f.alice),bob=f.lane(f.bob);
  f.store.created('server','source',f.alice);
  assert.equal((await bob.request('thread/start',{handoffSource:{threadId:'source'}})).consumed,false);
  f.store.set('server','source','private',1,f.alice);
  assert.equal(bob.result(1,{thread:{id:'new-thread',preview:'secret'}}).error.code,-32004);
  assert.equal(JSON.stringify(bob.out).includes('secret'),false);
  assert.equal((await alice.request('thread/start',{handoffSource:{threadId:'source',serverId:'foreign'}},3)).consumed,true);
});

test('automation definition keeps its shared target without granting thread access', async t => {
  const f = await fixture(t, { allows: actorId => actorId !== f.bob.actorId });
  const bob = f.lane(f.bob);
  f.store.created('server', 'shared-target', f.alice);
  const args = { action: 'automation', command: 'show', arguments: { id: 'automation' } };
  const definition = { id: 'automation', effectiveRole: 'viewer', serverId: 'server',
    target: { kind: 'existing-conversation', threadId: 'shared-target', prompt: 'Prepare a digest' } };
  assert.equal((await bob.request('thread/read', { threadId: 'shared-target' }, 1)).response.error.code, -32004);
  assert.equal((await bob.request('opencraft/collaboration', args, 2)).consumed, false);
  assert.deepEqual(bob.result(2, definition).result, definition);

  assert.equal((await bob.request('opencraft/collaboration', args, 3)).consumed, false);
  f.store.set('server', 'shared-target', 'private', 1, f.alice);
  assert.equal(bob.result(3, definition).error.code, -32004);
});
