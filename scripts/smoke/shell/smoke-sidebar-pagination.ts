import assert from "node:assert/strict";
import { createServer } from "vite";

// Real query owner and Sidebar; only the remote catalog boundary is synthetic.
const source = `
import React from 'react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {useHostThreadCatalogQueries} from '/apps/workbench-web/src/runtime/use-host-thread-catalog-queries';
import {loadMoreHostThreadCatalogs} from '/apps/workbench-web/src/runtime/host-thread-catalog';
import {Sidebar} from '/apps/workbench-web/src/components/sidebar';
import {CreatorGrouping} from '/plugins/thread-participants/src/creator-grouping';
import {createThreadParticipantsBadge} from '/plugins/thread-participants/src/participants-badge';
import {projectAppServerThread,legacyDirectServerProjectionFromHost} from '@opencraft/workbench-runtime';
import {createIntlTestRoot} from '/tests/fixtures/intl-root';
import {UiPreferencesProvider,openWorkbenchUiPreferences} from '/apps/workbench-web/src/runtime/ui-preferences-runtime';
import {SidebarLayoutStore} from '@opencraft/sidebar-layout';
import {initializeAppearanceTheme} from '/apps/workbench-web/src/appearance-theme';
import '/apps/workbench-web/src/styles/app.scss';
// Compile the lazy renderer before measuring; the deployed smoke measures cold navigation.
await import('/apps/workbench-web/src/components/sidebar-valdi-impl');
initializeAppearanceTheme();
const layout=await SidebarLayoutStore.open({load:async()=>null,save:async(_s,d)=>d});
const preferences=await openWorkbenchUiPreferences();
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
const profile={hostId:'fixture',hostKind:'local',enabled:true,includeInSidebar:true,autoConnect:true,revision:1};
const rows=Array.from({length:500},(_,i)=>({id:'task-'+i,name:'Pagination task '+i,cwd:'',createdAt:1700000000,updatedAt:1800000000-i*86400,preview:'',ephemeral:false,source:'cli',status:{type:'idle'},turns:[]}));
const reads=[];
let releaseContinuation;
const continuation=new Promise(resolve=>{releaseContinuation=resolve});
const runtime={getSnapshot:()=>({phase:'ready'}),resources:{threads:{async list({cursor,limit}){const start=Number(cursor??0);const result={data:rows.slice(start,start+limit),nextCursor:start+limit<rows.length?String(start+limit):null};reads.push({cursor,limit,count:result.data.length,bytes:new TextEncoder().encode(JSON.stringify(result)).length});if(cursor!==null)await continuation;else performance.mark('pagination-first-page');return result;}}}};
const registry={peekRuntime:()=>runtime,ensureConnected:async()=>runtime};
const watchedIds=new Set();
const noSubscribe=()=>()=>{};
const knownCreator={phase:'ready',data:{creator:'Fixture creator',participants:[]}};
const unobservedCreator={phase:'loading',data:null};
const participants={
  subscribe:noSubscribe,
  getSnapshot:(_host,id)=>id.startsWith('task-')?knownCreator:unobservedCreator,
  watch:(_host,id)=>{watchedIds.add(id);return()=>{}},
};
const grouping=new CreatorGrouping('creators',{subscribe:noSubscribe,getSnapshot:()=>({accountKey:'fixture',loginName:'Fixture creator'})},participants);
const badge=createThreadParticipantsBadge('fixture-badge',participants);
function App(){const[active,setActive]=React.useState(false);const[q]=useHostThreadCatalogQueries([{profile,currentProfile:()=>profile,management:null,registry,enabled:true,queryKey:['appserver','fixture','threads','sidebar-pages','updated_at','desc',false,1,null,0]}]);
window.pagination={reads,watchedIds,releaseContinuation,get fetching(){return q.isFetching},get loaded(){return q.data?.data.length??0},creator(){grouping.setMode('creator')},anchor(){setActive(true);grouping.setFilterEnabled(true)},standard(){grouping.setMode(null)}};
const threads=(q.data?.data??[]).map(t=>({...projectAppServerThread(t),connectionHostId:'fixture',connectionHostLabel:'Fixture',...legacyDirectServerProjectionFromHost({hostId:'fixture',hostKind:'local',label:'Fixture'})}));
const cached={...threads[0],id:'cached',title:'Cached older conversation',updatedAt:1600000000,interactionAvailable:false};
const anchor={...cached,id:'anchor',title:'Current cached conversation'};
const directory=threads.length?[...threads,cached,anchor]:threads;
return <div style={{height:'100vh',width:320,display:'flex',flexDirection:'column'}}><Sidebar threads={active?[...threads,anchor]:threads} directoryThreads={directory} activeHostId='fixture' activeThreadId={active?'anchor':''} sidebarLayout={layout} threadListGrouping={grouping} threadBadge={active?badge:undefined} threadCatalogs={[{hostId:'fixture',label:'Fixture',phase:q.isFetching?'loading':'ready',partial:q.hasNextPage}]} onLoadMoreThreadCatalog={()=>{void loadMoreHostThreadCatalogs([{query:q,currentProfile:()=>profile,currentPhase:()=>runtime.getSnapshot().phase,currentManagement:()=>null}])}} onSelectThread={()=>{}} onNewTask={()=>{}} onOpenSettings={()=>{}} /></div>}
createIntlTestRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><UiPreferencesProvider runtime={preferences}><App/></UiPreferencesProvider></QueryClientProvider>);
`;
const server = await createServer({
  configFile: false,
  root: process.cwd(),
  logLevel: "error",
  resolve: { dedupe: ["react", "react-dom"] },
  cacheDir: "node_modules/.vite-pagination",
  esbuild: { jsx: "automatic", target: "esnext" },
  server: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "pagination-fixture",
      resolveId: (id) => (id === "/pagination.tsx" ? id : null),
      load: (id) => (id === "/pagination.tsx" ? source : null),
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (req.url !== "/") return next();
          res.setHeader("content-type", "text/html");
          res.end('<div id="root"></div><script type="module" src="/pagination.tsx"></script>');
        });
      },
    },
  ],
});
const { chromium } = await import(process.env.OPENCRAFT_PLAYWRIGHT_MODULE ?? "playwright");
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.resolvedUrls!.local[0]!, { waitUntil: "domcontentloaded" });
  // Vite may compile the fixture on first navigation. Measure from the first
  // response so the budget covers catalog projection and real Sidebar paint.
  await page.waitForFunction(() => performance.getEntriesByName("pagination-first-page").length > 0, null, {
    timeout: 60000,
  });
  const row = page.locator(".oc-sidebar-row").first();
  await row.waitFor({ state: "visible", timeout: 5000 });
  const firstScreenMs = await page.evaluate(
    () => performance.measure("pagination-first-screen", "pagination-first-page").duration,
  );
  assert.ok(firstScreenMs <= 5000, `first page remained invisible for ${firstScreenMs} ms`);
  const first = await page.evaluate(() => (window as any).pagination.reads);
  assert.equal(first.length, 1, "first screen must not drain all 500 threads");
  assert.equal(first[0].count, 50);
  assert.ok(first[0].bytes < 128 * 1024, "first page byte budget");
  const rowCount = () => page.locator(".oc-sidebar-row").count();
  const initial = await rowCount();
  assert.ok(initial >= 10 && initial <= 30, "bounded initial rows");
  assert.equal(await page.getByText("Cached older conversation", { exact: true }).count(), 0);
  await page.waitForTimeout(500);
  assert.equal((await page.evaluate(() => (window as any).pagination.reads)).length, 1, "idle must not auto-page");
  for (let i = 0; i < 5; i++) await page.getByRole("button", { name: "Show more", exact: true }).last().click();
  await page.waitForFunction(() =>
    (window as any).pagination.reads.some((read: { cursor: string | null }) => read.cursor === "50"),
  );
  assert.equal(await row.isVisible(), true, "first-page rows remain visible while the continuation is pending");
  await page.evaluate(() => (window as any).pagination.releaseContinuation());
  await page.waitForFunction(() => (window as any).pagination.loaded === 100);
  await page.evaluate(() => (window as any).pagination.creator());
  await page.getByRole("button", { name: "Fixture creator", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Loading creators…" }).count(), 0);
  assert.deepEqual(
    await page.evaluate(() => {
      const watched = (window as any).pagination.watchedIds;
      return [watched.has("task-0"), watched.has("cached")];
    }),
    [true, false],
    "only confirmed rows are watched for creator metadata",
  );
  assert.ok((await rowCount()) <= 30, "creator view is also bounded");
  const more = page.getByRole("button", { name: "Show more", exact: true });
  await more.first().click();
  await page.waitForTimeout(100);
  assert.ok((await rowCount()) > 10, "creator show more reveals another page");
  await page.evaluate(() => (window as any).pagination.anchor());
  await page.getByText("Current cached conversation", { exact: true }).waitFor({ state: "visible", timeout: 5000 });
  assert.equal(await page.getByText("Cached older conversation", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Loading creators…" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Creator unknown" }).count(), 1);
  assert.equal(await page.evaluate(() => (window as any).pagination.watchedIds.has("anchor")), false);
  await page.evaluate(() => (window as any).pagination.standard());
  await page.getByRole("button", { name: "Creator unknown" }).waitFor({ state: "hidden" });
  await page.getByText("Current cached conversation", { exact: true }).waitFor({ state: "visible", timeout: 5000 });
  assert.equal(
    await page.evaluate(() => (window as any).pagination.watchedIds.has("anchor")),
    false,
    "the row badge cannot subscribe for an unconfirmed anchor in the standard list either",
  );
  assert.deepEqual(errors, []);
  if (process.env.OPENCRAFT_SSH_UI_ARTIFACT_DIR)
    await page.screenshot({ path: process.env.OPENCRAFT_SSH_UI_ARTIFACT_DIR + "/sidebar-pagination.png" });
  console.log(
    JSON.stringify({ status: "passed", fixtureThreads: 500, firstPage: first[0], firstScreenMs, initialRows: initial }),
  );
} finally {
  await browser?.close();
  await server.close();
}
