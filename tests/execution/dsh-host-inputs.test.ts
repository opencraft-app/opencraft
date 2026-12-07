import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionCapabilities } from '../../packages/session-capabilities/src/index.js';
import { SessionCapabilityMcp, capabilitySigningKey } from '../../packages/session-capabilities/src/mcp.js';
import { fileKeyMaterial } from '@opencraft/secret-storage/file';
import { RemoteSessionCapabilities } from '../../packages/session-capabilities/src/remote.js';
import { DshCapabilityBroker } from '../../apps/local-agent-host/src/dsh-capability-broker.js';
import { DshExecutionAuthority } from '../../apps/local-agent-host/src/dsh-execution-authority.js';
import { DshAppServerAdapter } from '../../apps/local-agent-host/src/dsh-appserver-adapter.js';
import { dshHostInputs } from '../../apps/local-agent-host/src/dsh-host-inputs.js';
import { handleHostInput } from '../../apps/local-agent-host/src/host-input-http.js';
import { attachDshHost } from '../../apps/headless-server/src/server-deployment/dsh-host-client.mjs';
import { assembleWorkspaceHost } from '../../apps/headless-server/src/assembly/workspace-host.mjs';
import { fenceMaintenanceHostInputs } from '@opencraft/host-recovery/maintenance-inputs';
import { openPlatformMaintenance, platformMaintenanceHost } from '../../apps/headless-server/src/platform-maintenance-routing.mjs';
import type { HostInputReceipt } from '@opencraft/appserver-protocol/host-inputs';

const hostOwner={connectionId:'host-input',identity:{id:'host-input',username:'Host input'}};
const browser={connectionId:'browser',identity:{id:'human',username:'Human'}};
const signal=()=>new AbortController().signal;

test('the independent Host closes an unclaimed maintenance input after lost delivery without replaying it', {timeout: 20_000}, async t => {
 const directory = await mkdtemp(join(tmpdir(), 'maintenance-host-settlement-'));
 t.after(() => rm(directory, { recursive: true, force: true }));
 const { promise: started, resolve: start } = Promise.withResolvers<void>();
 const { promise: allowedToFinish, resolve: finish } = Promise.withResolvers<void>();
 const { promise: settlementArrived, resolve: arriving } = Promise.withResolvers<void>();
 t.after(() => finish());
 const accepted = new Map<string, HostInputReceipt>();
 let nativeStarts = 0;
 const native = {
   async receipt(_threadId: string, inputId: string) { return accepted.get(inputId) ?? null; },
   async submit(_threadId: string, inputId: string) {
     nativeStarts++;
     start();
     await allowedToFinish;
     const receipt = { state: 'delivered', turnId: 'new-turn' } as const;
     accepted.set(inputId, receipt);
     return receipt;
   },
 };
 const rebuildHost = () => fenceMaintenanceHostInputs(join(directory, 'host'), native);
 let host = rebuildHost();
 const inFlight = `maintenance:${'1'.repeat(64)}`;
 const token = 'fixture-maintenance-host';
 const server = createServer((request, response) => {
   if (request.url === '/health') {
     response.end(JSON.stringify({ok: true, engine: 'dsh', pid: process.pid, enginePid: process.pid, hostInputs: 1, storage: []}));
     return;
   }
   void handleHostInput(request, response, token, {
     ...host,
     settleMaintenance(threadId, inputId) {
       const receipt = host.settleMaintenance(threadId, inputId);
       if (inputId === inFlight) arriving();
       return receipt;
     },
   }, () => true);
 });
 await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
 t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
 const websocketUrl = `ws://127.0.0.1:${(server.address() as { port: number }).port}/rpc?token=${token}`;
 const { inputs } = await attachDshHost(async () => ({schemaVersion: 1, pid: process.pid, dataDirectory: directory, websocketUrl}), directory);
 const ref = { serverId: 'fixture-dsh', threadId: 'private', turnId: 'interrupted' };
 let delayed: Parameters<typeof inputs.submit> | undefined;
 let reconnecting = true;
 const engineInputs = {
   ...inputs,
   async settleMaintenance(threadId: string, inputId: string) {
     if (reconnecting) {
       reconnecting = false;
       throw Error('Host was unavailable while the Gateway tried to settle');
     }
     return inputs.settleMaintenance(threadId, inputId);
   },
   async submit(...args: Parameters<typeof inputs.submit>) {
     delayed = args;
     throw Error('Gateway could not connect; the Host did not receive the send');
   },
 };
 const realHost = platformMaintenanceHost({
   conversationExecution: { serverForThread: () => ref.serverId, hostForServer: () => 'fixture-host',
     directory: () => ({ servers: [{ serverId: ref.serverId, engine: 'dsh' }] }) },
   engineInputs: async () => engineInputs,
   appHost: () => { throw Error('test supplies the interrupted native turn'); },
   codexHost: () => undefined,
 });
 const service = () => openPlatformMaintenance({
   dataDirectory: join(directory, 'gateway'), instanceId: 'fixture', actorStore: {},
   actorCollaboration: { async executionContext() { return { originalTurn: false }; }, async prepareMaintenanceExecution() {} },
   async auditPlatformAdmin() {},
   maintenanceHost: async target => ({ ...await realHost(target),
     async maintenanceObserve(_threadId: string, afterRestart: boolean) {
       return { id: ref.turnId, state: afterRestart ? 'interrupted' : 'active' };
     },
   }),
 });
 const admin = { context: {actorId: 'fixture-admin'}, assertCurrent() {}, async audit() {} } as any;
 const id = 'a'.repeat(32);
 await service().register(id, [ref], admin);
 await assert.rejects(service().resume(id, ref, admin), {code: 'maintenance_receipt_pending'});
 const result = await service().resume(id, ref, admin);
 assert.equal(result.status, 'failed');
 assert.equal('reason' in result && result.reason, 'delivery_failed');
 assert.deepEqual(await service().read(id, admin), { entries: [result] });
 assert.deepEqual(await service().resume(id, ref, admin), result);
 await service().register('b'.repeat(32), [ref], admin);
 assert.equal(nativeStarts, 0);
 assert.ok(delayed);
 host = rebuildHost();
 assert.deepEqual(await inputs.submit(...delayed), { state: 'discarded', turnId: null });
 assert.equal(nativeStarts, 0);

 const submission = inputs.submit(ref.threadId, inFlight, 'continue', () => true, undefined, undefined, ref.turnId);
 await started;
 const settlement = inputs.settleMaintenance(ref.threadId, inFlight);
 await settlementArrived;
 finish();
 assert.deepEqual(await settlement, await submission);
 assert.deepEqual(await inputs.settleMaintenance(ref.threadId, inFlight), { state: 'delivered', turnId: 'new-turn' });
 const unconfirmed = `maintenance:${'2'.repeat(64)}`;
 accepted.set(unconfirmed, { state: 'unknown', turnId: null });
 assert.deepEqual(await inputs.settleMaintenance(ref.threadId, unconfirmed), { state: 'unknown', turnId: null });
 assert.equal(nativeStarts, 1);
});

test('independent DSH consumes signed session tools, preserves browser owner and reconnects to successor MCP',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'dsh-host-input-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const capabilities=new SessionCapabilities();let allowed=true,calls=0;
 const tool={name:'im_reply',description:'Reply',inputSchema:{type:'object',properties:{}}};
 capabilities.register({id:'im.reply',tools:session=>allowed&&session.serverId==='server:fixture:dsh'&&session.threadId==='same'?[tool]:[],async call(){calls++;return {delivered:true};}});
 const key=await capabilitySigningKey(fileKeyMaterial(directory));
 const options={descriptorPath:join(directory,'session-capabilities.json'),authorizeInput:(session:any,id:string)=>allowed&&session.serverId==='server:fixture:dsh'&&session.threadId==='same'&&id==='actor-input:one'};
 let mcp=new SessionCapabilityMcp(capabilities,key,undefined,options);await mcp.listen();t.after(()=>mcp.close());
 const remote=new RemoteSessionCapabilities(directory,'server:fixture:dsh');await remote.refresh('same');assert.equal(remote.tools('same')[0]?.name,'im_reply');
 const broker=new DshCapabilityBroker(undefined,remote);t.after(()=>broker.close());broker.allowHostExecution(hostOwner);
 let request:any;broker.register('same',browser,[{type:'function',name:'browser_probe',description:'Probe',inputSchema:{type:'object'}}],frame=>{request=frame;});
 assert.deepEqual(broker.list('same').map(tool=>tool.name),['im_reply','browser_probe']);
 const pending=broker.invoke('same','turn','browser_probe',{},signal(),hostOwner);
 assert.equal(broker.respond(hostOwner,request.id,{}),false);broker.respond(browser,request.id,{success:true});assert.deepEqual(await pending,{success:true});
 await assert.rejects(broker.invoke('same','turn','browser_probe',{},signal(),{...hostOwner}),/owner/);
 broker.disconnect(browser);assert.equal((await broker.invoke('same','turn','im_reply',{},signal(),hostOwner) as any).success,true);assert.equal(calls,1);
 const foreign=new RemoteSessionCapabilities(directory,'server:fixture:pi');await foreign.refresh('same');assert.deepEqual(foreign.tools('same'),[]);
 assert.equal(await foreign.authorizeInput('same','actor-input:one'),false);assert.equal(await remote.authorizeInput('same','actor-input:one'),true);
 allowed=false;assert.equal(await remote.authorizeInput('same','actor-input:one'),false);assert.equal((await remote.call('same','im_reply',{},signal())).success,false);assert.equal(calls,1);
 await mcp.close();await remote.refresh('same');assert.deepEqual(remote.tools('same'),[]);assert.equal(await remote.authorizeInput('same','actor-input:one'),false);
 allowed=true;mcp=new SessionCapabilityMcp(capabilities,key,undefined,options);await mcp.listen();await remote.refresh('same');
 assert.equal((await remote.call('same','im_reply',{},signal())).success,true);assert.equal(calls,2);
});

test('private DSH Host input uses real native admission and journal; revocation at final async boundary prevents native effect',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'dsh-input-http-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const authority=new DshExecutionAuthority(join(directory,'execution.sqlite'));t.after(()=>authority.close());
 let adapter!:DshAppServerAdapter,seq=0,sent=0,authorized=true,slow:Promise<void>|undefined;
 const feed=(type:string,data:any)=>(adapter as any).onMuxFrame({type:'session/event',sessionId:'same',event:{type,data,seq:++seq,time:Date.now()}});
 const client:any={async call(method:string,_params:any,_signal:any,rpcId:string){
   if(method==='session.models'){await slow;return {};}
   if(method==='session.prompt'){sent++;queueMicrotask(()=>{feed('turn/start',{turn:sent});feed('user/message',{source:{kind:'user',rpcId},content:[{type:'text',text:'input'}]});});}
   return {};
 }};
 adapter=new DshAppServerAdapter(client,undefined,authority);t.after(()=>adapter.close());
 const native=adapter.dispatchOwned.bind(adapter);
 const policy = {profile:'fixture',snapshot:'0'.repeat(64)};
 const facade:any={dispatch:async(method:string)=>method==='thread/goal/get'?{goal:null}:{thread:{id:'same',status:{type:'idle'}}},
   scheduledInputPolicy:async()=>policy,dispatchOwned:native};
 const lifecycle:any={enqueue:(_id:string,run:()=>any)=>run(),assertOpen(){},acceptedTurn(){},catalog:{get(){return {};},isArchived(){return false;}}};
 const inputs=dshHostInputs(facade,authority,lifecycle,async()=>{},hostOwner);
 const server=createServer((request,response)=>{
   if(request.url==='/health'){response.end(JSON.stringify({ok:true,engine:'dsh',pid:process.pid,enginePid:process.pid,hostInputs:1,storage:[]}));return;}
   void handleHostInput(request,response,'fixture-private-token',inputs,()=>authorized);
 });await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
 const url=`http://127.0.0.1:${(server.address() as any).port}`;
 const descriptor=join(directory,'connection.json');await writeFile(descriptor,JSON.stringify({schemaVersion:1,pid:process.pid,machineId:'fixture',dataDirectory:directory,websocketUrl:url.replace('http:','ws:')+'/rpc?token=fixture-private-token'}),{mode:0o600});
 const attached=await attachDshHost(descriptor,directory,'fixture');
 assert.equal((await fetch(url+'/host-inputs',{method:'POST',body:'{}'})).status,403);
 assert.equal((await fetch(url+'/host-inputs',{method:'POST',headers:{Authorization:'Bearer fixture-private-token',Origin:'https://untrusted.example'},body:'{}'})).status,403);
 const receipt=await attached.inputs.submit('same','actor-input:one','hello',()=>true);assert.equal(receipt.state,'delivered');assert.equal(sent,1);
 assert.deepEqual(await attached.inputs.submit('same','actor-input:one','duplicate',()=>true),receipt);assert.equal(sent,1);
 assert.deepEqual(await attached.inputs.policy('same'),policy);
 assert.deepEqual(await attached.inputs.submit('same','actor-input:busy','do not queue',()=>true,policy.snapshot),
   {state:'discarded',reason:'steer_unavailable',turnId:receipt.turnId});
 assert.equal(sent,1);
 feed('turn/end',{turn:1,reason:{kind:'completed'}});
 let release!:()=>void;slow=new Promise<void>(resolve=>{release=resolve;});
 const pending=attached.inputs.submit('same','actor-input:revoked','must not run',()=>true);
 // Wait for the actual adapter to cross native model preparation with a claimed journal.
 for(let n=0;n<100&&!authority.scheduleInput('same','actor-input:revoked');n++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.ok(authority.scheduleInput('same','actor-input:revoked'));authorized=false;release();
 assert.equal((await pending).state,'unknown');assert.equal(sent,1);
 assert.equal((await attached.inputs.receipt('same','actor-input:revoked')).state,'unknown');
 authorized=true;await attached.inputs.submit('same','actor-input:revoked','never replay',()=>true);assert.equal(sent,1);
});

test('fenced HTTP input is rejected before a consumer lease is created',async t=>{
 let leases=0,submissions=0,open=false;
 const receipts={run:async(run:()=>Promise<void>)=>{if(!open)throw Error('fenced');return run();},beginReceipt:()=>{leases++;return()=>({id:'one',receipt:'exact'});},acknowledgeReceipt:()=>{}};
 const inputs:any={receipt:async()=>null,submit:async()=>{submissions++;return null;}};
 const server=createServer((request,response)=>void handleHostInput(request,response,'fixture',inputs,()=>true,receipts));
 await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));t.after(()=>new Promise<void>(done=>server.close(()=>done())));
 const submit=()=>fetch(`http://127.0.0.1:${(server.address() as any).port}/host-inputs`,{method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json'},body:JSON.stringify({action:'submit',threadId:'thread',inputId:'actor-input:one',text:'fixture'})});
 assert.equal((await submit()).status,503);assert.equal(leases,0);assert.equal(submissions,0);
 open=true;assert.equal((await submit()).status,200);assert.equal(leases,1);assert.equal(submissions,1);
});

test('HTTP input and ACK wait for durable custody boundaries without executing early',async t=>{
 const gate=()=>{let release!:()=>void;const promise=new Promise<void>(resolve=>{release=resolve;});return{promise,release};};
 const begun=gate(),begin=gate(),finished=gate(),finish=gate(),acking=gate(),ack=gate();let submissions=0;
 const receipts={run:async(run:()=>Promise<void>)=>run(),async beginReceipt(){begun.release();await begin.promise;return async()=>{finished.release();await finish.promise;return{id:'one',receipt:'exact'};};},async acknowledgeReceipt(){acking.release();await ack.promise;}};
 const inputs:any={submit:async()=>{submissions++;return{state:'accepted'};}};
 const server=createServer((request,response)=>void handleHostInput(request,response,'fixture',inputs,()=>true,receipts));await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));t.after(()=>new Promise<void>(done=>server.close(()=>done())));
 const post=(body:any)=>fetch(`http://127.0.0.1:${(server.address() as any).port}/host-inputs`,{method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json'},body:JSON.stringify(body)});
 let returned=false;const pending=post({action:'submit',threadId:'thread',inputId:'actor-input:one',text:'fixture'}).then(r=>{returned=true;return r;});
 await begun.promise;assert.equal(submissions,0);begin.release();await finished.promise;assert.equal(submissions,1);assert.equal(returned,false);finish.release();const response=await pending;assert.equal(response.status,200);const body=await response.json();assert.deepEqual(body.ownerReceipt,{id:'one',receipt:'exact'});
 returned=false;const acknowledging=post({action:'ack',ownerReceipt:body.ownerReceipt}).then(r=>{returned=true;return r;});await acking.promise;assert.equal(returned,false);ack.release();assert.equal((await acknowledging).status,200);
});

test("independent maintenance input passes the real signed admission endpoint only for its authorized thread", async t => {
  const directory = await mkdtemp(join(tmpdir(), "maintenance-host-input-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = "maintenance:" + "a".repeat(64);
  const serverId = "server:fixture:dsh";
  let admitted = true, closing = false, actorInputChecks = 0;
  const capabilities = new SessionCapabilities();
  const key = await capabilitySigningKey(fileKeyMaterial(directory));
  const workspace = assembleWorkspaceHost({ capabilities, lifecycle: { closing: () => closing } } as any);
  const { capabilityMcp: mcp } = await workspace.openCapabilityMcp({
    capabilityKey: key,
    conversationExecution: { serverForThread: threadId => threadId === "other-server" ? "server:fixture:pi" : serverId },
    actorCollaboration: {
      async admittedExecution(threadId, inputId) {
        if (!admitted || threadId !== "same" || inputId !== id) throw Error("execution_delegation_revoked");
      },
      authorizeInput(threadId, inputId, mode, turn, server) {
        actorInputChecks++;
        assert.equal(mode, "queue");
        assert.equal(turn, undefined);
        return threadId === "same" && inputId === "actor-input:ordinary" && server === serverId;
      },
    },
    createCapabilityMcp: (registry, signingKey, bindings, options) => new SessionCapabilityMcp(registry, signingKey, bindings, {
      descriptorPath: join(directory, "session-capabilities.json"), ...options,
    }),
    openExecutionCli: async () => ({}),
  } as any);
  t.after(() => mcp.close());
  const remote = new RemoteSessionCapabilities(directory, serverId);
  const deliveries = new Map();
  let nativeStarts = 0;
  const inputs = {
    async receipt(threadId, inputId) { return deliveries.get(JSON.stringify([threadId, inputId])) ?? null; },
    async submit(threadId, inputId, _text, canAdmit, _permission, _smoke, predecessor) {
      assert.equal(predecessor, "interrupted-turn");
      const prior = await inputs.receipt(threadId, inputId);
      if (prior || !(await canAdmit())) return prior;
      nativeStarts++;
      const receipt = { state: "delivered" as const, turnId: "new-turn" };
      deliveries.set(JSON.stringify([threadId, inputId]), receipt);
      return receipt;
    },
  } satisfies import("@opencraft/appserver-protocol/host-inputs").HostInputPort;
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.end(JSON.stringify({ ok: true, engine: "dsh", pid: process.pid, enginePid: process.pid, hostInputs: 1 }));
    } else void handleHostInput(req, res, "fixture-private-token", inputs, (threadId, inputId) => remote.authorizeInput(threadId, inputId));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => server.close(() => done())));
  const descriptor = join(directory, "connection.json");
  await writeFile(descriptor, JSON.stringify({ schemaVersion: 1, pid: process.pid, machineId: "fixture", dataDirectory: directory,
    websocketUrl: `ws://127.0.0.1:${(server.address() as { port: number }).port}/rpc?token=fixture-private-token` }), { mode: 0o600 });
  const host = await attachDshHost(descriptor, directory, "fixture");
  const send = (threadId: string) => host.inputs.submit(threadId, id, "Continue", () => true, undefined, undefined, "interrupted-turn");
  assert.equal(await send("other"), null);
  assert.equal(await send("other-server"), null);
  closing = true;
  assert.equal(await send("same"), null);
  closing = false;
  admitted = false;
  assert.equal(await send("same"), null);
  admitted = true;
  assert.deepEqual(await send("same"), { state: "delivered", turnId: "new-turn" });
  assert.deepEqual(await host.inputs.receipt("same", id), { state: "delivered", turnId: "new-turn" });
  assert.equal(nativeStarts, 1);
  assert.equal(await remote.authorizeInput("same", "actor-input:ordinary"), true);
  assert.equal(actorInputChecks, 1);
});
