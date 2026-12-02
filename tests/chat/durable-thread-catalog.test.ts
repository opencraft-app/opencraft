import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { openManagedDatabase, SqliteLifecycleError } from "@opencraft/sqlite-node";
import { resolveStoreMigrations } from "@opencraft/sqlite-node";
import { OpenCraftHostStateDatabase, OPENCRAFT_HOST_STATE_MIGRATIONS, OPENCRAFT_HOST_STATE_BASELINE, OPENCRAFT_HOST_BOT_STATE, OPENCRAFT_HOST_IOA_CREATORS, OPENCRAFT_HOST_SENDER_ORIGINS } from "../../apps/opencraft-daemon/src/opencraft-host-state-database";
import { DurableThreadCatalog } from "../../apps/opencraft-daemon/src/durable-thread-catalog";

const row = (id: string, updatedAt: number, name = id) => ({ id, cwd: "/fixture", updatedAt, createdAt: 1, recencyAt: null, name,
  preview: "fixture preview", status: { type: "idle" }, ephemeral: false, turns: [{ items: [{ text: "private history MUST NOT persist" }] }], extra: { secret: "not metadata" } });
const query = { sortKey: "updated_at", sortDirection: "desc", useStateDbOnly: true };
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "oc-durable-catalog-"));
  const owner = new OpenCraftHostStateDatabase(root);
  t.after(async () => { owner.close(); await rm(root, { recursive: true, force: true }); });
  return { root, owner };
}

test("v4 to v5 migration preserves every existing row and checksum history; tampering refuses without moving data", async () => {
  const root = await mkdtemp(join(tmpdir(), "oc-catalog-upgrade-")), path = join(root, "codex-host-queue.sqlite");
  try {
    const { database: old } = openManagedDatabase({ path, migrations: [
      {version: 1, name: "codex-host-state", sql: OPENCRAFT_HOST_STATE_BASELINE},
      {version: 2, name: "codex-bot-state", sql: OPENCRAFT_HOST_BOT_STATE},
      {version: 3, name: "ioa-thread-creators", sql: OPENCRAFT_HOST_IOA_CREATORS},
      {version: 4, name: "message-sender-origins", sql: OPENCRAFT_HOST_SENDER_ORIGINS},
    ] });
    old.exec(`INSERT INTO message_senders VALUES('t','m','{"kind":"employee","loginName":"alice"}',1);
      INSERT INTO ioa_thread_creators VALUES('t','alice'); INSERT INTO ioa_message_presence VALUES('t','m','alice');
      INSERT INTO ioa_participant_state VALUES('t',7); INSERT INTO message_sender_origins VALUES('t','m','parent');
      INSERT INTO codex_host_queue VALUES('q','t','client','[]',1,1,1,'queued',NULL,NULL);`);
    const oldTables = ["message_senders", "ioa_thread_creators", "ioa_message_presence", "ioa_participant_state", "message_sender_origins", "codex_host_queue"];
    const migratedRows = (db: DatabaseSync) => oldTables.map(table => table === "ioa_thread_creators"
      ? db.prepare("SELECT thread_id,login_name FROM ioa_thread_creators").all()
      : db.prepare(`SELECT * FROM ${table === "codex_host_queue" ? "opencraft_host_queue" : table}`).all());
    const before = oldTables.map(table => old.prepare(`SELECT * FROM ${table}`).all());
    const history = old.prepare("SELECT * FROM schema_migrations ORDER BY version").all(); old.close();
    let owner = new OpenCraftHostStateDatabase(root);
    assert.equal(owner.outcome.status, "migrated"); assert.ok(owner.outcome.backupPath); assert.deepEqual(owner.outcome.movedAsidePaths, []);
    assert.deepEqual(migratedRows(owner.database), before);
    const creator = owner.database.prepare("SELECT creator_actor_id,creator_display_name FROM ioa_thread_creators WHERE thread_id='t'").get();
    assert.equal(creator?.creator_actor_id, null);
    assert.equal(creator?.creator_display_name, null);
    assert.deepEqual(owner.database.prepare("SELECT * FROM schema_migrations WHERE version<=4 ORDER BY version").all(), history);
    assert.equal(owner.database.prepare("SELECT MAX(version) AS n FROM schema_migrations").get()?.n, resolveStoreMigrations("opencraft-host-state-database", OPENCRAFT_HOST_STATE_MIGRATIONS).at(-1)!.version);
    owner.close(); owner = new OpenCraftHostStateDatabase(root); assert.equal(owner.outcome.status, "up-to-date"); owner.close();
    const tamper = new DatabaseSync(path); tamper.exec("UPDATE schema_migrations SET checksum='tampered' WHERE version=4"); tamper.close();
    assert.throws(() => new OpenCraftHostStateDatabase(root), e => e instanceof SqliteLifecycleError && e.kind === "history-mismatch");
    const read = new DatabaseSync(path, {readOnly: true}); assert.deepEqual(migratedRows(read), before); read.close();
  } finally { await rm(root, {recursive: true, force: true}); }
});

test("server catalog persists only metadata; deterministic local pagination and warm restart do not wait for remote reads", async t => {
  const {owner} = await fixture(t); let calls = 0;
  const catalog = new DurableThreadCatalog(owner.database, { list: async p => {
    calls++; return {data: p.archived ? [row("archived", 9)] : p.cursor ? [row("c", 2)] : [row("b", 3), row("a", 3)], nextCursor: !p.archived && !p.cursor ? "native-page-2" : null};
  }, changed: () => {} }); t.after(() => catalog.close());
  await catalog.refresh(); assert.equal(calls, 3);
  const first = await catalog.list({...query, limit: 1}); assert.deepEqual(first.data.map(t=>t.id),["a"]);
  const second = await catalog.list({...query, limit: 1, cursor: first.nextCursor}); assert.deepEqual(second.data.map(t=>t.id),["b"]);
  assert.deepEqual((await catalog.list({...query,cursor:second.nextCursor})).data.map(t=>t.id),["c"]);
  assert.deepEqual((await catalog.list({...query,archived:true})).data.map(t=>t.id),["archived"]);
  const stored = owner.database.prepare("SELECT metadata_json FROM opencraft_thread_catalog").all().map(r=>String(r.metadata_json)).join();
  assert.ok(!stored.includes("MUST NOT persist") && !stored.includes("not metadata")); assert.deepEqual(first.data[0]!.turns,[]);
  catalog.close();
  const restarted = new DurableThreadCatalog(owner.database, {list: () => new Promise(()=>{}),changed:()=>{}}); t.after(()=>restarted.close());
  assert.deepEqual((await restarted.list(query)).data.map(t=>t.id),["a","b","c"]);
  assert.equal(restarted.supports({sortKey:"created_at"}),false);
  assert.equal(restarted.supports({...query,searchTerm:"a"}),false,"advanced queries preserve native behavior");
  await assert.rejects(restarted.list({...query,cursor:"opencraft-catalog-v1:bad"}), /cursor/);
});

test("partial pages and failed refresh keep the last successful directory and completion timestamp", async t => {
  const {owner} = await fixture(t); let fail = false, at = 100;
  const catalog = new DurableThreadCatalog(owner.database,{list:async p=>{
    if(fail && p.cursor) throw Error("offline");
    return {data: p.archived?[]:fail?[row("new",9)]:[row("old",1)],nextCursor: fail&&!p.archived?"next":null};
  },changed:()=>{}},()=>at);t.after(()=>catalog.close());
  await catalog.refresh(); fail=true;at+=3_600_001;
  await assert.rejects(catalog.refresh());
  const result=await catalog.list(query);assert.deepEqual(result.data.map(t=>t.id),["old"]);
  assert.equal(result.catalog.lastSuccessAt,100);assert.equal(result.catalog.state,"error");
});

test("newer events and tombstones fence old in-flight pages, including deletion of an unseen row", async t => {
  const {owner}=await fixture(t);let release:(v:unknown)=>void=()=>{};
  const catalog=new DurableThreadCatalog(owner.database,{list:p=>p.archived?Promise.resolve({data:[],nextCursor:null}):new Promise(resolve=>{release=resolve}),changed:()=>{}});t.after(()=>catalog.close());
  const job=catalog.refresh();
  catalog.observe("thread/started",{thread:row("a",10,"new title")});
  catalog.observe("thread/deleted",{threadId:"b"});
  release({data:[row("a",1,"old title"),row("b",2)],nextCursor:null});await job;
  catalog.observe("thread/read",{threadId:"a"},{thread:row("a",1,"late read")});
  const result=await catalog.list(query);
  assert.deepEqual(result.data.map(t=>[t.id,t.name]),[["a","new title"]]);
});

test("closing synchronization revokes late results before the owner closes its DB", async t => {
  const {owner}=await fixture(t);let release:(v:unknown)=>void=()=>{};
  const catalog=new DurableThreadCatalog(owner.database,{list:()=>new Promise(resolve=>{release=resolve}),changed:()=>assert.fail("closed service cannot publish")});
  const job=catalog.refresh();catalog.close();release({data:[row("late",1)],nextCursor:null});await job;
  assert.equal(owner.database.prepare("SELECT COUNT(*) AS n FROM opencraft_thread_catalog").get()?.n,0);
});

test("real remote adapter serves its server-owned catalog and keeps advanced native queries separate", async t => {
  const { MemoryTransport } = await import("@opencraft/appserver-transport-memory");
  const { CodexEngineAdapter } = await import("../../apps/opencraft-daemon/src/codex-engine-adapter");
  const { stampLogicalClientFrame } = await import("@opencraft/app-host-protocol");
  const root = await mkdtemp(join(tmpdir(),"oc-catalog-adapter-"));
  let nativeLists = 0;
  let emitNative: (message: unknown) => void = () => {};
  const transport = new MemoryTransport({receive(frame,peer){
    emitNative = message => peer.send(JSON.stringify(message));
    const request = JSON.parse(frame); if(request.id===undefined)return;
    if(request.method==="thread/list")nativeLists++;
    const result=request.method==="initialize"?{userAgent:"fixture",platform:"linux",codexHome:"/remote"}
      :request.method==="thread/list"?{data:request.params.archived?[]:[row("remote",10)],nextCursor:null}
      :{data:[],nextCursor:null};
    peer.send(JSON.stringify({id:request.id,result}));
  }});
  const adapter = new CodexEngineAdapter({kind:"remote",transport,attachmentHistoryDirectory:root,logDiagnostic:()=>{}});
  t.after(async()=>{await adapter.close();await rm(root,{recursive:true,force:true});});
  const frames:any[]=[];adapter.subscribeMessage(frame=>frames.push(JSON.parse(frame)));
  let sequence=0;
  const rpc=async(method:string,params={})=>{
    const id=++sequence;await adapter.send(stampLogicalClientFrame(JSON.stringify({id,method,params}),"catalog-reader"));
    const deadline=Date.now()+2000;
    while(!frames.some(frame=>frame.id===id)){assert.ok(Date.now()<deadline,"adapter reply timed out");await new Promise(r=>setTimeout(r,1));}
    return frames.find(frame=>frame.id===id);
  };
  await adapter.connect();
  assert.equal((await rpc("thread/list",query)).error.code,-32600,"cache cannot bypass initialized reader admission");
  await rpc("initialize");
  const first=await rpc("thread/list",query);
  assert.deepEqual(first.result.data.map((t:any)=>t.id),["remote"]);assert.deepEqual(first.result.data[0].turns,[]);
  assert.equal(first.result.catalog.state,"ready");assert.equal(nativeLists,2,"one server-owned active/archive synchronization");
  await rpc("thread/list",query);assert.equal(nativeLists,2,"another reader list does not rescan the remote directory");
  emitNative({method:"turn/started",params:{threadId:"remote",turn:{id:"live-turn",status:"inProgress"}}});
  assert.equal((await rpc("thread/list",query)).result.data[0].status.type,"active");
  assert.ok(frames.some(frame=>frame.method==="opencraft/thread-catalog/changed" && frame.params.change?.status?.type==="active"));
  emitNative({method:"turn/completed",params:{threadId:"remote",turn:{id:"live-turn",status:"completed"}}});
  assert.equal((await rpc("thread/list",query)).result.data[0].status.type,"idle");
  await rpc("thread/list",{...query,searchTerm:"native"});assert.equal(nativeLists,3,"advanced filters retain native admission and semantics");
});

test("partial source coverage imports healthy rows without deleting cached rows or advancing the full watermark", async t => {
  const { owner } = await fixture(t); let partial = false, at = 100;
  const catalog = new DurableThreadCatalog(owner.database, { list: async p => ({
    data: p.archived ? [] : [row(partial ? "fresh" : "retained", partial ? 9 : 1)], nextCursor: null,
    ...(partial ? { catalog: { state: "error", coverage: "partial" } } : {}),
  }), changed: () => {} }, () => at); t.after(() => catalog.close());
  await catalog.refresh(); partial = true; at += 3_600_001;
  await assert.rejects(catalog.refresh(), /refresh failed/);
  const page = await catalog.list(query);
  assert.deepEqual(page.data.map(row => row.id), ["fresh", "retained"]);
  assert.equal(page.catalog.state, "error"); assert.equal(page.catalog.coverage, "partial");
  assert.equal(page.catalog.lastSuccessAt, 100);
  const state = owner.database.prepare("SELECT watermark,last_full_ms FROM opencraft_catalog_sync WHERE archived=0").get();
  assert.equal(state?.watermark, 1); assert.equal(state?.last_full_ms, 100);
  partial = false; at += 1;
  await catalog.refresh();
  assert.deepEqual((await catalog.list(query)).data.map(row => row.id), ["retained"]);
});

test("first partial import exposes healthy rows and all-source failure cannot certify an empty directory", async t => {
  const { owner } = await fixture(t); let healthy = true;
  const catalog = new DurableThreadCatalog(owner.database, { list: async p => ({
    data: healthy && !p.archived ? [row("fresh", 5)] : [], nextCursor: null,
    catalog: { state: "error", coverage: "partial" },
  }), changed: () => {} }); t.after(() => catalog.close());
  const page = await catalog.list(query);
  assert.deepEqual(page.data.map(row => row.id), ["fresh"]); assert.equal(page.catalog.coverage, "partial");
  healthy = false; await assert.rejects(catalog.refresh(), /refresh failed/);
  assert.deepEqual((await catalog.list(query)).data.map(row => row.id), ["fresh"]);
  await assert.rejects(catalog.list({ ...query, archived: true }), /refresh failed/);
});


test("live execution survives a later idle metadata refresh and stale turn completion", async t => {
  const {owner} = await fixture(t);
  const catalog = new DurableThreadCatalog(owner.database, {list: async p => ({data:p.archived?[]:[row("a",10)], nextCursor:null}), changed:()=>{}});
  t.after(()=>catalog.close()); await catalog.refresh();
  catalog.observe("turn/started", {threadId:"a",turn:{id:"first"}});
  await catalog.refresh();
  assert.equal((await catalog.list(query)).data[0]!.status.type,"active");
  catalog.observe("turn/started", {threadId:"a",turn:{id:"second"}});
  catalog.observe("turn/completed", {threadId:"a",turn:{id:"first",status:"completed"}});
  assert.equal((await catalog.list(query)).data[0]!.status.type,"active");
  catalog.observe("thread/status/changed", {threadId:"a",status:{type:"active",activeFlags:["waitingOnApproval"]}});
  await catalog.refresh();
  assert.deepEqual((await catalog.list(query)).data[0]!.status,{type:"active",activeFlags:["waitingOnApproval"]});
  catalog.observe("turn/completed", {threadId:"a",turn:{id:"second",status:"completed"}});
  assert.equal((await catalog.list(query)).data[0]!.status.type,"idle");
  catalog.observe("turn/started",{threadId:"a",turn:{id:"third"}});
  const saved=JSON.parse(String(owner.database.prepare("SELECT metadata_json FROM opencraft_thread_catalog WHERE thread_id='a'").get()!.metadata_json));
  assert.equal(saved.status.type,"notLoaded","execution never becomes durable metadata");
  catalog.close();
  const restarted=new DurableThreadCatalog(owner.database,{list:()=>new Promise(()=>{}),changed:()=>{}});t.after(()=>restarted.close());
  assert.equal((await restarted.list(query)).data[0]!.status.type,"notLoaded");
});

test("disconnect discards execution facts and fences an old in-flight refresh",async t=>{
 const {owner}=await fixture(t);let release:((v:unknown)=>void)|undefined;
 const catalog=new DurableThreadCatalog(owner.database,{list:async p=>p.archived?{data:[],nextCursor:null}:release===undefined?{data:[row("a",10)],nextCursor:null}:new Promise(r=>{release=r}),changed:()=>{}});
 t.after(()=>catalog.close());await catalog.refresh();catalog.observe("turn/started",{threadId:"a",turn:{id:"live"}});
 release=()=>{};const old=catalog.refresh();catalog.resetExecution();release({data:[{...row("a",10),status:{type:"active",activeFlags:[]}}],nextCursor:null});await old;
 assert.equal((await catalog.list(query)).data[0]!.status.type,"notLoaded");
});


test("turn start fences deletion by an older full-directory snapshot", async t=>{
 const {owner}=await fixture(t);let at=100,release:((v:unknown)=>void)|null=null,hold=false;
 const catalog=new DurableThreadCatalog(owner.database,{list:async p=>p.archived?{data:[],nextCursor:null}:hold?new Promise(r=>{release=r}):{data:[row("a",10)],nextCursor:null},changed:()=>{}},()=>at);
 t.after(()=>catalog.close());await catalog.refresh();at+=3_600_001;hold=true;const refresh=catalog.refresh();
 catalog.observe("turn/started",{threadId:"a",turn:{id:"new"}});release!({data:[],nextCursor:null});await refresh;
 assert.equal((await catalog.list(query)).data[0]!.status.type,"active");
});


test("volatile snapshots agree with current execution and reset retires prior captures without rewriting metadata",async t=>{
 const {owner}=await fixture(t);let status:any={type:"idle"};const events:any[]=[];
 const catalog=new DurableThreadCatalog(owner.database,{list:async p=>({data:p.archived?[]:[{...row("a",10),status}],nextCursor:null}),changed:event=>{if(event)events.push(event);}});
 t.after(()=>catalog.close());await catalog.refresh();const initial=events.length;
 status={type:"active",activeFlags:[]};await catalog.refresh();
 assert.ok(events.length>initial,"changed native observation publishes despite identical durable metadata");
 catalog.observe("turn/started",{threadId:"a",turn:{id:"live"}});
 const {SNAPSHOT_START}=await import("../../packages/app-host-server/src/thread-directory/snapshots.js");
 const snapshot=await catalog.list({...query,cursor:SNAPSHOT_START});
 assert.equal(snapshot.data[0]!.status.type,"active");
 const stored=String(owner.database.prepare("SELECT metadata_json FROM opencraft_thread_catalog WHERE thread_id='a'").get()!.metadata_json);
 assert.equal(JSON.parse(stored).status.type,"notLoaded");
 catalog.resetExecution();
 assert.equal(String(owner.database.prepare("SELECT metadata_json FROM opencraft_thread_catalog WHERE thread_id='a'").get()!.metadata_json),stored,"disconnect never rewrites durable metadata");
 // Freeze the source so the new snapshot cannot acquire another connection's facts.
 status={type:"notLoaded"};
 assert.equal((await catalog.list({...query,cursor:SNAPSHOT_START})).data[0]!.status.type,"notLoaded");
});
