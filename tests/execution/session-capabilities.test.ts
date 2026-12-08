import test from "node:test";
import { request as httpRequest } from "node:http";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { SessionCapabilities } from "../../packages/session-capabilities/src/index.js";
import { SessionCapabilityMcp } from "../../packages/session-capabilities/src/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ownedCleanup } from "../support/owned-cleanup.mjs";
const tool = {name:"reply",description:"Reply",inputSchema:{type:"object",properties:{text:{type:"string"}},required:["text"]}};
test('independent MCP clients sharing an execution never reuse an invocation identity', async () => {
 const service=new SessionCapabilities(),seen:any[]=[];
 service.register({id:'identity',tools:()=>[tool],async call(session){seen.push(session.execution);return 'ok';}});
 const mcp=new SessionCapabilityMcp(service,randomBytes(32)),clients:Client[]=[];await mcp.listen();
 const session={serverId:'server',threadId:'thread',execution:{inputId:'input',turnId:'turn',callId:'native-call'}},config=mcp.config(session) as any;
 try {
  for(let i=0;i<2;i++){
   const client=new Client({name:'independent',version:'1'});clients.push(client);
   await client.connect(new StreamableHTTPClientTransport(new URL(config.url),{requestInit:{headers:config.http_headers}}));
   await client.callTool({name:'reply',arguments:{text:'call-'+i}});
  }
  assert.notEqual(seen[0].callId,seen[1].callId);
  for(const execution of seen){const [parent,id]=JSON.parse(execution.callId);assert.equal(parent,'native-call');assert.match(id,/^[0-9a-f-]{36}$/);assert.equal(execution.inputId,'input');assert.equal(execution.turnId,'turn');}
  assert.equal(session.execution.callId,'native-call');
 }finally{await Promise.all(clients.map(client=>client.close()));await mcp.close();}
});
test("native and MCP share session policy; calls recheck revocation",async t=>{
 const service=new SessionCapabilities();let enabled=true,calls=0;
 service.register({id:"fixture",tools:s=>enabled&&s.serverId==="server"&&s.threadId==="one"?[tool]:[],async call(s,_n,args){assert.equal(s.threadId,"one");calls++;return args;}});
 const mcp=new SessionCapabilityMcp(service,randomBytes(32));await mcp.listen();t.after(()=>mcp.close());
 const one={serverId:"server",threadId:"one"},two={serverId:"server",threadId:"two"},config=mcp.config(one) as any;
 const client=new Client({name:"fixture",version:"1"});await client.connect(new StreamableHTTPClientTransport(new URL(config.url),{requestInit:{headers:config.http_headers}}));t.after(()=>client.close());
 assert.deepEqual((await client.listTools()).tools.map(t=>t.name),["reply"]);
 assert.equal((await client.callTool({name:"reply",arguments:{text:"hello"}})).isError,false);
 assert.equal((await service.scoped("server").call("one","reply",{},new AbortController().signal)).success,true);assert.equal(calls,2);
 await assert.rejects(service.call(two,"reply",{},new AbortController().signal),/authorized/);
 const other=new Client({name:"other",version:"1"});await other.connect(new StreamableHTTPClientTransport(new URL(config.url),{requestInit:{headers:{Authorization:"Bearer "+mcp.token(two)}}}));t.after(()=>other.close());
 assert.deepEqual((await other.listTools()).tools,[]);assert.equal((await other.callTool({name:"reply",arguments:{threadId:"one"}})).isError,true);
 enabled=false;assert.deepEqual((await client.listTools()).tools,[]);assert.equal((await client.callTool({name:"reply",arguments:{}})).isError,true);assert.equal(calls,2);
 assert.equal((await fetch(config.url,{method:"POST",body:"{}"})).status,401);
 assert.equal((await fetch(config.url,{method:"POST",headers:{...config.http_headers,Origin:"https://untrusted.example"},body:"{}"})).status,403);
});
test("ambiguous owners fail closed",()=>{const s=new SessionCapabilities();for(const id of ["a","b"])s.register({id,tools:()=>[tool],async call(){return null;}});assert.throws(()=>s.tools({serverId:"s",threadId:"t"}),/conflict/);});

test("new native sessions list reserved declarations but cannot call until bound; binding survives restart",async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {CapabilityBindings}=await import('../../packages/session-capabilities/src/bindings.js');
 const cleanup=ownedCleanup(t);
 const dir=await mkdtemp(join(tmpdir(),'capability-bindings-'));cleanup.last(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'bindings.sqlite'),key=randomBytes(32);
 let store=new CapabilityBindings(path),service=new SessionCapabilities(),calls=0;
 service.register({id:'fixture',tools:s=>s.threadId==='new'?[tool]:[],async call(){calls++;return 'ok';}});
 let gateway=new SessionCapabilityMcp(service,key,store);await gateway.listen();const reserved=gateway.prepare([tool]),configuration=reserved.configuration as any;
 const client=new Client({name:'pending',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(configuration.url),{requestInit:{headers:configuration.http_headers}}));
 assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['reply']);assert.equal((await client.callTool({name:'reply',arguments:{text:'before binding'}})).isError,true);assert.equal(calls,0);
 reserved.bind({serverId:'s',threadId:'new'});assert.throws(()=>reserved.bind({serverId:'s',threadId:'other'}));
 assert.equal((gateway.config({serverId:'s',threadId:'new'}) as any).http_headers.Authorization,configuration.http_headers.Authorization);
 assert.equal((await client.callTool({name:'reply',arguments:{text:'after binding'}})).isError,false);await client.close();await gateway.close();store.close();
 store=new CapabilityBindings(path);gateway=new SessionCapabilityMcp(service,key,store);await gateway.listen();
 cleanup.own(async()=>{await gateway.close();store.close();});const next=gateway.config({serverId:'s',threadId:'new'}) as any;
 assert.equal(next.http_headers.Authorization,configuration.http_headers.Authorization);
 const reopened=new Client({name:'reopened',version:'1'});await reopened.connect(new StreamableHTTPClientTransport(new URL(next.url),{requestInit:{headers:next.http_headers}}));cleanup.own(()=>reopened.close());
 assert.equal((await reopened.callTool({name:'reply',arguments:{text:'restored'}})).isError,false);assert.equal(calls,2);assert.deepEqual(store.get('made-up'),null);
});

test("domain preauthorization is per tool, survives reservation binding, and never grants a call",async t=>{
 const service=new SessionCapabilities();let admitted=false,calls=0;
 const reply={...tool,approval:"preauthorized" as const},ordinary={...tool,name:"other"};
 service.register({id:"fixture",tools:s=>admitted&&s.threadId==="one"?[reply,ordinary]:[],async call(){calls++;return "ok";}});
 const mcp=new SessionCapabilityMcp(service,randomBytes(32));await mcp.listen();t.after(()=>mcp.close());
 const reserved=mcp.prepare([reply,ordinary]),config=reserved.configuration as any;
 assert.deepEqual(config.tools,{reply:{approval_mode:"approve"}});
 assert.equal(config.default_tools_approval_mode,undefined);
 const client=new Client({name:"fixture",version:"1"});await client.connect(new StreamableHTTPClientTransport(new URL(config.url),{requestInit:{headers:config.http_headers}}));t.after(()=>client.close());
 assert.ok((await client.listTools()).tools.every(t=>!("approval" in t)));
 assert.equal((await client.callTool({name:"reply",arguments:{text:"before binding"}})).isError,true);
 reserved.bind({serverId:"s",threadId:"one"});
 assert.equal((await client.callTool({name:"reply",arguments:{text:"before admission"}})).isError,true);
 admitted=true;
 assert.deepEqual((mcp.config({serverId:"s",threadId:"one"}) as any).tools,config.tools);
 assert.equal((await client.callTool({name:"reply",arguments:{text:"admitted"}})).isError,false);
 admitted=false;
 assert.equal((await client.callTool({name:"reply",arguments:{text:"revoked"}})).isError,true);
 assert.equal(calls,1);assert.equal(mcp.config({serverId:"s",threadId:"one"}),null);
 const defaults=mcp.prepare([ordinary]).configuration as any;assert.equal(defaults.tools,undefined);
});


test("creation MCP waits for one execution binding and never authorizes a staged or replaced execution", async t => {
  const service = new SessionCapabilities(), seen: unknown[] = [];
  service.register({ id: "execution-fixture", tools: session => session.execution?.inputId === "first" ? [tool] : [],
    async call(session) { seen.push(session.execution); return "ok"; } });
  const mcp = new SessionCapabilityMcp(service, randomBytes(32)); await mcp.listen(); t.after(() => mcp.close());
  const reservation = mcp.prepareExecution(), config = reservation.configuration as any;
  const client = new Client({ name: "creation", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.http_headers } }));
  t.after(() => client.close());
  assert.equal((await client.callTool({ name: "reply", arguments: {} })).isError, true);
  let completed = false; const listing = client.listTools().then(result => { completed = true; return result; });
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(completed, false);
  const session = { serverId: "server", threadId: "new", execution: { inputId: "first", executionId: "execution-first" } };
  reservation.bind(session); reservation.bind(session);
  assert.deepEqual((await listing).tools.map(tool => tool.name), ["reply"]);
  assert.throws(() => reservation.bind({ ...session, execution: { inputId: "second", executionId: "execution-second" } }), /already bound/);
  assert.equal((await client.callTool({ name: "reply", arguments: {} })).isError, false);
  assert.equal((await client.callTool({ name: "reply", arguments: {} })).isError, false);
  assert.deepEqual(seen.map(value => { const { callId, ...execution } = value as any; assert.equal(typeof callId, 'string'); return execution; }), [session.execution, session.execution]);
  assert.notEqual((seen[0] as any).callId, (seen[1] as any).callId);
  assert.equal(Object.hasOwn(session.execution, 'callId'), false);
  reservation.cancel();
  await assert.rejects(client.listTools());
});

test("a creation reservation keeps its endpoint and binds its first execution after listener replacement", async t => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { CapabilityBindings } = await import("../../packages/session-capabilities/src/bindings.js");
  const root = await mkdtemp(join(tmpdir(), "creation-capabilities-"));
  const path = join(root, "bindings.sqlite"), key = randomBytes(32), options = { descriptorPath: join(root, "endpoint.json"), retainEndpoint: true };
  const service = new SessionCapabilities(); let calls = 0;
  service.register({ id: "first", tools: session => session.execution?.inputId === "first" ? [tool] : [],
    async call(session) { assert.equal(session.execution?.executionId, "native-first"); calls++; return {}; } });
  let bindings = new CapabilityBindings(path), mcp = new SessionCapabilityMcp(service, key, bindings, options);
  t.after(async () => { await mcp.close(); bindings.close(); await rm(root, { recursive: true, force: true }); });
  await mcp.listen();
  const scope = { serverId: "server", threadId: "new" }, original = mcp.prepareExecution();
  original.bindThread(scope);
  const config = original.configuration as any;
  await mcp.close(); bindings.close();
  bindings = new CapabilityBindings(path); mcp = new SessionCapabilityMcp(service, key, bindings, options);
  await mcp.listen();
  const restored = mcp.restoreExecution(scope); assert.ok(restored);
  assert.deepEqual(restored.configuration, config, "the original native thread keeps its installed MCP configuration");
  assert.equal(mcp.restoreExecution({ ...scope, threadId: "other" }), null);
  restored.bind({ ...scope, execution: { inputId: "first", executionId: "native-first" } });
  assert.throws(() => restored.bind({ ...scope, execution: { inputId: "second", executionId: "other" } }), /already bound/);
  const client = new Client({ name: "creation-fixture", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.http_headers } }));
  try { assert.equal((await client.callTool({ name: "reply", arguments: { text: "synthetic" } })).isError, false); }
  finally { await client.close(); }
  assert.equal(calls, 1);
  restored.cancel(); assert.equal(mcp.restoreExecution(scope), null);
});

test("upgrading a v1 binding database preserves its existing session identity", async t => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const { openManagedDatabase } = await import("@opencraft/sqlite-node");
  const { CapabilityBindings } = await import("../../packages/session-capabilities/src/bindings.js");
  const root = await mkdtemp(join(tmpdir(), "capability-upgrade-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "bindings.sqlite");
  const old = openManagedDatabase({ path, migrations: [{ version: 1, name: "session-capability-bindings",
    sql: "CREATE TABLE capability_bindings(id TEXT PRIMARY KEY,server_id TEXT NOT NULL,thread_id TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(server_id,thread_id)) STRICT;" }] });
  old.database.prepare("INSERT INTO capability_bindings VALUES('old','server','original',1)").run(); old.database.close();
  const upgraded = new CapabilityBindings(path);
  try {
    assert.deepEqual(upgraded.get("old"), { serverId: "server", threadId: "original" });
    upgraded.prepareExecution("new", { serverId: "server", threadId: "created" });
    assert.equal(upgraded.executionId({ serverId: "server", threadId: "created" }), "new");
  } finally { upgraded.close(); }
});

test('bridge memory reservations never touch persistent bindings, including calls after revoke',async t=>{
  const service=new SessionCapabilities();let calls=0;
  service.register({id:'first-execution',tools:session=>session.execution?[tool]:[],async call(){calls++;return {};}});
  const bindings=new Proxy({},{get(){return ()=>{throw Error('Synchronous binding I/O forbidden');};}}) as any;
  const mcp=new SessionCapabilityMcp(service,randomBytes(32),bindings);
  await mcp.listen();t.after(()=>mcp.close());
  const reservation=mcp.prepareExecution({memoryOnly:true}),config=reservation.configuration as any;
  reservation.bindThread({serverId:'server',threadId:'first'});
  const client=new Client({name:'bridge-memory',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(config.url),{requestInit:{headers:config.http_headers}}));
  t.after(()=>client.close());
  assert.equal((await client.callTool({name:'reply',arguments:{}})).isError,true);
  assert.equal(calls,0);
  const scope={serverId:'server',threadId:'first',execution:{inputId:'first',executionId:'first'}};
  reservation.bind(scope);
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['reply']);
  assert.equal((await client.callTool({name:'reply',arguments:{}})).isError,false);
  assert.equal(calls,1);assert.ok(mcp.config(scope));
  reservation.resetBeforeStart();
  assert.equal((await client.callTool({name:'reply',arguments:{}})).isError,true);assert.equal(calls,1);
  reservation.bind({...scope,execution:{inputId:'replacement-before-start',executionId:'replacement-before-start'}});
  assert.equal((await client.callTool({name:'reply',arguments:{}})).isError,false);assert.equal(calls,2);
  reservation.cancel();await assert.rejects(client.listTools());assert.equal(calls,2);
});

test('retiring an execution credential aborts only its pending providers and retains physical reply custody', async t => {
  const service = new SessionCapabilities(); let release!: () => void, started!: () => void, signal!: AbortSignal;
  const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { started = resolve; });
  service.register({ id: 'retirement', tools: () => [tool], async call(_session, _name, args, current) {
    if (args.text === 'other') return 'other remains live';
    signal = current; started(); await gate; current.throwIfAborted(); return 'late';
  } });
  const mcp = new SessionCapabilityMcp(service, randomBytes(32)); await mcp.listen();
  const reservation = mcp.prepareExecution({ memoryOnly: true });
  reservation.bind({ serverId: 'server', threadId: 'cancelled', execution: { inputId: 'input', executionId: 'execution' } });
  const first = new Client({ name: 'cancelled-owner', version: '1' }), second = new Client({ name: 'other-owner', version: '1' });
  t.after(async () => { release(); await first.close(); await second.close(); await mcp.close(); });
  const config = reservation.configuration as any, other = mcp.config({ serverId: 'server', threadId: 'other' }) as any;
  await first.connect(new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.http_headers } }));
  await second.connect(new StreamableHTTPClientTransport(new URL(other.url), { requestInit: { headers: other.http_headers } }));
  let completed = false;
  const calling = first.callTool({ name: 'reply', arguments: { text: 'wait' } });
  const rejected = assert.rejects(calling, /cancelled/).then(() => { completed = true; });
  void rejected.catch(() => {});
  await entered; reservation.cancel();
  for (let index = 0; !signal.aborted && index < 100; index++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(signal.aborted, true);
  await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(completed, false);
  assert.equal((await second.callTool({ name: 'reply', arguments: { text: 'other' } })).isError, false);
  release(); await rejected;
});

for (const initialized of [false, true]) test(`retired execution cannot dispatch a slow HTTP body (${initialized ? 'initialized' : 'stateless'})`, async t => {
  const service = new SessionCapabilities(); let calls = 0;
  service.register({ id: 'slow-retirement', tools: () => [tool], async call() { calls++; return 'unexpected'; } });
  const mcp = new SessionCapabilityMcp(service, randomBytes(32)); await mcp.listen();
  const reservation = mcp.prepareExecution({ memoryOnly: true });
  reservation.bind({ serverId: 'server', threadId: 'thread', execution: { inputId: 'input', executionId: 'execution' } });
  const config = reservation.configuration as any, client = new Client({ name: 'slow-body', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.http_headers } });
  t.after(async () => { await client.close(); await mcp.close(); });
  if (initialized) await client.connect(transport);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 'slow', method: 'tools/call', params: { name: 'reply', arguments: { text: 'old input' } } });
  const entered = new Promise<void>(resolve => (mcp as any).server.once('request', () => resolve()));
  let finish!: () => void;
  const result = new Promise<number>((resolve, reject) => {
    const req = httpRequest(config.url, { method: 'POST', headers: { ...config.http_headers,
      ...(transport.sessionId ? { 'mcp-session-id': transport.sessionId } : {}), 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => {
      res.resume(); res.once('end', () => resolve(res.statusCode!));
    });
    req.once('error', reject); t.after(() => req.destroy()); req.write(body.slice(0, -1)); finish = () => req.end(body.slice(-1));
  });
  await entered; reservation.cancel(); finish();
  assert.equal(await result, 401); assert.equal(calls, 0);
});

test('retiring a credential cancels an admitted stateless provider without releasing its physical reply early', async t => {
  const service = new SessionCapabilities(); let release!: () => void, entered!: () => void, signal!: AbortSignal;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  service.register({ id: 'stateless-retirement', tools: () => [tool], async call(_session, _name, _args, current) {
    signal = current; entered(); await gate; current.throwIfAborted(); return 'late';
  } });
  const mcp = new SessionCapabilityMcp(service, randomBytes(32)); await mcp.listen();
  const reservation = mcp.prepareExecution({ memoryOnly: true });
  reservation.bind({ serverId: 'server', threadId: 'stateless', execution: { inputId: 'input', executionId: 'execution' } });
  t.after(async () => { release(); await mcp.close(); });
  const config = reservation.configuration as any;
  let completed = false;
  const calling = fetch(config.url, { method: 'POST', headers: { ...config.http_headers,
    'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 'stateless', method: 'tools/call', params: { name: 'reply', arguments: {} } })
  }).then(async response => { const body = await response.json() as any; completed = true; return body; });
  await started; reservation.cancel();
  assert.equal(signal.aborted, true);
  await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(completed, false);
  release(); const reply = await calling;
  assert.equal(reply.result.isError, true);
  assert.equal(reply.id, 'stateless');
  assert.equal((mcp as any).credentialInvocations.size, 0);
});


test('MCP failures correlate their safe phase without logging arguments or exception text', async t => {
 const service=new SessionCapabilities();service.register({id:'diagnostic',tools:()=>[tool],async call(){throw Error('private-url-and-credential')}});
 const mcp=new SessionCapabilityMcp(service,randomBytes(32));await mcp.listen();
 const config=mcp.config({serverId:'private-server',threadId:'private-thread'}) as any;
 const client=new Client({name:'diagnostic',version:'1'});const records:string[]=[];
 t.mock.method(console,'warn',(...args:any[])=>{records.push(args.join(' '))});
 try {
  await client.connect(new StreamableHTTPClientTransport(new URL(config.url),{requestInit:{headers:config.http_headers}}));
  const result=await client.callTool({name:'reply',arguments:{text:'private-input'}});
  assert.equal(result.isError,true);const log=JSON.parse(records.find(row=>row.startsWith('[session-capability]'))!.slice('[session-capability] '.length));
  assert.equal(log.stage,'dispatch');assert.match(log.diagnosticId,/^[a-f0-9-]{36}$/);
  assert(JSON.stringify(result).includes(log.diagnosticId));
  for(const privateValue of ['private-url-and-credential','private-input','private-server','private-thread'])assert(!records.join('').includes(privateValue));
  for(let i=0;i<110;i++)(mcp as any).diagnoseFailure('dispatch');assert.equal(records.length,100);
 }finally{await client.close();await mcp.close()}
});

test('native Host Git uses its own audience and accepts no browser-selected scope',async t=>{
 const {hostGitToken,sessionCapabilityToken,nativeToolCapabilityToken,executionCliSourceToken}=await import('../../packages/session-capabilities/src/credentials.js');
 const key=randomBytes(32),source={serverId:'server:fixture:pi',threadId:'pi_original',source:{inputId:'original'}};
 let calls=0;
 const gateway=new SessionCapabilityMcp(new SessionCapabilities(),key,undefined,{hostGit:async session=>{
  calls++;if(session.serverId!==source.serverId||session.threadId!==source.threadId||session.execution?.inputId!==source.source.inputId)throw Error('denied');
  return {opaque:'synthetic-handoff'};
 }});await gateway.listen();t.after(()=>gateway.close());
 const url=new URL('/host-git',gateway.cliEndpoint);
 const session={serverId:source.serverId,threadId:source.threadId,execution:{inputId:source.source.inputId,executionId:'native',callId:'tool'}};
 const request=(token:string,body:unknown={},origin?:string)=>fetch(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',...(origin?{origin}:{})},body:JSON.stringify(body)});
 for(const token of [sessionCapabilityToken(key,session),nativeToolCapabilityToken(key,session),executionCliSourceToken(key,session)])
  assert.equal((await request(token)).status,401);
 assert.equal(calls,0);
 const token=hostGitToken(key,source);
 assert.deepEqual(await (await request(token)).json(),{opaque:'synthetic-handoff'});
 assert.equal((await request(token,{account:'actor:human://forged/owner'})).status,400);
 assert.equal((await request(token,{},'https://untrusted.example')).status,403);
 assert.equal((await request(hostGitToken(key,{...source,source:{inputId:'other'}}))).status,403);
 assert.equal((await request(hostGitToken(key,{...source,serverId:'server:other:pi'}))).status,403);
 assert.equal((await fetch(new URL('/mcp',url),{method:'POST',headers:{authorization:'Bearer '+token},body:'{}'})).status,401);
});

test('native Host Git Turn audience is exact and mixed/forged selectors cannot dispatch', async t => {
  const {hostGitToken, parseHostGitSource} = await import('../../packages/session-capabilities/src/credentials.js');
  const key = randomBytes(32), seen: unknown[] = [];
  const gateway = new SessionCapabilityMcp(new SessionCapabilities(), key, undefined, {hostGit: async session => {
    seen.push(session.execution); return {opaque: 'sealed'};
  }});
  await gateway.listen(); t.after(() => gateway.close());
  const request = (token: string) => fetch(new URL('/host-git', gateway.cliEndpoint), {method: 'POST',
    headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json'}, body: '{}'});
  const source = {serverId: 'server:fixture:dsh', threadId: 'public', source: {turnId: 'dsh-turn-public-7'}};
  assert.equal((await request(hostGitToken(key, source))).status, 200);
  assert.deepEqual(seen, [{turnId: source.source.turnId}]);
  for (const invalid of [{}, {inputId: 'input', turnId: 'turn'}, {turnId: ''}, {turnId: 'bad\nturn'},
    {turnId: 'turn', account: 'forged'}, {executionId: 'forged'}]) {
    assert.throws(() => parseHostGitSource(invalid));
    const payload = Buffer.from(JSON.stringify(['host-git', source.serverId, source.threadId, invalid])).toString('base64url');
    const token = payload + '.' + createHmac('sha256', key).update(payload).digest('base64url');
    assert.equal((await request(token)).status, 401);
  }
  assert.equal(seen.length, 1);
});

test('automation session tools act with the Human role and refuse a Viewer', async t => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { randomBytes } = await import("node:crypto");
  const { openServerDatabase } = await import("../../packages/storage-node/src/server/index");
  const { ActorStore } = await import("../../packages/access-control/src/actors");
  const { OrchestrationRuntimeWorker } = await import("../../packages/access-control/src/orchestration-runtime-store");
  const { ProjectAutomations } = await import("../../packages/access-control/src/automation-runtime");
  const { createAutomationCapability, AUTOMATION_SESSION_TOOLS } = await import("../../packages/session-capabilities/src/automation");
  const root = await mkdtemp(join(tmpdir(), "oc-session-automation-"));
  const owner = await openServerDatabase(root), actors = new ActorStore(owner);
  const human = (subject: string) => actors.resolveHuman({
    provider: "local", subject, displayName: subject, expiresAt: Date.now() + 3_600_000,
  })!;
  const author = human("author"), editor = human("editor"), viewer = human("viewer"), temporary = human("temporary");
  const limited = human("limited");
  const contexts = new Map([author, editor, viewer, temporary, limited].map(context => [context.actorId, context]));
  const worker = new OrchestrationRuntimeWorker(join(root, "opencraft-server.sqlite"));
  await worker.start();
  const dispatched: string[] = [];
  const service = new ProjectAutomations(worker, {
    admitsMember: actorId => contexts.has(actorId),
    executorContext: actorId => contexts.get(actorId),
    async targets(_context, _caller, serverId) {
      return { conversations: [{ ref: { serverId, threadId: "author-thread" }, title: "Author thread" }],
        nextCursor: null };
    },
    async validate() { return "permission-snapshot"; },
    async dispatch(_automation, run) { dispatched.push(run.key); return { state: "completed" }; },
    async inspect() { return { state: "completed" }; },
    async resolveExisting(serverId, target) {
      return { serverId, target: { ...target, environment: "host" }, projectId: null,
        permissionProfile: "read-only", permissionSnapshot: "scope" };
    },
    async resolveNew(serverId, target) {
      return { serverId, target: { ...target, environment: "host" }, projectId: null,
        permissionProfile: "read-only", permissionSnapshot: "scope" };
    },
  });
  await service.start();
  const capabilities = new SessionCapabilities();
  const sessionFor = (threadId: string) => ({ serverId: "server", threadId,
    execution: { inputId: "input-" + threadId, turnId: "turn-" + threadId, executionId: "execution-" + threadId } });
  const threadActor = new Map([["author-thread", author], ["editor-thread", editor], ["viewer-thread", viewer], ["admin-thread", temporary], ["limited-thread", limited]]);
  capabilities.resolveContext(async session => ({
    host: { id: "host", engine: "codex" },
    ...(session.execution && threadActor.has(session.threadId) ? {
      actor: { id: threadActor.get(session.threadId)!.actorId,
        generation: threadActor.get(session.threadId)!.generation, bindings: [] },
    } : {}),
  }));
  const callerFor = (session: import("@opencraft/session-capabilities").CapabilitySession) => {
    const context = contexts.get(session.context!.actor!.id)!;
    return { context, authorityId: "delegation-" + context.actorId, humanSession: true, sourcePermissionMode: (session.threadId === "limited-thread" ? "read-only" : "full") as "read-only" | "full",
      execution: { source: { serverId: "server", threadId: session.threadId }, scheduledServerId: "server" } };
  };
  capabilities.register(createAutomationCapability({
    enabled: () => true,
    async destination() { return { serverId: "server", cwd: root }; },
    async execute(session, request, signal) {
      signal.throwIfAborted();
      return service.command(callerFor(session), request.command, request.arguments,
        "idempotencyKey" in request ? request.idempotencyKey : undefined);
    },
  }));
  const mcp = new SessionCapabilityMcp(capabilities, randomBytes(32));
  await mcp.listen();
  const clients: { close(): Promise<void> }[] = [];
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    await mcp.close(); await service.close(); await worker.close(); actors.close(); await owner.close();
    await rm(root, { recursive: true, force: true });
  });
  const open = async (threadId: string, actorContext: typeof author) => {
    const session = sessionFor(threadId);
    const reservation = mcp.prepareExecution({ memoryOnly: true });
    reservation.bind(session);
    const config = reservation.configuration as { url: string; http_headers: Record<string, string> };
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const client = new Client({ name: "session-automation-" + threadId, version: "1" });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.http_headers } }));
    const call = async (tool: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name: "automation_" + tool, arguments: args });
      const [item] = result.content as { type: string; text: string }[];
      return { isError: result.isError === true, value: JSON.parse(item!.text) };
    };
    await capabilities.refresh(session);
    const declared = mcp.config(session)?.tools as Record<string, { approval_mode?: string }>;
    assert.equal(declared["automation_access_read"]?.approval_mode, "approve");
    assert.equal(declared["automation_edit"]?.approval_mode, "approve");
    assert.ok(AUTOMATION_SESSION_TOOLS.every(tool => tool.approval === "preauthorized"));
    return { client, call, actorContext };
  };
  const sessionOwner = await open("author-thread", author);
  const sessionEditor = await open("editor-thread", editor);
  const sessionViewer = await open("viewer-thread", viewer);
  const sessionLimited = await open("limited-thread", limited);
  const names = (await sessionOwner.client.listTools()).tools.map(tool => tool.name);
  for (const name of ["automation_list", "automation_show", "automation_edit", "automation_pause",
    "automation_resume", "automation_run_now", "automation_delete", "automation_access_read",
    "automation_access_set_general", "automation_access_add_member", "automation_access_set_role",
    "automation_access_remove_member", "automation_access_take_over", "automation_targets"])
    assert.ok(names.includes(name), name);
  const task = await service.command({ context: author }, "create", {
    serverId: "server", target: { kind: "existing-conversation", threadId: "author-thread", prompt: "Say OK" },
    schedule: { kind: "cron", expression: "0 9 * * *", timezone: "UTC" },
  }, "create-shared") as { id: string; revision: number };
  const ownerAccess = await sessionOwner.call("access_read", { id: task.id });
  assert.equal(ownerAccess.isError, false);
  assert.equal(ownerAccess.value.effectiveRole, "owner");
  assert.deepEqual(ownerAccess.value.generalAccess, { mode: "all-members", role: "editor" });
  assert.deepEqual(ownerAccess.value.members, [{ actorId: author.actorId, role: "owner" }]);
  assert.equal((await sessionOwner.call("access_add_member", {
    id: task.id, actorId: editor.actorId, role: "viewer", key: "add-editor",
  })).isError, false);
  assert.equal((await sessionOwner.call("access_set_role", {
    id: task.id, actorId: editor.actorId, role: "editor", key: "promote-editor",
  })).isError, false);
  assert.equal((await sessionOwner.call("access_add_member", {
    id: task.id, actorId: viewer.actorId, role: "viewer", key: "add-viewer",
  })).isError, false);
  assert.equal((await sessionOwner.call("access_add_member", {
    id: task.id, actorId: temporary.actorId, role: "viewer", key: "add-temporary",
  })).isError, false);
  const removed = await sessionOwner.call("access_remove_member", {
    id: task.id, actorId: temporary.actorId, key: "remove-temporary",
  });
  assert.equal(removed.isError, false);
  assert.equal(removed.value.members.some((member: { actorId: string }) => member.actorId === temporary.actorId), false);
  assert.deepEqual((await sessionOwner.call("access_set_general", {
    id: task.id, generalAccess: { mode: "all-members", role: "viewer" }, key: "narrow-general",
  })).value.generalAccess, { mode: "all-members", role: "viewer" });
  const editorShow = await sessionEditor.call("show", { id: task.id });
  assert.equal(editorShow.isError, false);
  assert.equal(editorShow.value.effectiveRole, "editor");
  assert.equal((await sessionEditor.call("list")).value.items[0].effectiveRole, "editor");
  const edited = await sessionEditor.call("edit", {
    id: task.id, revision: editorShow.value.revision, prompt: "Say OK again", key: "edit-shared",
  });
  assert.equal(edited.isError, false);
  assert.equal((await sessionEditor.call("pause", { id: task.id, key: "pause-shared" })).isError, false);
  assert.equal((await sessionEditor.call("resume", { id: task.id, key: "resume-shared" })).isError, false);
  const run = await sessionEditor.call("run_now", { id: task.id, key: "run-shared" });
  assert.equal(run.isError, false);
  for (let attempt = 0; attempt < 100 && dispatched.length === 0; attempt++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(dispatched.length, 1);
  assert.equal((await sessionEditor.call("delete", { id: task.id, key: "delete-editor" })).isError, true);
  for (const [tool, args] of [
    ["access_set_general", { id: task.id, generalAccess: { mode: "added-members" }, key: "editor-general" }],
    ["access_add_member", { id: task.id, actorId: temporary.actorId, role: "viewer", key: "editor-add" }],
    ["access_set_role", { id: task.id, actorId: viewer.actorId, role: "editor", key: "editor-role" }],
    ["access_remove_member", { id: task.id, actorId: viewer.actorId, key: "editor-remove" }],
  ] as const) assert.equal((await sessionEditor.call(tool, args)).isError, true, tool);

  const viewerShow = await sessionViewer.call("show", { id: task.id });
  assert.equal(viewerShow.isError, false);
  assert.equal(viewerShow.value.effectiveRole, "viewer");
  assert.equal((await sessionViewer.call("access_read", { id: task.id })).value.effectiveRole, "viewer");
  assert.equal((await sessionViewer.call("list")).value.items[0].effectiveRole, "viewer");
  assert.equal((await sessionViewer.call("runs", { id: task.id })).value.effectiveRole, "viewer");
  for (const [tool, args] of [
    ["edit", { id: task.id, revision: edited.value.revision, prompt: "Viewer edit", key: "viewer-edit" }],
    ["pause", { id: task.id, key: "viewer-pause" }],
    ["resume", { id: task.id, key: "viewer-resume" }],
    ["run_now", { id: task.id, key: "viewer-run" }],
    ["delete", { id: task.id, key: "viewer-delete" }],
    ["access_set_general", { id: task.id, generalAccess: { mode: "added-members" }, key: "viewer-general" }],
    ["access_add_member", { id: task.id, actorId: temporary.actorId, role: "viewer", key: "viewer-add" }],
    ["access_set_role", { id: task.id, actorId: viewer.actorId, role: "editor", key: "viewer-role" }],
    ["access_remove_member", { id: task.id, actorId: editor.actorId, key: "viewer-remove" }],
  ] as const) {
    const refused = await sessionViewer.call(tool, args);
    assert.equal(refused.isError, true, tool);
    assert.match(refused.value.error, /automation_(?:role_denied|unavailable)/u);
  }
  const opened = await sessionEditor.call("targets", {});
  assert.equal(opened.isError, false);
  assert.equal(opened.value.conversations[0].ref.threadId, "author-thread");
  assert.equal((await sessionViewer.call("targets", { id: task.id })).value.error, "automation_role_denied");

  const takeover = await sessionEditor.call("access_take_over", { id: task.id, key: "take-over" });
  assert.equal(takeover.isError, false);
  assert.equal(takeover.value.executorActorId, editor.actorId);
  assert.equal(takeover.value.enabled, true);
  assert.equal(takeover.value.effectiveRole, "editor");
  assert.equal((await sessionViewer.call("access_take_over", { id: task.id, key: "viewer-take-over" })).value.error,
    "automation_role_denied");

  const created = await sessionEditor.call("create", {
    prompt: "Editor follow-up", schedule: { cron: "0 10 * * *", timezone: "UTC" }, key: "editor-create",
  });
  assert.equal(created.isError, false);

  const fresh = await service.command({ context: author }, "create", {
    serverId: "server",
    target: { kind: "new-conversation", cwd: root, prompt: "Fresh read-only", initialPermissionMode: "read-only" },
    schedule: { kind: "cron", expression: "0 14 * * *", timezone: "UTC" },
  }, "create-fresh") as { id: string };
  const freshShow = await sessionLimited.call("show", { id: fresh.id });
  assert.equal(freshShow.value.effectiveRole, "editor");
  const raised = await sessionLimited.call("edit", {
    id: fresh.id, revision: freshShow.value.revision, initialPermissionMode: "full", key: "raise-mode",
  });
  assert.equal(raised.isError, true);
  assert.equal(raised.value.error, "automation_permission_exceeds_source");
  const kept = await sessionLimited.call("edit", {
    id: fresh.id, revision: freshShow.value.revision, initialPermissionMode: "read-only", key: "keep-mode",
  });
  assert.equal(kept.isError, false);
  assert.equal(kept.value.target.initialPermissionMode, "read-only");

  const privateTask = await service.command({ context: author }, "create", {
    serverId: "server", target: { kind: "existing-conversation", threadId: "private-thread", prompt: "Private target" },
    schedule: { kind: "cron", expression: "0 12 * * *", timezone: "UTC" },
  }, "create-private") as { id: string };
  owner.database.prepare(
    "INSERT INTO thread_access(server_id,thread_id,creator_actor_id,access_mode,revision,updated_at) VALUES(?,?,?,?,?,?)",
  ).run("server", "private-thread", viewer.actorId, "private", 1, Date.now());
  owner.database.prepare("INSERT INTO actor_members(actor_id,role,enabled) VALUES(?,?,?)")
    .run(temporary.actorId, "admin", 1);
  const sessionAdmin = await open("admin-thread", temporary);
  const privateShow = await sessionOwner.call("show", { id: privateTask.id });
  assert.equal(privateShow.isError, true);
  assert.equal(privateShow.value.error, "automation_unavailable");
  assert.equal((await sessionEditor.call("pause", { id: privateTask.id, key: "private-editor-pause" })).value.error,
    "automation_unavailable");
  const privatePause = await sessionOwner.call("pause", { id: privateTask.id, key: "private-pause" });
  assert.equal(privatePause.isError, false);
  assert.deepEqual(privatePause.value, { id: privateTask.id, revision: 2, enabled: false });
  assert.deepEqual(await sessionOwner.call("pause", { id: privateTask.id, key: "private-pause" }), privatePause);
  const privateDelete = await sessionAdmin.call("delete", { id: privateTask.id, key: "private-delete" });
  assert.equal(privateDelete.isError, false);
  assert.deepEqual(privateDelete.value, { id: privateTask.id, revision: 3, enabled: false });
  assert.equal((await sessionAdmin.call("show", { id: privateTask.id })).value.error, "automation_unavailable");

  const transfer = await service.command({ context: author }, "create", {
    serverId: "server", target: { kind: "existing-conversation", threadId: "author-thread", prompt: "Transfer me" },
    schedule: { kind: "cron", expression: "0 11 * * *", timezone: "UTC" },
  }, "create-transfer") as { id: string };
  assert.equal((await sessionOwner.call("access_add_member", {
    id: transfer.id, actorId: editor.actorId, role: "owner", key: "add-second-owner",
  })).isError, false);
  assert.equal((await sessionOwner.call("access_set_general", {
    id: transfer.id, generalAccess: { mode: "added-members" }, key: "transfer-general",
  })).isError, false);
  const demotion = await service.command({ context: author }, "create", {
    serverId: "server", target: { kind: "existing-conversation", threadId: "author-thread", prompt: "Demote me" },
    schedule: { kind: "cron", expression: "0 13 * * *", timezone: "UTC" },
  }, "create-demotion") as { id: string };
  assert.equal((await sessionOwner.call("access_add_member", {
    id: demotion.id, actorId: editor.actorId, role: "owner", key: "demotion-owner",
  })).isError, false);
  assert.equal((await sessionOwner.call("access_set_general", {
    id: demotion.id, generalAccess: { mode: "added-members" }, key: "demotion-general",
  })).isError, false);
  const demoted = await sessionOwner.call("access_set_role", {
    id: demotion.id, actorId: author.actorId, role: "editor", key: "demote-self",
  });
  assert.equal(demoted.isError, false);
  assert.equal(demoted.value.effectiveRole, "editor");
  assert.deepEqual(await sessionOwner.call("access_set_role", {
    id: demotion.id, actorId: author.actorId, role: "editor", key: "demote-self",
  }), demoted);
  assert.equal((await sessionEditor.call("delete", { id: demotion.id, key: "delete-demotion" })).isError, false);
  const left = await sessionOwner.call("access_remove_member", {
    id: transfer.id, actorId: author.actorId, key: "remove-self",
  });
  assert.equal(left.isError, false);
  assert.equal(left.value.effectiveRole, null);
  assert.deepEqual(await sessionOwner.call("access_remove_member", {
    id: transfer.id, actorId: author.actorId, key: "remove-self",
  }), left);
  assert.equal((await sessionOwner.call("show", { id: transfer.id })).value.error, "automation_unavailable");
  assert.equal((await sessionEditor.call("show", { id: transfer.id })).value.effectiveRole, "owner");
  assert.equal((await sessionEditor.call("delete", { id: transfer.id, key: "delete-transfer" })).isError, false);

  assert.equal((await sessionOwner.call("show", { id: task.id })).isError, false);
  assert.equal((await sessionOwner.call("delete", { id: task.id, key: "delete-shared" })).isError, false);
  const gone = await sessionViewer.call("show", { id: task.id });
  assert.equal(gone.isError, true);
  assert.equal(gone.value.error, "automation_unavailable");
});
