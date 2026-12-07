import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { CodexOwnerConnection } from '../../apps/agent-bridge-host/src/codex-owner';
import { CodexBridgeRuntime } from '../../apps/agent-bridge-host/src/codex-runtime';

const environment={OPENCRAFT_THREAD_CLI:'reserved-execution-launcher',PATH:'reserved-path'};
const settings={sandbox:{type:'workspaceWrite',writableRoots:['/allowed'],networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true},approvalPolicy:'on-request',approvalsReviewer:'user',model:'fixture',reasoningEffort:'low'};
function fixture(options:{history?:boolean;headerUnmaterialized?:boolean;duringRead?:(owner:CodexOwnerConnection,includeTurns:boolean)=>boolean|void}={}) {
  const calls:{method:string;params:any}[]=[];
  let loaded=true,history=options.history??false;
  const owner=new CodexOwnerConnection('/unused','unused',()=>{},()=>{},()=>{});
  (owner as any).write=(frame:any)=>{
    calls.push(frame);queueMicrotask(()=>{
      const reply=(result:any)=>(owner as any).receive({id:frame.id,result});
      if(frame.method==='thread/start')return reply({...settings,thread:{id:'native',status:{type:'idle'},turns:[]}});
      if(frame.method==='thread/turns/list'){
        assert.equal(frame.params.itemsView,'notLoaded');
        if(options.headerUnmaterialized)return (owner as any).receive({id:frame.id,error:{code:-32600,message:'thread native is not materialized yet; thread/turns/list is unavailable before first user message'}});
        if(options.duringRead?.(owner,true))history=true;
        if(!history)return (owner as any).receive({id:frame.id,error:{code:-32601,message:'list_turns is not supported yet'}});
        return reply({data:[{id:'existing',items:[],itemsView:'notLoaded'}],nextCursor:null});
      }
      if(frame.method==='thread/read'){
        if(options.duringRead?.(owner,frame.params.includeTurns===true))history=true;
        if(frame.params.includeTurns&&!history)return (owner as any).receive({id:frame.id,error:{code:-32600,message:'thread native is not materialized yet; includeTurns is unavailable before first user message'}});
        return reply({thread:{status:{type:loaded?'idle':'notLoaded'},turns:frame.params.includeTurns&&history?[{id:'existing'}]:[]}});
      }
      if(frame.method==='thread/resume'){if(!history)return (owner as any).receive({id:frame.id,error:{code:-32600,message:'no rollout found for thread id native'}});return reply(settings);}
      if(frame.method==='thread/unsubscribe'){loaded=false;return reply({status:'unsubscribed'});}
      if(frame.method==='turn/start'){
        history=true;
        const count=calls.filter(c=>c.method==='turn/start').length;
        return reply({turn:{id:count===1?'first-turn':`turn-${count}`}});
      }
      reply({});
    });
  };
  const frames:any[]=[];
  const runtime=new CodexBridgeRuntime(owner,f=>frames.push(f));
  const create=async(config:Record<string,unknown>={}, cliEnvironment:Record<string,string> | null=environment)=>{
    await runtime.handle({jsonrpc:'2.0',id:'init',method:'initialize',params:{protocolVersion:1,grammarRange:{min:1,max:1}}});
    await runtime.handle({jsonrpc:'2.0',id:'create',method:'session/create',params:{threadId:'canonical',...(cliEnvironment ? {cliEnvironment} : {}),native:{cwd:'/workspace',sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user',config:{model_reasoning_effort:'low',...config}}}});
    assert.equal(frames.find(f=>f.id==='create').error,undefined);
  };
  return {owner,calls,frames,runtime,create};
}

test('first admitted Turn uses creation-installed namespace, preserving identity and permissions without native mutations',async()=>{
  const f=fixture();await f.create();
  await f.runtime.handle({jsonrpc:'2.0',id:'start',method:'turn/start',params:{threadId:'canonical',native:{input:[{type:'text',text:'hello'}]},cliEnvironment:environment}});
  assert.equal(f.frames.find(r=>r.id==='start').error,undefined);
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
  assert.ok(!f.calls.some(c=>['thread/resume','thread/unsubscribe','thread/delete','thread/settings/update'].includes(c.method)));
  const native=f.calls.find(c=>c.method==='thread/start')!.params;
  assert.deepEqual(native.config['shell_environment_policy.set'],environment);
  assert.equal(native.config.model_reasoning_effort,'low');assert.equal(native.historyMode,'legacy');
  assert.equal(native.sandbox,'workspace-write');assert.equal(native.approvalPolicy,'on-request');assert.equal(native.approvalsReviewer,'user');
  assert.equal(f.runtime.adapter.nativeSession('canonical'),'native');
  const identities=f.frames.filter(r=>r.method==='thread/identity');
  assert.equal(identities.length,1);assert.equal(identities[0].params.providerThreadId,'native');
});

test('Native unmaterialized Turn-header diagnostic preserves the installed first-Turn configuration', async () => {
  const f=fixture({headerUnmaterialized:true});await f.create();
  await f.owner.configureExecution('native',environment);
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  assert.ok(f.calls.some(c=>c.method==='thread/turns/list'));
  assert.ok(!f.calls.some(c=>['thread/resume','thread/unsubscribe','thread/settings/update'].includes(c.method)));
});

test('an unmaterialized first Turn installs fresh Git and personal environment before input without full history',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'codex-first-turn-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const path=join(root,'rollout.jsonl');
  const f=fixture({headerUnmaterialized:true});
  const write=(f.owner as any).write;
  let persisted=false,loaded=true;
  (f.owner as any).write=(frame:any)=>{
    if(frame.method==='thread/read'){f.calls.push(frame);assert.notEqual(frame.params.includeTurns,true);return queueMicrotask(()=>(f.owner as any).receive({id:frame.id,result:{thread:{id:'native',path,section:null,status:{type:loaded?'idle':'notLoaded'},ephemeral:false}}}));}
    if(frame.method==='thread/section/move'){
      f.calls.push(frame);
      assert.equal(frame.params.sectionId,'opencraft:materialize-only');
      void writeFile(path,'{"type":"session_meta"}\n').then(()=>{persisted=true;(f.owner as any).receive({id:frame.id,error:{code:-32600,message:'section opencraft:materialize-only does not exist'}});});return;
    }
    if(frame.method==='thread/unsubscribe')loaded=false;
    if(frame.method==='thread/resume'){f.calls.push(frame);return queueMicrotask(()=>(f.owner as any).receive({id:frame.id,result:{...settings,thread:{id:'native'}}}));}
    return write(frame);
  };
  await f.create();
  const delivery={key:'turn-environment',locator:{kind:'turn',hostId:'local-codex',threadId:'native',inputId:'first'}};
  const git={...environment,GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'user.name',GIT_CONFIG_VALUE_0:'fixture'};
  await f.owner.configureExecution('native',git,Date.now()+5000,null,delivery);
  await f.owner.request('turn/start',{threadId:'native',input:[{type:'text',text:'hello'}]});
  const resume=f.calls.filter(c=>c.method==='thread/resume').at(-1)!;
  assert.deepEqual(resume.params.config['shell_environment_policy.set'],git);
  assert.deepEqual(resume.params.__opencraftEnvironmentLaunch,delivery);
  assert.equal(persisted,true);
  assert.ok(!f.calls.some(c=>c.method==='thread/read'&&c.params.includeTurns));
  assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
  assert.equal(f.calls.filter(c=>c.method==='thread/unsubscribe').length,1);
  assert.equal(resume.params.sandbox,'workspace-write');
  assert.equal(resume.params.approvalPolicy,settings.approvalPolicy);
  assert.equal(resume.params.approvalsReviewer,settings.approvalsReviewer);
  const restored=f.calls.find(c=>c.method==='thread/settings/update')!.params;
  assert.deepEqual(restored.sandboxPolicy,settings.sandbox);
  assert.equal(restored.approvalPolicy,settings.approvalPolicy);
  assert.equal(restored.approvalsReviewer,settings.approvalsReviewer);
});

for(const scenario of [
  {name:'sectioned allocation',section:{id:'kept'},fork:false,unmaterialized:true},
  {name:'missing section evidence',section:undefined,fork:false,unmaterialized:true},
  {name:'fork allocation',section:null,fork:true,unmaterialized:true},
  {name:'unsupported turn listing without a rollout',section:null,fork:false,unmaterialized:false},
]) test(`first-Turn materialization refuses ${scenario.name} without moving its section`,async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'codex-first-turn-refusal-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const f=fixture({headerUnmaterialized:scenario.unmaterialized});
  const write=(f.owner as any).write;
  (f.owner as any).write=(frame:any)=>{
    if(frame.method==='thread/read'){
      f.calls.push(frame);assert.notEqual(frame.params.includeTurns,true);
      return queueMicrotask(()=>(f.owner as any).receive({id:frame.id,result:{thread:{id:'native',path:join(root,'missing.jsonl'),section:scenario.section,status:{type:'idle'},ephemeral:false}}}));
    }
    if(frame.method==='thread/fork'){
      f.calls.push(frame);
      return queueMicrotask(()=>(f.owner as any).receive({id:frame.id,result:{...settings,thread:{id:'native',status:{type:'idle'},turns:[]}}}));
    }
    return write(frame);
  };
  if(scenario.fork)await f.owner.request('thread/fork',{threadId:'source',excludeTurns:true,config:{'shell_environment_policy.set':environment}});
  else await f.create();
  await assert.rejects(f.owner.configureExecution('native',{...environment,GIT_CONFIG_COUNT:'0'}),/cliUnavailable/);
  assert.ok(!f.calls.some(c=>['thread/section/move','thread/unsubscribe','thread/resume','turn/start'].includes(c.method)));
});

test('a created thread with materialized history keeps native identity and the existing resume path',async()=>{
  const f=fixture({history:true});await f.create();
  await f.owner.configureExecution('native',environment);
  assert.ok(f.calls.some(c=>c.method==='thread/turns/list'&&c.params.itemsView==='notLoaded'));
  assert.ok(!f.calls.some(c=>c.method==='thread/read'&&c.params.includeTurns));
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  assert.equal(f.calls.filter(c=>c.method==='thread/resume').length,2);
  const apply=f.calls.filter(c=>c.method==='thread/resume').at(-1)!.params;
  assert.equal(apply.threadId,'native');assert.equal(apply.approvalPolicy,'on-request');
  const restore=f.calls.find(c=>c.method==='thread/settings/update')!.params;
  assert.deepEqual(restore.sandboxPolicy,settings.sandbox);assert.equal(restore.approvalsReviewer,'user');
});

test('a native Turn observed during the history read defeats creation evidence',async()=>{
  let notified=false;
  const f=fixture({duringRead(owner,includeTurns){if(includeTurns&&!notified){notified=true;(owner as any).receive({method:'turn/started',params:{threadId:'native',turn:{id:'external'}}});}}});
  await f.create();await assert.rejects(f.owner.configureExecution('native',environment));
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  assert.equal(f.calls.filter(c=>c.method==='thread/resume').length,1);
  assert.ok(!f.calls.some(c=>c.method==='turn/start'));
});

test('different first-Turn environment refuses before input, without permanently fencing a safe retry',async()=>{
  const f=fixture();await f.create();
  await assert.rejects(f.owner.configureExecution('native',{...environment,OPENCRAFT_THREAD_CLI:'wrong'}),/cliUnavailable/);
  await f.owner.configureExecution('native',environment);
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  assert.ok(!f.calls.some(c=>['turn/start','thread/settings/update','thread/unsubscribe'].includes(c.method)));
});

test('an expired preparation deadline cannot mutate or lock the initial allocation',async()=>{
  const f=fixture();await f.create();const before=f.calls.length;
  await assert.rejects(f.owner.configureExecution('native',environment,Date.now()-1),/cliUnavailable/);
  assert.equal(f.calls.length,before);
  await f.owner.configureExecution('native',environment);
});

test('an initial MCP configuration must match the already-installed reservation',async()=>{
  const f=fixture();await f.create();
  await assert.rejects(f.owner.configureExecution('native',environment,undefined,{url:'http://127.0.0.1:1/mcp',http_headers:{Authorization:'uninstalled'}}),/cliUnavailable/);
  await f.owner.configureExecution('native',environment,undefined,null);
  assert.ok(!f.calls.some(c=>c.method==='thread/resume'||c.method==='thread/settings/update'));
});


test('first-Turn preparation never rewrites a named permission profile',async()=>{
  const f=fixture();
  await f.owner.request('thread/start',{cwd:'/workspace',permissions:'restricted-profile',config:{'shell_environment_policy.set':environment}});
  await f.owner.configureExecution('native',environment);
  assert.equal(f.calls[0].params.permissions,'restricted-profile');
  assert.ok(!f.calls.some(c=>['thread/settings/update','thread/resume','thread/unsubscribe','thread/delete'].includes(c.method)));
});

test('an explicitly refused native first input keeps its known configuration for a safe retry',async()=>{
  const f=fixture();await f.create();
  const write=(f.owner as any).write;
  (f.owner as any).write=(frame:any)=>frame.method==='turn/start'
    ?queueMicrotask(()=>(f.owner as any).receive({id:frame.id,error:{code:-32602,message:'invalid input'}}))
    :write(frame);
  await assert.rejects(f.owner.request('turn/start',{threadId:'native',input:[]}));
  await f.owner.configureExecution('native',environment);
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  assert.ok(!f.calls.some(c=>c.method==='thread/resume'));
});


test('installing the initial launcher preserves unrelated explicit shell environment settings',async()=>{
  const f=fixture();await f.create({'shell_environment_policy.set':{EXPLICIT_SETTING:'kept'}});
  await f.owner.configureExecution('native',environment);
  assert.equal(f.calls.find(c=>c.method==='thread/start')!.params.config['shell_environment_policy.set'].EXPLICIT_SETTING,'kept');
  assert.ok(!f.calls.some(c=>c.method==='thread/resume'));
});

test('busy and unrelated native history failures cannot authorize a first Turn',async()=>{
  for(const mode of ['busy','unknown'] as const){
    const f=fixture();await f.create();const write=(f.owner as any).write;
    (f.owner as any).write=(frame:any)=>{
      if(frame.method!=='thread/read')return write(frame);
      queueMicrotask(()=>(f.owner as any).receive(mode==='busy'
        ?{id:frame.id,result:{thread:{status:{type:'active'}}}}
        :{id:frame.id,error:{code:-32000,message:'history unavailable'}}));
    };
    await assert.rejects(f.owner.configureExecution('native',environment));
    assert.ok(!f.calls.some(c=>['turn/start','thread/resume','thread/settings/update','thread/unsubscribe'].includes(c.method)));
  }
});

test('closing an empty session removes its creation evidence',async()=>{
  const f=fixture();await f.create();await f.runtime.handle({jsonrpc:'2.0',id:'close',method:'session/close',params:{threadId:'canonical'}});
  assert.equal(f.frames.find(r=>r.id==='close').error,undefined);
  await assert.rejects(f.owner.configureExecution('native',environment));
  assert.equal(f.calls.filter(c=>c.method==='thread/resume').length,1);
});

test('a preauthorized platform tool keeps its creation-installed first-Turn approval policy',async()=>{
  const f=fixture(),configuration={url:'http://127.0.0.1:1/mcp',http_headers:{Authorization:'reserved'},tools:{approved_read:{approval_mode:'approve'}}};
  await f.create({'mcp_servers.opencraft_session':configuration});
  await f.owner.configureExecution('native',environment,undefined,configuration);
  assert.deepEqual(f.calls.find(c=>c.method==='thread/start')!.params.config['mcp_servers.opencraft_session'],configuration);
  assert.ok(!f.calls.some(c=>['thread/resume','thread/settings/update'].includes(c.method)));
});


test('session MCP is installed for first and resumed turns without installing a shell launcher', async () => {
  const f = fixture();
  const mcp = (turn: string) => ({url:'http://127.0.0.1:1/mcp',
    http_headers:{Authorization:'synthetic-' + turn},tools:{automation_create_new:{approval_mode:'approve'}}});
  await f.create({'mcp_servers.opencraft_session': mcp('first')}, null);
  await f.runtime.handle({
    jsonrpc:'2.0', id:'first', method:'turn/start',
    params:{threadId:'canonical',native:{input:[{type:'text',text:'fixture'}]},sessionMcp:mcp('first'),reportAutomationSmoke:true},
  });
  const reply = f.frames.find(row=>row.id==='first');
  assert.equal(reply.error, undefined);
  assert.deepEqual(reply.result.opencraftShellCliSmoke, { launcher:false,connection:false,pathEntry:false });
  await f.owner.configureExecution('native', {}, Date.now()+5_000, mcp('second'));
  const creation = f.calls.find(row=>row.method==='thread/start')!.params.config;
  const resumed = f.calls.find(row=>row.method==='thread/resume' && row.params.config)!.params.config;
  for (const [turn, config] of [['first', creation], ['second', resumed]] as const) {
    assert.deepEqual(config['mcp_servers.opencraft_session'], mcp(turn));
    assert.equal(config['shell_environment_policy.set'], undefined);
  }
});

for (const remainsActive of [false, true]) test(
  remainsActive ? 'a continuation refuses a native thread that stays active without submitting input'
    : 'a continuation waits for a just-completed native turn to become idle before refreshing MCP',
  async () => {
  const f = fixture();
  await f.create({}, null);
  const start = (id: string, sessionMcp: Record<string, unknown> | undefined) => f.runtime.handle({
    jsonrpc: '2.0', id, method: 'turn/start',
    params: { threadId: 'canonical', native: { input: [{ type: 'text', text: id }] },
      sessionMcp, cliPreparationDeadlineMs: Date.now() + 5000 },
  });
  await start('first', undefined);
  assert.equal(f.frames.find(r => r.id === 'first').error, undefined);
  f.runtime.notification('turn/completed', { threadId: 'native', turn: { id: 'first-turn', status: 'completed' } });

  const mcp = { url: 'http://127.0.0.1:1/mcp' };
  const write = (f.owner as any).write;
  let observedActive = false;
  (f.owner as any).write = (frame: any) => {
    if (frame.method === 'thread/read' && (!observedActive || remainsActive)) {
      observedActive = true;
      f.calls.push(frame);
      return queueMicrotask(() => (f.owner as any).receive({
        id: frame.id, result: { thread: { status: { type: 'active' } } },
      }));
    }
    return write(frame);
  };
  const startedAt = performance.now();
  await start('continuation', mcp);

  assert.ok(observedActive);
  const reply = f.frames.find(r => r.id === 'continuation');
  assert.equal(f.calls.filter(c => c.method === 'turn/start' && c.params.input[0].text === 'continuation').length, remainsActive ? 0 : 1);
  if (remainsActive) {
    assert.equal(reply.error.kind, 'unsupported');
    assert.equal(reply.error.data.nativeConfiguration.stage, 'wait-for-idle');
    assert.equal(reply.error.data.nativeConfiguration.nativeStatus, 'active');
    assert.equal(reply.error.data.nativeConfiguration.category, 'native-busy');
    assert.ok(performance.now() - startedAt < 3500, 'wait is bounded separately from the preparation deadline');
    assert.ok(!f.calls.some(c => c.method === 'thread/resume' || c.method === 'thread/unsubscribe'));
    return;
  }
  assert.equal(reply.error, undefined);
  assert.equal(reply.result.turn.id, 'turn-2');
  assert.deepEqual(f.calls.find(c => c.method === 'thread/resume' && c.params.config)?.params.config,
    { 'mcp_servers.opencraft_session': mcp });
});

test('a thread read in the first moments of a session answers with no turns for both native refusals, and fails for others',async()=>{
  const refusals:[number,string,boolean][]=[
    [-32600,'thread native is not materialized yet; includeTurns is unavailable before first user message',true],
    [-32601,'list_turns is not supported yet',true],
    [-32603,'failed to read thread: thread-store internal error: failed to read session metadata D:\\state\\sessions\\rollout-native.jsonl: rollout at D:\\state\\sessions\\rollout-native.jsonl is empty',true],
    [-32603,'failed to read thread: thread-store internal error: failed to read session metadata D:\\x.jsonl: permission denied',false],
    [-32601,'thread/read is not supported',false],
  ];
  for(const [code,message,answered] of refusals){
    const owner=new CodexOwnerConnection('/unused','unused',()=>{},()=>{},()=>{});
    // Exercise read classification against the fixture's in-memory native transport.
    owner.readHistory = owner.request.bind(owner);
    const reads:boolean[]=[];
    (owner as any).write=(frame:any)=>queueMicrotask(()=>{
      reads.push(frame.params.includeTurns===true);
      if(frame.params.includeTurns)return (owner as any).receive({id:frame.id,error:{code,message}});
      (owner as any).receive({id:frame.id,result:{thread:{id:'native',status:{type:'active'}}}});
    });
    const frames:any[]=[];
    const runtime=new CodexBridgeRuntime(owner,f=>frames.push(f));
    await runtime.handle({jsonrpc:'2.0',id:'init',method:'initialize',params:{protocolVersion:1,grammarRange:{min:1,max:1}}});
    runtime.adapter.bind('canonical','native');
    await runtime.handle({jsonrpc:'2.0',id:'read',method:'history/read',params:{threadId:'canonical',view:'thread',includeTurns:true}});
    const reply=frames.find(f=>f.id==='read');
    if(answered){
      assert.deepEqual(reply.result.thread,{id:'native',status:{type:'active'},turns:[]},message);
      assert.deepEqual(reads,[true,false]);
    } else assert.ok(reply.error && !reply.result,message);
  }
});

test('on Windows an empty new rollout makes even the metadata read wait, then the read answers',async()=>{
  const empty='failed to read thread: thread-store internal error: failed to read session metadata D:\\s\\rollout.jsonl: rollout at D:\\s\\rollout.jsonl is empty';
  const owner=new CodexOwnerConnection('/unused','unused',()=>{},()=>{},()=>{});
  owner.readHistory = owner.request.bind(owner);
  let reads=0;
  (owner as any).write=(frame:any)=>queueMicrotask(()=>{
    // The first three reads meet the empty rollout; then the first line is written.
    if(++reads<=3)return (owner as any).receive({id:frame.id,error:{code:-32603,message:empty}});
    (owner as any).receive({id:frame.id,result:{thread:{id:'native',turns:frame.params.includeTurns?[{id:'first'}]:undefined}}});
  });
  const frames:any[]=[];
  const runtime=new CodexBridgeRuntime(owner,f=>frames.push(f));
  await runtime.handle({jsonrpc:'2.0',id:'init',method:'initialize',params:{protocolVersion:1,grammarRange:{min:1,max:1}}});
  runtime.adapter.bind('canonical','native');
  await runtime.handle({jsonrpc:'2.0',id:'read',method:'history/read',params:{threadId:'canonical',view:'thread',includeTurns:true}});
  // full, metadata (both empty), a pause, full (empty), metadata readable: no turns yet.
  assert.deepEqual(frames.find(f=>f.id==='read').result.thread,{id:'native',turns:[]});
  assert.equal(reads,4);
  // A rollout that stays empty fails the read in the end instead of waiting forever.
  reads=-1e6;
  await runtime.handle({jsonrpc:'2.0',id:'stuck',method:'history/read',params:{threadId:'canonical',view:'thread',includeTurns:true}});
  assert.ok(frames.find(f=>f.id==='stuck').error);
});

test('a timed-out large-rollout resume or settings update recovers on retry once native confirms idle while preserving permissions',async()=>{
  for(const stage of ['notLoaded-apply','restore-settings'] as const){
    let loaded=stage==='restore-settings';
    let attempts=0;
    const calls:{method:string;params:any}[]=[];
    const owner=new CodexOwnerConnection('/unused','unused',()=>{},()=>{},()=>{});
    (owner as any).write=(frame:any)=>{
      calls.push(frame);
      queueMicrotask(()=>{
        const reply=(result:any)=>(owner as any).receive({id:frame.id,result});
        if(frame.method==='thread/read')return reply({thread:{id:'native',status:{type:loaded?'idle':'notLoaded'},turns:[{id:'t1'}]}});
        if(frame.method==='thread/unsubscribe'){loaded=false;return reply({status:'unsubscribed'});}
        if(frame.method==='thread/resume'){
          if(frame.params.config&&stage==='notLoaded-apply'&&++attempts===1)return;
          loaded=true;
          return reply({...settings,thread:{id:'native',status:{type:'idle'},turns:[]}});
        }
        if(frame.method==='thread/settings/update'){
          if(stage==='restore-settings'&&++attempts===1)return;
          return reply({});
        }
        reply({});
      });
    };
    await assert.rejects(
      owner.configureExecution('native',environment,Date.now()+(stage==='restore-settings'?350:40)),
      (error:any)=>error?.kind==='unknown-outcome' && error?.diagnostic.category==='rpc-timeout'
        && error.diagnostic.stage===(stage==='notLoaded-apply'?'apply-tools':'restore-settings'),
    );
    await owner.configureExecution('native',environment,Date.now()+2000);
    const apply=calls.filter(c=>c.method==='thread/resume'&&c.params.config).at(-1)!.params;
    assert.deepEqual(apply.config['shell_environment_policy.set'],environment);
    if(stage==='restore-settings'){
      const restored=calls.filter(c=>c.method==='thread/settings/update').at(-1)!.params;
      assert.deepEqual(restored.sandboxPolicy,settings.sandbox);
      assert.equal(restored.approvalsReviewer,'user');
    }
  }
});

test('forked session with existing parent turns uses fork-installed CLI and MCP reservation on first Turn without unsubscribe or resume', async () => {
  const mcpConfig = {
    url: 'http://127.0.0.1:1/mcp',
    http_headers: { Authorization: 'Bearer fork-reserved-mcp' },
    tools: { approved_read: { approval_mode: 'approve' } },
  };
  const calls: { method: string; params: any }[] = [];
  let forkTurns = [{ id: 'parent-turn-1' }, { id: 'parent-turn-2' }];
  let forkLoaded = true;
  const owner = new CodexOwnerConnection('/unused', 'unused', () => {}, () => {}, () => {});
  (owner as any).write = (frame: any) => {
    calls.push(frame);
    queueMicrotask(() => {
      const reply = (result: any) => (owner as any).receive({ id: frame.id, result });
      if (frame.method === 'thread/start') {
        return reply({ ...settings, thread: { id: 'native-parent', status: { type: 'idle' }, turns: [] } });
      }
      if (frame.method === 'thread/fork') {
        return reply({
          ...settings,
          thread: { id: 'native-fork', parentThreadId: 'native-parent', status: { type: 'idle' }, turns: forkTurns },
        });
      }
      if (frame.method === 'thread/turns/list') return reply({ data: forkTurns.map(turn => ({ ...turn, items: [], itemsView: 'notLoaded' })), nextCursor: null });
      if (frame.method === 'thread/read') {
        return reply({
          thread: {
            id: frame.params.threadId,
            status: { type: forkLoaded ? 'idle' : 'notLoaded' },
            turns: frame.params.includeTurns ? forkTurns : [],
          },
        });
      }
      if (frame.method === 'thread/unsubscribe') {
        forkLoaded = false;
        return reply({ status: 'unsubscribed' });
      }
      if (frame.method === 'thread/resume') {
        forkLoaded = true;
        return reply({ ...settings, thread: { id: frame.params.threadId, status: { type: 'idle' }, turns: forkTurns } });
      }
      if (frame.method === 'turn/start') {
        forkTurns = [...forkTurns, { id: 'fork-turn-1' }];
        return reply({ turn: { id: 'fork-turn-1' } });
      }
      reply({});
    });
  };
  const frames: any[] = [];
  const runtime = new CodexBridgeRuntime(owner, f => frames.push(f));
  await runtime.handle({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: 1, grammarRange: { min: 1, max: 1 } } });
  await runtime.handle({
    jsonrpc: '2.0',
    id: 'create-parent',
    method: 'session/create',
    params: { threadId: 'parent-route', native: { cwd: '/workspace' } },
  });
  await runtime.handle({
    jsonrpc: '2.0',
    id: 'fork-child',
    method: 'session/fork',
    params: {
      threadId: 'fork-route',
      sourceThreadId: 'parent-route',
      cliEnvironment: environment,
      native: { config: { 'mcp_servers.opencraft_session': mcpConfig } },
    },
  });
  assert.equal(frames.find(f => f.id === 'fork-child').error, undefined);
  const forkCall = calls.find(c => c.method === 'thread/fork')!;
  assert.equal(forkCall.params.historyMode, undefined, 'thread/fork does not inject unsupported historyMode');
  assert.deepEqual(forkCall.params.config['shell_environment_policy.set'], environment);
  assert.deepEqual(forkCall.params.config['mcp_servers.opencraft_session'], mcpConfig);

  const beforeStartCount = calls.length;
  await runtime.handle({
    jsonrpc: '2.0',
    id: 'start-fork',
    method: 'turn/start',
    params: {
      threadId: 'fork-route',
      native: { input: [{ type: 'text', text: 'first forked turn' }] },
      cliEnvironment: environment,
      sessionMcp: mcpConfig,
    },
  });
  assert.equal(frames.find(f => f.id === 'start-fork').error, undefined);
  const firstTurnCalls = calls.slice(beforeStartCount).map(c => c.method);
  assert.ok(!firstTurnCalls.includes('thread/unsubscribe'), 'fork first turn never unsubscribes native runtime');
  assert.ok(!firstTurnCalls.includes('thread/resume'), 'fork first turn never reloads native runtime');
  assert.ok(!firstTurnCalls.includes('thread/settings/update'), 'fork first turn never rewrites settings');
  assert.ok(firstTurnCalls.includes('turn/start'));

  // Subsequent configureExecution with an identical applied configuration also skips unsubscribe/resume;
  // changing environment or MCP triggers refreshCodexExecutionConfiguration.
  const nextEnv = { OPENCRAFT_THREAD_CLI: 'turn-2-launcher', PATH: 'turn-2-path' };
  await owner.configureExecution('native-fork', nextEnv, Date.now() + 5000, null);
  assert.equal(calls.filter(c => c.method === 'thread/unsubscribe').length, 1);
  const afterApply = calls.length;
  await owner.configureExecution('native-fork', nextEnv, Date.now() + 5000, null);
  assert.deepEqual(
    calls.slice(afterApply).map(c => c.method),
    ['thread/read'],
    'unchanged applied configuration on an idle session verifies status without unsubscribe/resume',
  );
  // If Codex Core evicted the session to notLoaded, configureExecution reloads it cleanly.
  forkLoaded = false;
  await owner.configureExecution('native-fork', nextEnv, Date.now() + 5000, null);
  assert.equal(calls.filter(c => c.method === 'thread/resume' && c.params.config).length, 2);
});

test('forked session whose history advanced externally after fork invalidates fork evidence and refreshes configuration', async () => {
  const calls: { method: string; params: any }[] = [];
  let loaded = true;
  const owner = new CodexOwnerConnection('/unused', 'unused', () => {}, () => {}, () => {});
  (owner as any).write = (frame: any) => {
    calls.push(frame);
    queueMicrotask(() => {
      const reply = (result: any) => (owner as any).receive({ id: frame.id, result });
      if (frame.method === 'thread/fork') {
        return reply({ ...settings, thread: { id: 'native-fork', status: { type: 'idle' }, turns: [{ id: 't1' }] } });
      }
      if (frame.method === 'thread/turns/list') return reply({ data: calls.filter(c => c.method === 'thread/turns/list').length === 1
        ? [{ id: 't1' }] : [{ id: 't1' }, { id: 'external-turn' }], nextCursor: null });
      if (frame.method === 'thread/read') {
        return reply({
          thread: {
            id: 'native-fork',
            status: { type: loaded ? 'idle' : 'notLoaded' },
            turns: frame.params.includeTurns ? [{ id: 't1' }, { id: 'external-turn' }] : [],
          },
        });
      }
      if (frame.method === 'thread/unsubscribe') {
        loaded = false;
        return reply({ status: 'unsubscribed' });
      }
      if (frame.method === 'thread/resume') {
        loaded = true;
        return reply({ ...settings, thread: { id: 'native-fork', status: { type: 'idle' }, turns: [] } });
      }
      reply({});
    });
  };
  await owner.request('thread/fork', { threadId: 'parent', config: { 'shell_environment_policy.set': environment } });
  await owner.configureExecution('native-fork', environment, Date.now() + 5000);
  assert.equal(calls.filter(c => c.method === 'thread/unsubscribe').length, 1);
  assert.equal(calls.filter(c => c.method === 'thread/resume' && c.params.config).length, 1);
});
