import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "vite";
import { VALDI_SIDEBAR, createSidebarContractGaps, valdiSidebarConversationRow } from "../../../tests/fixtures/valdi-sidebar-probe";

const output = process.env.OPENCRAFT_MENU_LATENCY_OUTPUT ?? "/tmp/opencraft-sidebar-menu-latency";
const sampleCount = Number(process.env.OPENCRAFT_PERFORMANCE_SAMPLES ?? 3);
assert.ok(Number.isSafeInteger(sampleCount) && sampleCount >= 3 && sampleCount <= 100);
const source = `
import React,{useState} from 'react';
import * as Popover from '@radix-ui/react-popover';
import {createIntlTestRoot} from '/tests/fixtures/intl-root.tsx';
import {Sidebar} from '/apps/workbench-web/src/components/sidebar.tsx';
import {SidebarLayoutStore} from '@opencraft/sidebar-layout';
import {legacyDirectServerProjectionFromHost} from '@opencraft/workbench-runtime';
import {initializeAppearanceTheme,setThemePreference} from '/apps/workbench-web/src/appearance-theme.ts';
import '/apps/workbench-web/src/styles/app.scss';
initializeAppearanceTheme();
const layout=await SidebarLayoutStore.open({load:async()=>null,save:async()=>{}});
const count=Number(new URL(location.href).searchParams.get('rows')||200);
const initial=Array.from({length:count},(_,i)=>({id:'t'+i,title:'Conversation '+i,project:'workspace',status:'ready',updatedAt:Date.now()/1000-i,connectionHostId:'local',connectionHostLabel:'Local',...legacyDirectServerProjectionFromHost({hostId:'local',hostKind:'local',label:'Local'})}));
let snapshot={revision:0,mode:'creator',modes:[{id:'creator',label:'By creator'}],hideRowBadge:false,notice:null};
const listeners=new Set();const publish=patch=>{snapshot={...snapshot,...patch,revision:snapshot.revision+1};for(const listener of listeners)listener()};
let groupAvatar=null,groupCollapsed=false;
const grouping={id:'probe',getSnapshot:()=>snapshot,subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener)},watch:()=>()=>{},project:refs=>{window.projections++;return[{id:'all',label:'All conversations',avatarUrl:groupAvatar,collapsed:groupCollapsed,threads:refs}]},setMode:mode=>publish({mode}),toggleGroup:()=>{groupCollapsed=!groupCollapsed;publish({})}};
// Synthetic badge content; the controlled plugin contract and Radix popover are real.
const badge={id:'probe',placement:new URL(location.href).searchParams.has('title')?'title':undefined,Component:({threadId,open,onOpenChange,onCloseAutoFocus,portalContainer})=><Popover.Root open={open} onOpenChange={onOpenChange}><Popover.Trigger asChild><button aria-label={'People '+threadId}>People</button></Popover.Trigger><Popover.Portal container={portalContainer}><Popover.Content onCloseAutoFocus={onCloseAutoFocus}>Participants {threadId}</Popover.Content></Popover.Portal></Popover.Root>};
window.rowsProcessed=0;window.projections=0;window.actions=[];
const actions={onRename:async()=>{},onFork:async()=>{},onArchive:async()=>window.actions.push('archive'),onDelete:async()=>{},onSetPinned:async()=>window.actions.push('pin')};
const capabilities=()=>({pin:true,rename:true,fork:true,archive:true,delete:true});
function App(){const[rows,setRows]=useState(initial);const[active,setActive]=useState('t0');window.fixture={setRows,setActive,initial,setThemePreference,setMode:grouping.setMode,setGroupAvatar:value=>{groupAvatar=value;publish({})}};return <div style={{width:320,height:800,display:'flex'}}><Sidebar threads={rows} activeHostId='local' activeThreadId={active} sidebarLayout={layout} threadActions={actions} threadBadge={badge} threadListGrouping={grouping} threadCapabilities={capabilities} pendingTitle={()=>{window.rowsProcessed++;return undefined}} onSelectThread={(_,id)=>setActive(id)} onNewTask={()=>{}} onOpenSettings={()=>{}} showFooter={false}/></div>}
createIntlTestRoot(document.getElementById('root')).render(<App/>);`;

const vite = await createServer({
  configFile: false, root: process.cwd(), logLevel: "error",
  resolve: { dedupe: ["react", "react-dom"] },
  cacheDir: "node_modules/.vite-sidebar-menu-latency",
  optimizeDeps: { noDiscovery: true, include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "@radix-ui/react-context-menu", "@radix-ui/react-dropdown-menu", "@radix-ui/react-popover", "@tanstack/react-query", "hoist-non-react-statics", "react-is", "scheduler"] },
  esbuild: { jsx: "automatic" }, server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [{
    name: "sidebar-menu-latency-fixture",
    resolveId: id => id === "/fixture.tsx" ? id : null,
    load: id => id === "/fixture.tsx" ? source : null,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/?")) return next();
        res.setHeader("content-type", "text/html");
        res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/fixture.tsx"></script>');
      });
    },
  }],
});
let browser: any;
const evidence: unknown[] = [];
const contract = createSidebarContractGaps("the sidebar menu probe");
try {
  await mkdir(output, { recursive: true });
  await vite.listen();
  const pw = await import(process.env.OPENCRAFT_PLAYWRIGHT_MODULE ?? "playwright");
  browser = await pw.chromium.launch({ headless: true, args: process.env.OPENCRAFT_CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : [], executablePath: process.env.OPENCRAFT_CHROMIUM_EXECUTABLE });
  // The row menu the Valdi sidebar owns: a right click on a row (or the row's
  // More button) opens one floating role="menu" inside the sidebar's shadow root.
  for (const rows of [30, 200]) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.addInitScript("window.__name=v=>v");
    await page.goto(`http://127.0.0.1:${(vite.httpServer!.address() as any).port}/?rows=${rows}`);
    const firstRow = page.locator(valdiSidebarConversationRow("t0"));
    await firstRow.waitFor();
    const menu = page.getByRole("menu");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const samples = [];
    for (let i = 0; i < sampleCount; i++) {
      const sample = await page.evaluate(async ({ surface, row }) => {
        const w = window as any;
        const root = document.querySelector(`${surface} > div`)!.shadowRoot!;
        const before = { rows: w.rowsProcessed, projections: w.projections };
        const start = performance.now();
        root.querySelector(row)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 100, clientY: 200, button: 2 }));
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error("Menu did not open")), 10_000);
          const check = () => root.querySelector('[role="menu"]') ? requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }) : requestAnimationFrame(check);
          check();
        });
        return { ms: performance.now() - start, rowsProcessed: w.rowsProcessed - before.rows, projections: w.projections - before.projections };
      }, { surface: VALDI_SIDEBAR.surface, row: valdiSidebarConversationRow("t0") });
      assert.equal(sample.rowsProcessed, 0, "opening a row menu must not reconstruct the list");
      assert.equal(sample.projections, 0, "opening a row menu must not rerun product grouping");
      samples.push(sample);
      assert.equal(await menu.count(), 1);
      // Valdi draws icons on canvas; the contract is that the action carries one.
      assert.equal(await page.getByRole("menuitem", { name: "Archive", exact: true }).locator("canvas").count(), 1);
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    // Keyboard activation of the row's More button opens the same single menu and keeps the row DOM.
    const rowNode = await firstRow.elementHandle();
    const more = page.locator(`[id^="oc-sidebar-row-more-"][id$="_t0"]`);
    contract.expect(
      (await more.getAttribute("aria-label")) !== (await firstRow.getAttribute("aria-label")),
      'a row\'s More button has the same accessible name as the row itself (was "Actions for <title>")',
    );
    await more.focus(); await more.press("Enter");
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => (window as any).actions), ["pin"]);
    assert.equal(await rowNode!.evaluate((node, selector) => node === (node.getRootNode() as ShadowRoot).querySelector(selector), valdiSidebarConversationRow("t0")), true, "acting on a row keeps its DOM node");
    // Thread badge contributions (an extension point) are not rendered by the Valdi sidebar.
    contract.expect(await page.getByRole("button", { name: "People t0", exact: true }).count() > 0, "threadBadge contributions are not rendered on sidebar rows");
    // Navigation can change selection without an outside pointer event (Browser POP): it closes the row menu.
    await page.locator(valdiSidebarConversationRow("t1")).dispatchEvent("contextmenu", { clientX: 120, clientY: 240, button: 2 });
    await menu.waitFor();
    await page.evaluate(() => (window as any).fixture.setActive("t2"));
    await menu.waitFor({ state: "hidden" });
    // Opening the list filters keeps the isolated menu-update cost and survives a catalog refresh.
    const filters = page.getByRole("button", { name: "Filters", exact: true });
    const filterPopover = page.locator("#oc-sidebar-filter-popover");
    const beforeFilter = await page.evaluate(() => ({ rows: (window as any).rowsProcessed, projections: (window as any).projections }));
    await filters.click();
    await filterPopover.waitFor();
    assert.deepEqual(await page.evaluate(() => ({ rows: (window as any).rowsProcessed, projections: (window as any).projections })), beforeFilter);
    await page.evaluate(() => (window as any).fixture.setRows((window as any).fixture.initial.slice(1)));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await filterPopover.count(), 1, "a catalog refresh must preserve the independent filters owner");
    await page.keyboard.press("Escape");
    await filterPopover.waitFor({ state: "hidden" });
    await page.evaluate(() => (window as any).fixture.setRows((window as any).fixture.initial));
    // The filters and a row menu are exclusive owners.
    await filters.click();
    await filterPopover.waitFor();
    // Pick a row the open popover does not cover, so the pointer really lands on a row.
    const popoverBounds = await filterPopover.boundingBox();
    assert.ok(popoverBounds);
    let rowBounds: { x: number; y: number; width: number; height: number } | null = null;
    for (const id of ["t9", "t8", "t7", "t6"]) {
      const box = await page.locator(valdiSidebarConversationRow(id)).boundingBox();
      if (box && box.y > popoverBounds.y + popoverBounds.height + 4) { rowBounds = box; break; }
    }
    assert.ok(rowBounds, "a row below the open filters is visible");
    await page.mouse.click(rowBounds.x + rowBounds.width / 2, rowBounds.y + rowBounds.height / 2, { button: "right" });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    contract.expect(
      await filterPopover.count() === 0 && await page.getByRole("menuitem", { name: "Archive", exact: true }).count() === 1,
      "a right click on a row while Filters are open neither dismisses them nor opens the row menu (the old modal menu did both)",
    );
    await page.keyboard.press("Escape");
    await filterPopover.waitFor({ state: "hidden" });
    await menu.waitFor({ state: "hidden" });
    await firstRow.click({ button: "right" });
    await menu.waitFor();
    assert.equal(await filterPopover.count(), 0, "a row menu and the filters are never open together");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    // Hidden/removed/disabled targets cannot leave an orphan menu owner.
    for (const change of ["disabled", "removed", "mode"]) {
      await firstRow.click({ button: "right" });
      await menu.waitFor();
      await page.evaluate(change => {
        const f = (window as any).fixture;
        if (change === "disabled") f.setRows(f.initial.map((row: any, i: number) => i === 0 ? { ...row, interactionAvailable: false } : row));
        else if (change === "removed") f.setRows(f.initial.slice(1));
        else f.setMode(null);
      }, change);
      await menu.waitFor({ state: "hidden" });
      await page.evaluate(() => (window as any).fixture.setRows((window as any).fixture.initial));
      await page.evaluate(() => (window as any).fixture.setMode("creator"));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await menu.count(), 0, "restoring a disabled/removed row must not restore its old menu");
    }
    assert.deepEqual(errors, []);
    evidence.push({ rows, cpuRate: 4, samples, interactionRegression: true });
    await page.close();
  }
  for (const touch of [false, true]) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.addInitScript("window.__name=v=>v");
    await page.goto(`http://127.0.0.1:${(vite.httpServer!.address() as any).port}/?rows=3`);
    await page.locator(valdiSidebarConversationRow("t2")).waitFor();
    await page.evaluate(theme => (window as any).fixture.setThemePreference(theme), theme);
    const menu = page.getByRole("menu");
    // The whole-list display context (right click / long press on a group heading) has no Valdi counterpart.
    contract.missing("a group heading has no list-level context menu for display settings (right click / long press)");
    // A held touch or a right click on a row opens that row's menu without selecting it.
    const rowContextTarget = page.locator(valdiSidebarConversationRow("t1"));
    const selectedBefore = await page.locator(`${VALDI_SIDEBAR.row}[aria-current="page"]`).getAttribute("id");
    if (touch) {
      const box = await rowContextTarget.boundingBox(); assert.ok(box);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, radiusX: 1, radiusY: 1, force: 1, id: 1 }] });
      await page.waitForTimeout(850);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.getByRole("menuitem", { name: "Rename", exact: true }).waitFor();
      assert.equal(await menu.count(), 1, "a held touch opens exactly the row's menu, and its release does not dismiss it");
      await page.keyboard.press("Escape"); await menu.waitFor({ state: "hidden" });
    } else {
      await rowContextTarget.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Rename", exact: true }).waitFor();
      assert.equal(await menu.count(), 1);
      await page.keyboard.press("Escape"); await menu.waitFor({ state: "hidden" });
    }
    assert.equal(await page.locator(`${VALDI_SIDEBAR.row}[aria-current="page"]`).getAttribute("id"), selectedBefore, "opening a row menu cannot select its conversation");
    // Grouping mode selection now lives in the Filters popover.
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#oc-sidebar-filter-popover").waitFor();
    await page.locator("#oc-sidebar-group-mode-__default__").click();
    // Task flow projects rows into the Recent flow (row ids carry their section).
    await page.locator(`${VALDI_SIDEBAR.row}[id^="oc-sidebar-row-recent_"]`).first().waitFor();
    if (await page.locator("#oc-sidebar-filter-popover").count() === 0) await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#oc-sidebar-group-mode-creator").click();
    await page.getByRole("button", { name: "All conversations", exact: true }).waitFor();
    if (await page.locator("#oc-sidebar-filter-popover").count()) await page.keyboard.press("Escape");
    // Creator group headings carried an avatar slot whose geometry is stable when the photo arrives.
    contract.missing("creator group headings have no avatar (fallback slot and stable label geometry)");
    // Section headings are disclosures: Enter toggles, a second Enter restores.
    const heading = page.getByRole("button", { name: "All conversations", exact: true });
    const initiallyExpanded = (await heading.getAttribute("aria-expanded")) === "true";
    assert.notEqual(await heading.getAttribute("aria-expanded"), null, "a section heading exposes aria-expanded");
    contract.expect(await heading.getAttribute("aria-controls") !== null, "a section heading does not identify its rows with aria-controls");
    await heading.focus(); await heading.press("Enter");
    await page.waitForFunction(([selector, expected]) => document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div')?.shadowRoot?.querySelector(selector)?.getAttribute("aria-expanded") === expected, ["#oc-sidebar-section-all", String(!initiallyExpanded)] as const);
    await heading.press("Enter");
    await page.waitForFunction(([selector, expected]) => document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div')?.shadowRoot?.querySelector(selector)?.getAttribute("aria-expanded") === expected, ["#oc-sidebar-section-all", String(initiallyExpanded)] as const);
    // An unavailable row cannot be acted on, and recovers when it is available again.
    await page.evaluate(() => { const f = (window as any).fixture; f.setRows(f.initial.map((row: any, i: number) => i === 0 ? { ...row, interactionAvailable: false } : row)); });
    await page.waitForFunction(selector => document.querySelector('[data-testid="valdi-workbench-sidebar-surface"] > div')?.shadowRoot?.querySelector(selector)?.getAttribute("aria-disabled") === "true", valdiSidebarConversationRow("t0"));
    await page.locator(valdiSidebarConversationRow("t0")).dispatchEvent("contextmenu", { clientX: 100, clientY: 120, button: 2 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await menu.count(), 0, "an unavailable row cannot acquire a menu owner");
    await page.evaluate(() => (window as any).fixture.setRows((window as any).fixture.initial));
    await page.locator(valdiSidebarConversationRow("t0")).click({ button: "right" });
    await menu.waitFor();
    await page.keyboard.press("Escape"); await menu.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    evidence.push({ touch, theme, rowContext: true, modeSelection: true, keyboardDisclosures: true, availability: true });
    await context.close();
  }
  // Badges placed on the title line (title-only rows and their geometry) depend on the badge extension point.
  contract.missing("title-placed thread badges and title-only row geometry have no Valdi counterpart");
  await writeFile(`${output}/contract-gaps.json`, JSON.stringify(contract.gaps, null, 2));
  contract.assertNone();
  console.log(JSON.stringify({ passed: true, output, evidence }));
} finally {
  await writeFile(`${output}/result.json`, JSON.stringify(evidence, null, 2));
  await browser?.close(); await vite.close();
}
