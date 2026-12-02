import assert from "node:assert/strict";
import test from "node:test";
import { promises as fsPromises } from "node:fs";
import { mkdtemp, mkdir, open, writeFile, appendFile, rm, stat, rename } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { TokenUsageStateDatabase } from "../../apps/opencraft-daemon/src/token-usage-state-database.js";
import { OpenCraftTokenUsageLedger } from "../../apps/opencraft-daemon/src/token-usage-ledger.js";
import { RolloutDerivedTokenUsage, DERIVED_CACHE_VERSION } from "../../apps/opencraft-daemon/src/token-usage-derived.js";
import { TokenUsageQuery } from "../../apps/opencraft-daemon/src/token-usage-query.js";
import { emptyUsageParserState, parseUsageEvent, retainUsageEvent } from "../../apps/opencraft-daemon/src/token-usage-derived-source.js";
import { CodexNativeStorage } from "../../apps/opencraft-daemon/src/codex-native-storage.js";

const thread="019a0000-0000-7000-8000-000000000001",turn="019a0000-0001-7000-8000-000000000001";
const at=Date.parse("2026-10-24T00:00:00Z"),params={from:"2026-10-24",through:"2026-10-24",scope:"team"};
const admin=()=>({actorId:"admin",administrator:true});
const native=(total:string)=>({total_tokens:total,input_tokens:total,cached_input_tokens:"0",cache_write_input_tokens:"0",output_tokens:"0",reasoning_output_tokens:"0"});
function line(type:string,payload:object,offset=0){return JSON.stringify({type,timestamp:new Date(at+offset).toISOString(),payload})+"\n";}
const count=(total:string,last:string,offset=1)=>line("event_msg",{type:"token_count",info:{total_token_usage:native(total),last_token_usage:native(last)}},offset);
const start=()=>line("session_meta",{id:thread,model_provider:"provider"})+line("event_msg",{type:"task_started",turn_id:turn})+line("turn_context",{turn_id:turn,model:"model-a"});
async function drain(derived:RolloutDerivedTokenUsage){for(let i=0;i<1000;i++){if(!await derived.step())return;}throw new Error("Derived source failed to drain");}
async function fixture(body:(f:{directory:string;home:string;path:string;source:TokenUsageStateDatabase;ledger:OpenCraftTokenUsageLedger;open:()=>RolloutDerivedTokenUsage})=>Promise<void>){
 const directory=await mkdtemp(join(tmpdir(),"oc-derived-")),home=join(directory,"runtime");await mkdir(join(home,"sessions"),{recursive:true});
 const path=join(home,"sessions",`rollout-2026-10-24-${thread}.jsonl`),source=new TokenUsageStateDatabase(directory),ledger=new OpenCraftTokenUsageLedger(source,"server",()=>at);
 ledger.startTurn({threadId:thread,turnId:turn},at,"human",true);
 ledger.recordInput({threadId:thread,turnId:turn},{inputId:"A",actorId:"A",actorKind:"human",mode:"start",admission:"confirmed"});
 ledger.rememberRollout(thread,path);
 const owners:RolloutDerivedTokenUsage[]=[];
 const open=()=>{const d=new RolloutDerivedTokenUsage({databasePath:join(directory,"token-usage.sqlite"),nativeHome:home,serverId:"server"});owners.push(d);return d;};
 try{await body({directory,home,path,source,ledger,open});}finally{for(const owner of owners){try{owner.close();}catch{}}source.close();await rm(directory,{recursive:true,force:true});}
}
function snapshot(d:RolloutDerivedTokenUsage,scope:object={}){return new TokenUsageQuery({database:d.database},"server").read({...params,...scope},admin);}
function values(d:RolloutDerivedTokenUsage){const s=snapshot(d);return {summary:s.summary,daily:s.daily,models:s.models,rows:s.rows.map(r=>"revision"in r?{...r,revision:0}:r)};}

test("rollout totals/models, duplicate counters, live provisional use the same equal-turn-v1 allocation",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("5","5")+count("5","5",2));
 const d=f.open();await drain(d);
 let s=snapshot(d);assert.equal(s.summary.tokens,"5");assert.equal(s.summary.categories.provisional,"5");assert.equal(s.models[0]!.key,JSON.stringify(["provider","model-a"]));
 f.ledger.recordInput({threadId:thread,turnId:turn},{inputId:"B",actorId:"B",actorKind:"human",mode:"steer",admission:"confirmed"});d.invalidate(thread);
 await appendFile(f.path,line("turn_context",{turn_id:turn,model:"model-b"},3)+count("10","5",4)+line("event_msg",{type:"task_complete",turn_id:turn},5));
 await drain(d);s=snapshot(d);assert.equal(s.summary.tokens,"10");assert.equal(s.summary.categories.settled,"10");
 assert.deepEqual(d.ledger.readAllocations({threadId:thread,turnId:turn}).map(x=>[x.model,x.actorId,x.tokens]),[["model-a","A","3"],["model-a","B","2"],["model-b","A","2"],["model-b","B","3"]]);
 assert.equal(snapshot(d,{actorId:"A"}).summary.tokens,"5");
 assert.equal(f.source.database.prepare("SELECT count(*) AS n FROM token_usage_sources").get()!.n,0);
}));

test("cache deletion and cache semantic/schema mismatch rebuild exactly from retained rollout and trusted receipts",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("900719925474099312345","900719925474099312345")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 let d=f.open();await drain(d);const expected=values(d);d.close();
 const cache=join(f.directory,"token-usage-derived.sqlite");await rm(cache);
 d=f.open();await drain(d);assert.deepEqual(values(d),expected);
 d.database.prepare("UPDATE usage_cache_version SET version='future-version'").run();d.close();
 d=f.open();await drain(d);assert.equal(d.database.prepare("SELECT version FROM usage_cache_version").get()!.version,DERIVED_CACHE_VERSION);assert.deepEqual(values(d),expected);d.close();
 const corrupt=new DatabaseSync(cache);corrupt.prepare("UPDATE schema_migrations SET checksum='changed' WHERE version=3").run();corrupt.close();
 d=f.open();await drain(d);assert.deepEqual(values(d),expected);
}));

test("deleted or missing rollout retains historical counts across a complete cache rebuild and declares partial coverage",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("123","123")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 let d=f.open();await drain(d);d.close();await rm(f.path);await rm(join(f.directory,"token-usage-derived.sqlite"));
 d=f.open();await drain(d);const s=snapshot(d);assert.equal(s.summary.tokens,"123");assert.equal(s.summary.categories.settled,"123");assert.equal(s.coverage.partial,true);assert.ok(s.coverage.openGaps>0);
}));

test("legacy-only unavailable history survives migration/rebuild without fabricating a rollout or identity",()=>fixture(async f=>{
 f.ledger.recordSource({threadId:thread,turnId:turn,lineage:"old",sourceId:"response",kind:"response",version:0,provider:null,model:null,counts:{totalTokens:"77"}});
 const d=f.open();await drain(d);const s=snapshot(d);assert.equal(s.summary.tokens,"77");assert.equal(s.coverage.partial,true);assert.equal(s.coverage.unknownModelTurns,1);
}));

test("incomplete lines are retried, inode replacement keeps counted history, and body markers never enter retained evidence",()=>fixture(async f=>{
 await writeFile(f.path,start()+line("response_item",{type:"message",content:"PRIVATE_BODY_MARKER"})+count("7","7").slice(0,-1));
 const d=f.open();await drain(d);assert.equal(snapshot(d).summary.tokens,"0");
 await appendFile(f.path,"\n");await drain(d);assert.equal(snapshot(d).summary.tokens,"7");
 await rm(f.path);await writeFile(f.path,start()+count("999","999"));await drain(d);
 assert.equal(snapshot(d).summary.tokens,"7");assert.equal(snapshot(d).coverage.partial,true);
 const retained=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"),{readOnly:true});assert.equal(JSON.stringify(retained.prepare("SELECT data_json FROM usage_events").all()).includes("PRIVATE_BODY_MARKER"),false);retained.close();
}));

test("parser rejects inherited fork counts, deduplicates notifications and flags counter resets",()=>{
 const s=emptyUsageParserState();
 for(const e of [{kind:"session",data:[thread,"provider"]},{kind:"start",data:[turn]},{kind:"context",data:[turn,"model",null]}] as const)parseUsageEvent(s,e,thread);
 parseUsageEvent(s,{kind:"response",data:["parent-thread",turn,"inherited",["100"]]},thread);
 assert.deepEqual(parseUsageEvent(s,{kind:"count",data:[["100"],["100"]]},thread),{});
 const delta=parseUsageEvent(s,{kind:"count",data:[["110"],["10"]]},thread);assert.equal(delta.delta?.counts.totalTokens,"10");
 assert.deepEqual(parseUsageEvent(s,{kind:"count",data:[["110"],["10"]]},thread),{});
 assert.equal(parseUsageEvent(s,{kind:"count",data:[["2"],["2"]]},thread).missing,true);
 assert.equal(retainUsageEvent({type:"response_item",payload:{content:"PRIVATE"}}),null);
});

test("late confirmed participation redivides existing counts without a new token event",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("11","11"));const d=f.open();await drain(d);
 f.ledger.recordInput({threadId:thread,turnId:turn},{inputId:"B",actorId:"B",actorKind:"human",mode:"steer",admission:"confirmed"});d.invalidate(thread);await drain(d);
 assert.equal(snapshot(d,{actorId:"A"}).summary.tokens,"6");assert.equal(snapshot(d,{actorId:"B"}).summary.tokens,"5");assert.equal(snapshot(d).summary.tokens,"11");
}));

test("disable keeps known counts, excludes subsequent responses and preserves a missing-usage state on rebuild",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("11","11",1));const d=f.open();await drain(d);
 // Persist a real disabled interval rather than manipulating the source counts.
 f.source.database.prepare("UPDATE token_usage_coverage SET ends_ms=?").run(at+5);f.source.database.prepare("UPDATE token_usage_scopes SET enabled=0").run();f.source.database.prepare("UPDATE token_usage_turns SET frozen=1").run();
 d.invalidate("*");await appendFile(f.path,count("33","22",6));await drain(d);
 const s=snapshot(d);assert.equal(s.summary.tokens,"11");assert.equal(s.coverage.enabled,false);assert.equal(s.coverage.partial,true);assert.equal(s.coverage.missingUsage,1);
}));

test("exact response records survive compaction counters that never advance and replayed response IDs never double count",()=>fixture(async f=>{
 const response=(id:string,n:string,offset:number)=>line("token_usage_record",{thread_id:thread,turn_id:turn,response_id:id,usage:native(n)},offset);
 await writeFile(f.path,start()+response("r1","100",1)+count("100","100",2)+response("compact","220731",3)+line("turn_context",{turn_id:turn,model:"model-a"},4)+count("100","35969",5)+response("r2","17",6)+count("117","17",7)+response("r2","17",8)+line("event_msg",{type:"task_complete",turn_id:turn},9));
 const d=f.open();await drain(d);const s=snapshot(d);assert.equal(s.summary.tokens,"220848");assert.equal(s.summary.categories.settled,"220848");
}));

test("receipt-only runtime retains confirmed admissions while suppressing durable and ephemeral token writes",()=>fixture(async f=>{
 const {CodexTokenUsageRuntime}=await import('../../apps/opencraft-daemon/src/token-usage-runtime.js');
 f.ledger.recordSource({threadId:thread,turnId:turn,lineage:"legacy",sourceId:"old",kind:"response",version:0,provider:"old",model:"old",counts:{totalTokens:"77"}});
 await writeFile(f.path,start()+line("token_usage_record",{thread_id:thread,turn_id:turn,session_id:thread,response_id:"new-response",usage:native("123"),turn_token_usage:native("123")},1)+line("event_msg",{type:"item_completed",thread_id:thread,turn_id:turn,item:{type:"UserMessage",client_id:"B"}},2));
 const invalidations:string[]=[];
 const runtime=new CodexTokenUsageRuntime(f.ledger,{
   request:async method=>method==="thread/read"?{thread:{path:f.path}}:{data:[{id:turn,status:"inProgress"}],nextCursor:null},
   submission:(_thread,input)=>input==="B"?{threadId:thread,inputId:"B",actorId:"B",actorKind:"human",mode:"steer",sourceKind:"human",submittedAt:at}:null,
   diagnostic:()=>{},derived:{invalidate:(id,path)=>{if(path)invalidations.push(id);}},
 });
 try{
  runtime.initialize({codexHome:f.home});
  const until=Date.now()+2500;while(!invalidations.length&&Date.now()<until)await new Promise(r=>setTimeout(r,10));
  assert.ok(invalidations.length);assert.equal(f.source.database.prepare("SELECT actor_id FROM token_usage_inputs WHERE input_id='B'").get()!.actor_id,"B");
  assert.equal(f.source.database.prepare("SELECT count(*) AS n FROM token_usage_sources").get()!.n,1);assert.equal(f.ledger.readTurn({threadId:thread,turnId:turn})!.observedTokens,"77");
  runtime.threadStarted({thread:{id:"ephemeral",ephemeral:true,path:null,turns:[]}});
  runtime.notification("thread/tokenUsage/updated",{threadId:"ephemeral",turnId:turn,tokenUsage:{total:{totalTokens:"999"}}});
  assert.equal(f.source.database.prepare("SELECT count(*) AS n FROM token_usage_native_counters").get()!.n,0);
 }finally{runtime.close();}
}));

test("source error coverage and settlement survive repeated cache-version rebuilds",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("11","11")+count("-1","-1",2)+line("event_msg",{type:"task_complete",turn_id:turn},3));
 let d=f.open();await drain(d);const expected=values(d);assert.equal(snapshot(d).coverage.partial,true);assert.equal(snapshot(d).summary.categories.provisional,"11");
 for(let i=0;i<3;i++){
  d.database.prepare("UPDATE usage_cache_version SET version='rebuild'").run();d.close();d=f.open();await drain(d);
  assert.deepEqual(values(d),expected);assert.equal(snapshot(d).coverage.partial,true);
 }
}));

test("closed-turn enable changes and empty disabled history update query coverage without a changed receipt fingerprint",()=>fixture(async f=>{
 f.ledger.reconcile({threadId:thread,turnId:turn},{executionState:"completed",participantsComplete:true,usageComplete:false,responsesComplete:false});
 await writeFile(f.path,start()+count("11","11")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 let d=f.open();await drain(d);const revision=snapshot(d).snapshotRevision;
 f.ledger.setEnabled(false);d.invalidate("*");await drain(d);assert.equal(snapshot(d).coverage.enabled,false);assert.ok(snapshot(d).snapshotRevision>revision);assert.equal(snapshot(d).summary.tokens,"11");
 f.ledger.setEnabled(true);d.invalidate("*");await drain(d);assert.equal(snapshot(d).coverage.enabled,true);
 d.close();f.source.database.exec("DELETE FROM token_usage_turns; DELETE FROM token_usage_inputs");f.ledger.setEnabled(false);await rm(join(f.directory,"token-usage-derived.sqlite"));
 d=f.open();await drain(d);assert.equal(snapshot(d).coverage.enabled,false);assert.equal(snapshot(d).summary.turns,0);
}));

test("a late standalone counter reset revises settled usage and rebuilds to the same state",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("11","11")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 let d=f.open();await drain(d);assert.equal(snapshot(d).summary.categories.settled,"11");
 await appendFile(f.path,count("3","3",3));await drain(d);assert.equal(snapshot(d).summary.categories.provisional,"11");const expected=values(d);d.close();await rm(join(f.directory,"token-usage-derived.sqlite"));
 d=f.open();await drain(d);assert.deepEqual(values(d),expected);assert.equal(snapshot(d).coverage.partial,true);
}));

test("switching receipt-only collection back to ledger replays every skipped native token from its original cursor",()=>fixture(async f=>{
 const {CodexTokenUsageRuntime}=await import('../../apps/opencraft-daemon/src/token-usage-runtime.js');
 const response=(id:string,n:string,total:string,offset:number)=>line("token_usage_record",{thread_id:thread,turn_id:turn,session_id:thread,response_id:id,usage:native(n),turn_token_usage:native(total)},offset);
 const before=start()+response("r1","77","77",1)+count("77","77",2);
 await writeFile(f.path,before);f.ledger.recordSource({threadId:thread,turnId:turn,lineage:'native-session:'+thread,sourceId:'r1',kind:'response',version:0,provider:'provider',model:'model-a',counts:{totalTokens:'77',inputTokens:'77',cachedInputTokens:'0',cacheWriteInputTokens:'0',outputTokens:'0',reasoningOutputTokens:'0'}});
 f.ledger.advanceRollout(thread,f.path,String(Buffer.byteLength(before)));
 await appendFile(f.path,response('r2','123','200',3)+count('200','123',4)+line('event_msg',{type:'task_complete',turn_id:turn},5));
 const port={request:async(method:string)=>method==='thread/read'?{thread:{path:f.path}}:{data:[{id:turn,status:'completed'}],nextCursor:null},diagnostic:()=>{}};
 let complete=false;let runtime=new CodexTokenUsageRuntime(f.ledger,{...port,derived:{invalidate:(_id,path)=>{if(path)complete=true;}}});
 try{
  runtime.initialize({codexHome:f.home});let until=Date.now()+2500;while(!complete&&Date.now()<until)await new Promise(r=>setTimeout(r,10));assert.ok(complete);
  assert.equal(f.ledger.rollout(thread)!.cursor,String(Buffer.byteLength(before)));assert.ok(f.ledger.participationCursor(thread,f.path)!>Buffer.byteLength(before));assert.equal(f.ledger.readTurn({threadId:thread,turnId:turn})!.observedTokens,'77');runtime.close();
  runtime=new CodexTokenUsageRuntime(f.ledger,port);runtime.initialize({codexHome:f.home});until=Date.now()+2500;
  while(f.ledger.readTurn({threadId:thread,turnId:turn})!.observedTokens!=='200'&&Date.now()<until)await new Promise(r=>setTimeout(r,10));
  assert.equal(f.ledger.readTurn({threadId:thread,turnId:turn})!.observedTokens,'200');
 }finally{runtime.close();}
}));

test("a late error revises more than one batch of settled history across restart and cache rebuild",()=>fixture(async f=>{
 let text=line('session_meta',{id:thread,model_provider:'provider'});
 for(let n=0;n<40;n++){
  const id=n===0?turn:'turn-'+String(n).padStart(2,'0'),key={threadId:thread,turnId:id};
  if(n>0){f.ledger.startTurn(key,at,'human',true);f.ledger.recordInput(key,{inputId:'A-'+n,actorId:'A',actorKind:'human',mode:'start',admission:'confirmed'});}
  text+=line('event_msg',{type:'task_started',turn_id:id},n*4)+line('turn_context',{turn_id:id,model:'model-a'},n*4+1)+count(String(n+1),'1',n*4+2)+line('event_msg',{type:'task_complete',turn_id:id},n*4+3);
 }
 await writeFile(f.path,text);let d=f.open();await drain(d);assert.equal(snapshot(d).summary.categories.settled,'40');
 await appendFile(f.path,count('0','0',200));let partialHistoricalPass=false;
 for(let i=0;i<100;i++){
  await d.step();const settled=BigInt(snapshot(d).summary.categories.settled??'0');
  if(settled>0n&&settled<39n){partialHistoricalPass=true;break;}
 }
 assert.ok(partialHistoricalPass,'older settled turns must change before the bounded historical refresh finishes');
 d.close();d=f.open();await drain(d);const expected=values(d);assert.equal(snapshot(d).summary.categories.provisional,'40');assert.equal(snapshot(d).summary.settledTurns,0);
 assert.ok(snapshot(d).rows.every(row=>'executionState'in row&&row.executionState==='completed'));
 d.close();await rm(join(f.directory,'token-usage-derived.sqlite'));d=f.open();await drain(d);assert.deepEqual(values(d),expected);
}));

test("the preceding cache schema upgrades without changing derived usage or retained source evidence",()=>fixture(async f=>{
 await writeFile(f.path,start()+count('11','11')+line('event_msg',{type:'task_complete',turn_id:turn},2));let d=f.open();await drain(d);const expected=values(d);d.close();
 const cache=new DatabaseSync(join(f.directory,'token-usage-derived.sqlite'));cache.exec('DROP INDEX token_usage_sources_observed_query; DROP INDEX derived_usage_gaps_thread; DELETE FROM schema_migrations WHERE version>=4');cache.close();
 d=f.open();await drain(d);assert.deepEqual(values(d),expected);
}));

test("retained history reports one source incident per thread and upgrades prior per-turn gap registrations",()=>fixture(async f=>{
 const second={threadId:thread,turnId:'second'};f.ledger.startTurn(second,at,'human',true);f.ledger.recordInput(second,{inputId:'A-second',actorId:'A',actorKind:'human',mode:'start',admission:'confirmed'});
 for(const [key,tokens]of [[{threadId:thread,turnId:turn},'77'],[second,'23']]as const)f.ledger.recordSource({...key,lineage:'old',sourceId:key.turnId,kind:'response',version:0,provider:'provider',model:'model-a',counts:{totalTokens:tokens}});
 let d=f.open();await drain(d);const expected=values(d);assert.equal(snapshot(d).summary.tokens,'100');assert.equal(snapshot(d).coverage.openGapIncidents,2);d.close();
 const cache=new DatabaseSync(join(f.directory,'token-usage-derived.sqlite'));cache.prepare("DELETE FROM token_usage_gaps WHERE gap_key=?").run('retained:'+thread);
 for(const id of [turn,'second'])cache.prepare('INSERT INTO token_usage_gaps VALUES(?,?,?,?,?,?,NULL)').run('server','retained:'+thread+':'+id,thread,null,'unreplayable',at);
 cache.exec('DROP INDEX token_usage_sources_observed_query; DELETE FROM schema_migrations WHERE version>=5');cache.close();
 d=f.open();await drain(d);assert.deepEqual(values(d),expected);assert.equal(snapshot(d).coverage.openGaps,2);assert.equal(snapshot(d).coverage.openGapIncidents,2);
}));

test("retained pre-cutover settled history stays settled when its original rollout is unavailable",()=>fixture(async f=>{
 const key={threadId:thread,turnId:turn};f.ledger.recordSource({...key,lineage:'old',sourceId:'old',kind:'response',version:0,provider:'provider',model:'model-a',counts:{totalTokens:'77'}});f.ledger.reconcile(key,{executionState:'completed',participantsComplete:true,usageComplete:true,responsesComplete:true});
 let d=f.open();await drain(d);const expected=values(d);assert.equal(snapshot(d).summary.categories.settled,'77');assert.equal(snapshot(d).coverage.partial,true);d.close();await rm(join(f.directory,'token-usage-derived.sqlite'));
 d=f.open();await drain(d);assert.deepEqual(values(d),expected);assert.equal(snapshot(d).summary.categories.settled,'77');
}));

test("a temporarily unavailable rollout clears its availability gap after verified catch-up",()=>fixture(async f=>{
 const d=f.open();await drain(d);assert.equal(snapshot(d).coverage.partial,true);
 await writeFile(f.path,start()+count('11','11')+line('event_msg',{type:'task_complete',turn_id:turn},2));await drain(d);
 const s=snapshot(d);assert.equal(s.summary.categories.settled,'11');assert.equal(s.coverage.partial,false);assert.equal(s.coverage.openGaps,0);
}));

test("a deployment without a usage source can start collection later and answer its first ready query",async()=>{
 const {TokenUsageQueryService}=await import('../../apps/opencraft-daemon/src/token-usage-query-service.js');const directory=await mkdtemp(join(tmpdir(),'oc-derived-late-source-'));
 const service=new TokenUsageQueryService({entry:new URL('../../apps/opencraft-daemon/src/token-usage-query-worker.ts',import.meta.url).pathname,databasePath:join(directory,'token-usage.sqlite'),serverId:'server',rollout:{nativeHome:join(directory,'runtime')}});
 let source:TokenUsageStateDatabase|undefined;
 try{
  await new Promise(r=>setTimeout(r,30));source=new TokenUsageStateDatabase(directory);const ledger=new OpenCraftTokenUsageLedger(source,'server',()=>at),key={threadId:thread,turnId:turn};ledger.startTurn(key,at,'human',true);ledger.recordInput(key,{inputId:'A',actorId:'A',actorKind:'human',mode:'start',admission:'confirmed'});ledger.recordSource({...key,lineage:'old',sourceId:'old',kind:'response',version:0,provider:'provider',model:'model-a',counts:{totalTokens:'77'}});
  assert.equal((await service.read(params,admin)).summary.tokens,'77');
 }finally{service.close();source?.close();await rm(directory,{recursive:true,force:true});}
});

test("v6 cache upgrades its recency index without discarding ready projections or renumbering migrations",()=>fixture(async f=>{
 await writeFile(f.path,start()+count('11','11')+line('event_msg',{type:'task_complete',turn_id:turn},2));let d=f.open();await drain(d);
 const expected=values(d),position=d.database.prepare('SELECT seq FROM usage_position').get()!.seq;
 const history=d.database.prepare('SELECT * FROM schema_migrations WHERE version<=6 ORDER BY version').all();d.close();
 const cache=new DatabaseSync(join(f.directory,'token-usage-derived.sqlite'));cache.exec('DROP INDEX token_usage_sources_observed_query; DELETE FROM schema_migrations WHERE version=7');cache.close();
 d=f.open();
 assert.equal(d.database.prepare('SELECT seq FROM usage_position').get()!.seq,position,'ready cache was not reset');
 assert.deepEqual(d.database.prepare('SELECT * FROM schema_migrations WHERE version<=6 ORDER BY version').all(),history);
 assert.equal(d.database.prepare('SELECT max(version) AS version FROM schema_migrations').get()!.version,7);
 assert.deepEqual(values(d),expected);await drain(d);assert.deepEqual(values(d),expected);
}));

test("an unchanged complete rollout is not re-resolved through Codex Core on every pass",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("5","5")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 let resolves=0;
 const storage=new CodexNativeStorage(()=>f.home);
 const derived=new RolloutDerivedTokenUsage({databasePath:join(f.directory,"token-usage.sqlite"),nativeHome:f.home,serverId:"server",
  nativeHomes:()=>storage.homes(),resolveSource:(id,path)=>{resolves++;return storage.resolve(id,path);}});
 try{
  await derived.discover();await drain(derived);const before=snapshot(derived).summary.tokens;assert.notEqual(before,"0");
  const settled=resolves;
  for(let i=0;i<5;i++){await derived.discover();await drain(derived);}
  assert.equal(resolves,settled,"complete unchanged file skipped without resolving its source");
  await appendFile(f.path,count("7","7",3));
  await derived.discover();await drain(derived);
  assert.ok(resolves>settled,"growth is read");
  const retained=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"),{readOnly:true});
  try{assert.equal(Number(retained.prepare("SELECT cursor FROM usage_files").get()!.cursor),(await stat(f.path)).size,"appended bytes are read");}finally{retained.close();}
  assert.ok(BigInt(snapshot(derived).summary.tokens)>=BigInt(before));
 }finally{derived.close();}
}));

for (const mode of ["truncate", "replace"] as const) {
 test(`a ${mode}d complete rollout takes the validated read path and preserves known usage`,()=>fixture(async f=>{
  const text=start()+count("5","5")+line("event_msg",{type:"task_complete",turn_id:turn},2);
  await writeFile(f.path,text);
  let resolves=0;
  const storage=new CodexNativeStorage(()=>f.home);
  const d=new RolloutDerivedTokenUsage({databasePath:join(f.directory,"token-usage.sqlite"),nativeHome:f.home,serverId:"server",
   resolveSource:(id,path)=>{resolves++;return storage.resolve(id,path);}});
  try{
   await drain(d);assert.equal(snapshot(d).summary.tokens,"5");const settled=resolves;
   if(mode==="truncate")await writeFile(f.path,start());
   else {await writeFile(f.path+".replacement",text);await rename(f.path+".replacement",f.path);}
   await drain(d);
   assert.ok(resolves>settled,"changed source cannot use the unchanged-file shortcut");
   assert.equal(snapshot(d).summary.tokens,"5","retained historical usage survives source loss");
   assert.equal(snapshot(d).coverage.partial,true);
  }finally{d.close();}
 }));
}

test("a preset source-replaced rollout with a changed inode is not rewritten on later passes, and a later readable source still updates",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("5","5")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 const d=f.open();await drain(d);assert.equal(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).coverage.partial,false);
 await rename(f.path,f.path+".orig");
 await writeFile(f.path,start()+count("999","999"));
 const retained=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"));
 retained.prepare("UPDATE usage_files SET error='source-replaced', complete=1 WHERE thread_id=?").run(thread);retained.close();
 await drain(d);
 const probe=new DatabaseSync(join(f.directory,"token-usage-derived.sqlite"),{readOnly:true});
 const version=()=>Number(probe.prepare("PRAGMA data_version").get()!.data_version);
 try{
  const marked=version();
  for(let i=0;i<3;i++)await drain(d);
  assert.equal(version(),marked,"steady source-replaced passes must not write token-usage-derived.sqlite");
  assert.equal(snapshot(d).summary.tokens,"5","replacement bytes are not adopted");
  assert.equal(snapshot(d).coverage.partial,true);
  await rm(f.path);await rename(f.path+".orig",f.path);
  await appendFile(f.path,count("9","4",3)+line("event_msg",{type:"task_complete",turn_id:turn},4));
  await drain(d);
  assert.equal(snapshot(d).summary.tokens,"9");assert.equal(snapshot(d).summary.categories.settled,"9");assert.equal(snapshot(d).coverage.partial,false);
  const recovered=version();
  await drain(d);
  assert.equal(version(),recovered,"a recovered rollout is not rewritten on the next pass");
 }finally{probe.close();}
}));

test("a source-replaced rollout with a stable session mismatch is not rewritten on later passes",()=>fixture(async f=>{
 const other="019a0000-0000-7000-8000-000000000099";
 await writeFile(f.path,line("session_meta",{id:other,model_provider:"provider"})+line("event_msg",{type:"task_started",turn_id:turn})+count("5","5"));
 const d=f.open();await drain(d);
 const probe=new DatabaseSync(join(f.directory,"token-usage-derived.sqlite"),{readOnly:true});
 const version=()=>Number(probe.prepare("PRAGMA data_version").get()!.data_version);
 try{
  const marked=version();
  for(let i=0;i<3;i++)await drain(d);
  assert.equal(version(),marked,"session mismatch must not rewrite token-usage-derived.sqlite once recorded");
  assert.equal(snapshot(d).coverage.partial,true);
  const retained=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"),{readOnly:true});
  try{assert.equal(retained.prepare("SELECT error FROM usage_files").get()!.error,"source-replaced");}finally{retained.close();}
 }finally{probe.close();}
}));

test("a resolver failure before rollout identity is known is retried in the same instance",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("5","5")+line("event_msg",{type:"task_complete",turn_id:turn},2));
 let unavailable=true;
 const storage=new CodexNativeStorage(()=>f.home);
 const d=new RolloutDerivedTokenUsage({databasePath:join(f.directory,"token-usage.sqlite"),nativeHome:f.home,serverId:"server",
  resolveSource:async(id,path)=>{if(unavailable)throw new Error("Native HOME is unavailable");return storage.resolve(id,path);}});
 try{
  await drain(d);assert.notEqual(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).coverage.partial,true);
  const retained=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"),{readOnly:true});
  try{const row=retained.prepare("SELECT identity,error,complete FROM usage_files").get()!;assert.equal(row.identity,null);assert.equal(row.error,"source-replaced");assert.equal(row.complete,1);}finally{retained.close();}
  unavailable=false;await drain(d);
  assert.equal(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).summary.categories.settled,"5");assert.equal(snapshot(d).coverage.partial,false);
 }finally{d.close();}
}));

test("a same-size in-place correction of a session mismatch is read again",()=>fixture(async f=>{
 const other="019a0000-0000-7000-8000-000000000099";
 const body=line("event_msg",{type:"task_started",turn_id:turn})+line("turn_context",{turn_id:turn,model:"model-a"})+count("5","5")+line("event_msg",{type:"task_complete",turn_id:turn},2);
 const bad=line("session_meta",{id:other,model_provider:"provider"})+body,good=line("session_meta",{id:thread,model_provider:"provider"})+body;
 assert.equal(Buffer.byteLength(bad),Buffer.byteLength(good));
 await writeFile(f.path,bad);
 const d=f.open();await drain(d);assert.notEqual(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).coverage.partial,true);
 const before=await stat(f.path);
 await writeFile(f.path,good);
 const after=await stat(f.path);
 assert.equal(after.ino,before.ino);assert.equal(after.size,before.size);assert.notEqual(after.mtimeMs,before.mtimeMs);
 await drain(d);
 assert.equal(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).summary.categories.settled,"5");assert.equal(snapshot(d).coverage.partial,false);
}));

test("a same-inode truncate that is written back is read again",()=>fixture(async f=>{
 const original=start()+count("5","5")+line("event_msg",{type:"task_complete",turn_id:turn},2);
 await writeFile(f.path,original);
 const d=f.open();await drain(d);assert.equal(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).coverage.partial,false);
 const inode=(await stat(f.path)).ino;
 await writeFile(f.path,start());
 assert.equal((await stat(f.path)).ino,inode,"truncate keeps the inode");
 await drain(d);assert.equal(snapshot(d).summary.tokens,"5");assert.equal(snapshot(d).coverage.partial,true);
 await writeFile(f.path,original+count("9","4",3)+line("event_msg",{type:"task_complete",turn_id:turn},4));
 assert.equal((await stat(f.path)).ino,inode,"rewrite keeps the inode");
 await drain(d);
 assert.equal(snapshot(d).summary.tokens,"9");assert.equal(snapshot(d).summary.categories.settled,"9");assert.equal(snapshot(d).coverage.partial,false);
}));

test("close during the unchanged-file stat does not access a closed database",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("5","5"));const d=f.open();await drain(d);
 const pending=d.step();d.close();assert.equal(await pending,false);
}));

for (const rejected of [false, true]) {
 test(`close during source resolution ignores a late ${rejected ? "failure" : "success"}`,()=>fixture(async f=>{
  await writeFile(f.path,start()+count("5","5"));
  const storage=new CodexNativeStorage(()=>f.home);
  let pause=false,release!:()=>void,reached!:()=>void;
  const waiting=new Promise<void>(resolve=>{reached=resolve;});
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const d=new RolloutDerivedTokenUsage({databasePath:join(f.directory,"token-usage.sqlite"),nativeHome:f.home,serverId:"server",
   resolveSource:async(id,path)=>{
    if(pause){reached();await gate;if(rejected)throw new Error("source unavailable");}
    return storage.resolve(id,path);
   }});
  try{
   await drain(d);pause=true;await appendFile(f.path,count("7","2",3));
   const pending=d.step();await waiting;d.close();release();
   assert.equal(await pending,false);
  }finally{release();try{d.close();}catch{}}
 }));
}

test("a legacy float64-rounded NTFS identity upgrades in place and continues reading appended usage",()=>fixture(async f=>{
 await writeFile(f.path,start()+count("5","5"));
 let d=f.open();await drain(d);d.close();
 const realStat=await stat(f.path,{bigint:true});
 const ntfsIno=0x0042_0000_0001_2345n;
 const differentNtfsIno=0x0043_0000_0001_2345n;
 assert.notEqual(BigInt(Number(ntfsIno)),ntfsIno);
 let activeIno=ntfsIno;
 const roundedIdentity=`${realStat.dev}:${Number(ntfsIno)}`;
 const exactIdentity=`${realStat.dev}:${ntfsIno}`;
 const retained=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"));
 retained.prepare("UPDATE usage_files SET identity=? WHERE thread_id=?").run(roundedIdentity,thread);
 retained.close();

 const probe=await open(f.path,"r");
 const proto=Object.getPrototypeOf(probe) as {stat:typeof probe.stat};
 await probe.close();
 const originalHandleStat=proto.stat;
 const originalFsStat=fsPromises.stat;
 const patchStat=<T extends {dev:number|bigint;ino:number|bigint}>(result:T,bigint?:boolean):T=>{
  if(BigInt(result.ino)===realStat.ino&&BigInt(result.dev)===realStat.dev){
   return Object.assign(Object.create(Object.getPrototypeOf(result)),result,{
    ino:bigint?activeIno:Number(activeIno),
   });
  }
  return result;
 };
 proto.stat=(async function(this:typeof probe,options?:{bigint?:boolean}){
  return patchStat(await originalHandleStat.call(this,options as never),options?.bigint);
 }) as typeof probe.stat;
 fsPromises.stat=(async function(path:Parameters<typeof originalFsStat>[0],options?:{bigint?:boolean}){
  return patchStat(await originalFsStat(path,options as never),options?.bigint);
 }) as typeof originalFsStat;

 try{
  await appendFile(f.path,count("9","4",3)+line("event_msg",{type:"task_complete",turn_id:turn},4));
  d=f.open();await drain(d);
  assert.equal(snapshot(d).summary.tokens,"9");
  assert.equal(snapshot(d).summary.categories.settled,"9");
  assert.equal(snapshot(d).coverage.partial,false);
  d.close();

  const expectedSize=(await originalFsStat(f.path)).size;
  const check=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"),{readOnly:true});
  const upgraded=check.prepare("SELECT cursor,identity,error,complete FROM usage_files WHERE thread_id=?").get(thread) as Record<string,unknown>;
  check.close();
  assert.equal(upgraded.cursor,expectedSize);
  assert.equal(upgraded.identity,exactIdentity);
  assert.equal(upgraded.error,null);
  assert.equal(upgraded.complete,1);

  // A genuinely different NTFS inode must still be flagged as source-replaced.
  activeIno=differentNtfsIno;
  d=f.open();await drain(d);
  assert.equal(snapshot(d).coverage.partial,true);
  d.close();
  const checkReplaced=new DatabaseSync(join(f.directory,"token-usage-retained.sqlite"),{readOnly:true});
  const replaced=checkReplaced.prepare("SELECT identity,error FROM usage_files WHERE thread_id=?").get(thread) as Record<string,unknown>;
  checkReplaced.close();
  assert.equal(replaced.identity,exactIdentity);
  assert.equal(replaced.error,"source-replaced");
 }finally{
  proto.stat=originalHandleStat;
  fsPromises.stat=originalFsStat;
 }
}));
