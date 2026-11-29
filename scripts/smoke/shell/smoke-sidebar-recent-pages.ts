import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const source=`
import React from 'react';import {createIntlTestRoot} from '/tests/fixtures/intl-root.tsx';
import {Sidebar} from '/apps/workbench-web/src/components/sidebar.tsx';
import {initializeAppearanceTheme} from '/apps/workbench-web/src/appearance-theme.ts';
import {UiPreferencesProvider,openWorkbenchUiPreferences} from '/apps/workbench-web/src/runtime/ui-preferences-runtime.tsx';
import {SidebarLayoutStore} from '@opencraft/sidebar-layout';
import {legacyDirectServerProjectionFromHost} from '@opencraft/workbench-runtime';
import '/apps/workbench-web/src/styles/app.scss';initializeAppearanceTheme();
const layout=await SidebarLayoutStore.open({load:async()=>null,save:async(_,v)=>v});const preferences=await openWorkbenchUiPreferences();
const mixed = new URLSearchParams(location.search).has('mixed');
const day = new Date(); day.setHours(12,0,0,0);
const today = day.getTime()/1000;
const makeRows=(n)=>[...Array.from({length:8},(_,i)=>({id:'pin'+i,title:'Pinned '+String(i+1).padStart(2,'0'),pinned:true})),...Array.from({length:n},(_,i)=>({id:'recent'+i,title:'Recent '+String(i+1).padStart(2,'0')})),...(mixed ? Array.from({length:3},(_,i)=>({id:'sub'+i,title:'Sub-agent '+i,parentThreadId:'recent10'})) : [])].map((row,i)=>({...row,project:'opencraft',status:'ready',connectionHostId:'host',connectionHostLabel:'Local',updatedAt:today-(mixed && i<19 ? i : (mixed ? i-18 : i)*86400),...legacyDirectServerProjectionFromHost({hostId:'host',hostKind:'local',label:'Local'})}));
function Fixture(){const [rows,setRows]=React.useState(makeRows(31));window.setCount=n=>setRows(makeRows(n));return <UiPreferencesProvider runtime={preferences}><div className='shell-sidebar__column' data-navigation-layout={new URLSearchParams(location.search).get('layout')} style={{width:320,height:'100vh',gridTemplateColumns:'minmax(0,1fr)',gridTemplateRows:location.search.includes('layout=mobile')?'0 minmax(0,1fr)':'minmax(0,1fr)'}}><div className='shell-sidebar__scroll'><Sidebar threads={rows} activeHostId='host' activeThreadId='recent30' sidebarLayout={layout} onSelectThread={()=>{}} onNewTask={()=>{}} onOpenSettings={()=>{}} showFooter={false}/></div></div></UiPreferencesProvider>};createIntlTestRoot(document.getElementById('root'),undefined,new URLSearchParams(location.search).get('locale')??'en-US').render(<Fixture/>);`;
const vite=await createServer({configFile:false,root:process.cwd(),logLevel:'error',resolve:{dedupe:['react','react-dom']},esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:0,hmr:false},plugins:[{name:'fixture',resolveId:id=>id==='/fixture.tsx'?id:null,load:id=>id==='/fixture.tsx'?source:null,configureServer(server){server.middlewares.use((req,res,next)=>{if(req.url?.split('?')[0]!=='/')return next();res.setHeader('content-type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/fixture.tsx"></script>')})}}]});
let browser:any;
try{await vite.listen();const pw=await import(process.env.OPENCRAFT_PLAYWRIGHT_MODULE??'playwright');const {chromium}=pw.default??pw;browser=await chromium.launch({headless:true,executablePath:process.env.OPENCRAFT_CHROMIUM_EXECUTABLE});const output=await mkdtemp(join(tmpdir(),'sidebar-recent-pages-'));
for(const touch of [false,true])for(const theme of ['light','dark'])for(const locale of ['en-US','zh-CN']){
console.log(JSON.stringify({touch,theme,locale}));
const page=await browser.newPage({viewport:{width:touch?390:1000,height:560},hasTouch:touch,isMobile:touch});const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message));await page.addInitScript(t=>{(window as any).__name=(v:any)=>v;localStorage.setItem('opencraft.appearance-theme',t)},theme);const url='http://127.0.0.1:'+(vite.httpServer!.address() as any).port+'/?locale='+locale+'&layout='+(touch?'mobile':'desktop');
const waitRows=async(count:number)=>{await page.waitForFunction(n=>document.querySelectorAll('[data-thread-id^="recent"]').length===n,count);};
const pinned=page.getByRole('region',{name:/^(Pinned|置顶)$/,exact:true});
const recent=page.getByRole('region',{name:/^(Recent|最近)$/,exact:true});
const rows=recent.locator('.sidebar-activity-item');
const menuButton=page.getByRole('button',{name:/^(Filters|筛选)$/,exact:true});
const moreLabel=/^(Show more|查看更多)$/;
const lessLabel=/^(Show less|收起)$/;
const openMenu=async()=>{if(touch)await menuButton.tap();else await menuButton.press('Enter');return page.getByRole('menu');};
const useMenu=async(label:RegExp)=>{const item=(await openMenu()).getByRole('menuitem',{name:label});if(touch)await item.tap();else await item.press('Enter');};
const checkMenu=async(more:boolean,less:boolean)=>{
 const menu=await openMenu();
 assert.equal(await menu.getByRole('menuitem',{name:moreLabel}).count(),Number(more));
 assert.equal(await menu.getByRole('menuitem',{name:lessLabel}).count(),Number(less));
 await page.keyboard.press('Escape');
 await menu.waitFor({state:'hidden'});
};
// Same-day rows followed by a parent with sub-agents and older, dated rows.
await page.setViewportSize({width:touch?390:1000,height:1200});
await page.goto(url+'&mixed=1');
await rows.first().waitFor({timeout:60000});
await page.waitForFunction(touch => {
  const root = document.querySelector<HTMLElement>(touch ? '.shell-sidebar__scroll' : '.sidebar-activity-list')!;
  const items = document.querySelector<HTMLElement>('.sidebar-activity-group[data-collapsed="false"] .sidebar-activity-group__items')!;
  const row = [...items.querySelectorAll('.sidebar-activity-item')].at(-1);
  const readingBottom = root.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(root).paddingBottom) || 0);
  const remaining = readingBottom - items.getBoundingClientRect().bottom;
  return row && root.querySelector('[data-thread-id="sub2"]')
    && remaining >= -1 && remaining < row.getBoundingClientRect().height + 30;
}, touch, {timeout:4000});
const recentRoots = recent.locator('[data-thread-id^="recent"]');
const fittedCount = await recentRoots.count();
assert.ok(fittedCount > 10 && fittedCount < 31, 'fill uses the available space without draining the directory');
assert.equal(await recent.locator('.sidebar-activity-pagination').count(),0,'the list has no paging row');
await checkMenu(true,false);
await page.screenshot({path:join(output,locale+'-'+theme+'-'+(touch?'touch':'desktop')+'-tall.png')});
const firstFittedRow = await rows.first().elementHandle();
await page.setViewportSize({width:touch?390:1000,height:560});
assert.equal(await recentRoots.count(),fittedCount,'shrinking keeps already revealed conversations');
assert.ok(await firstFittedRow!.evaluate(el=>el.isConnected),'resizing preserves existing row nodes');
await useMenu(moreLabel);await waitRows(Math.min(fittedCount+10,31));
await useMenu(lessLabel);await waitRows(fittedCount);
await page.goto(url);
await rows.first().waitFor({timeout:60000});
assert.equal(await rows.count(),10,'selected recent row outside the page does not change page size');
assert.equal(await pinned.locator('.sidebar-activity-item').count(),6);
await pinned.getByRole('button',{name:/^(Pinned|置顶)$/,exact:true}).click();
await pinned.getByRole('button',{name:moreLabel}).click();
await page.waitForFunction(()=>document.querySelectorAll('[aria-label="Pinned"] .sidebar-activity-item, [aria-label="置顶"] .sidebar-activity-item').length===8);
assert.equal(await rows.count(),10,'pinned paging is independent');
await recent.getByRole('button',{name:/^(Recent|最近)$/,exact:true}).click();
if(!touch){
 const openContext=async()=>{
  await page.locator('.sidebar-list-toolbar > span').click({button:'right'});
  const menu=page.getByRole('menu');
  await menu.waitFor();
  return menu;
 };
 const selectContext=async(label:RegExp)=>{
  const menu=await openContext();
  await menu.getByRole('menuitem',{name:label}).click();
  await menu.waitFor({state:'hidden'});
 };
 const checkNoContextPaging=async()=>{
  const menu=await openContext();
  assert.equal(await menu.getByRole('menuitem',{name:moreLabel}).count(),0);
  assert.equal(await menu.getByRole('menuitem',{name:lessLabel}).count(),0);
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
 };
 await selectContext(moreLabel);await waitRows(20);
 await recent.getByRole('button',{name:/^(Recent|最近)$/,exact:true}).click();
 await checkNoContextPaging();
 await recent.getByRole('button',{name:/^(Recent|最近)$/,exact:true}).click();
 await page.getByRole('radio',{name:/^(Private|私密)$/,exact:true}).click();
 await checkNoContextPaging();
 await page.getByRole('radio',{name:/^(Recent|最近)$/,exact:true}).click();
 await waitRows(20);
 await selectContext(lessLabel);await waitRows(10);
}
for(const count of [20,30,31]){
 await useMenu(moreLabel);await waitRows(count);
 assert.equal(await pinned.locator('.sidebar-activity-item').count(),8);
}
await checkMenu(false,true);
assert.equal(await recent.locator('.sidebar-activity-pagination').count(),0,'exhaustion adds no footer');
await rows.last().scrollIntoViewIfNeeded();
await page.screenshot({path:join(output,locale+'-'+theme+'-'+(touch?'touch':'desktop')+'.png')});
await useMenu(lessLabel);await waitRows(10);
await useMenu(moreLabel);await waitRows(20);
await recent.getByRole('button',{name:/^(Recent|最近)$/,exact:true}).click();
await checkMenu(false,false);
await recent.getByRole('button',{name:/^(Recent|最近)$/,exact:true}).click();
assert.equal(await rows.count(),20,'collapse keeps the current page');
await useMenu(lessLabel);
// Programmatic scrollTop alone must not load; reaching the boundary via real user scroll reveals one page.
const scroll=page.locator(touch?'.shell-sidebar__scroll':'.sidebar-activity-list');
await scroll.evaluate(el=>{el.scrollTop=0;});await page.waitForTimeout(80);
const firstRow=await rows.first().elementHandle();
await scroll.dispatchEvent('wheel',{deltaY:-20});await scroll.dispatchEvent('wheel',{deltaX:80,deltaY:5});await page.waitForTimeout(50);assert.equal(await rows.count(),10);
// Prior downward wheel or scrollbar pointerdown that did not reach the end must not leave sticky scroll intent.
await scroll.dispatchEvent('wheel',{deltaY:120});
await scroll.dispatchEvent('pointerdown',{buttons:1});await scroll.dispatchEvent('pointerup',{buttons:0});
await page.waitForTimeout(320);
await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight-el.clientHeight;});await page.waitForTimeout(100);
assert.equal(await rows.count(),10,'programmatic scrollTop after completed downward scroll/scrollbar interaction does not load');
// Exercise both inputs in one browser task at the actual boundary, before
// React can commit the requested page.
const raceCounts=[];
for(const wheelFirst of [true,false]){
 await scroll.evaluate(el=>{el.scrollTop=0;});
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const more=(await openMenu()).getByRole('menuitem',{name:moreLabel});
 await more.evaluate((item:HTMLElement,{touch,wheelFirst})=>{
  const root=document.querySelector<HTMLElement>(touch?'.shell-sidebar__scroll':'.sidebar-activity-list')!;
  const wheel=()=>{
   const end=root.scrollHeight-root.clientHeight;
   if(end<=0)throw new Error('The fixture must be able to scroll');
   root.scrollTop=end;
   root.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:120}));
  };
  if(wheelFirst){wheel();item.click();}
  else{item.click();wheel();}
 },{touch,wheelFirst});
 await page.waitForFunction(()=>document.querySelectorAll('[data-thread-id^="recent"]').length>10);
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 raceCounts.push(await rows.count());
 await useMenu(lessLabel);await waitRows(10);
}
assert.deepEqual(raceCounts,[20,20],'wheel and menu each request the same page, in either order');
await scroll.evaluate(el=>{el.scrollTop=0;});await page.waitForTimeout(80);
const pullToEnd=async(target:any)=>{
 if(touch){
  const box=await target.boundingBox();const x=box!.x+box!.width/2,y=box!.y+box!.height-80;
  await target.evaluate((el:HTMLElement)=>{el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight-30);});await page.waitForTimeout(30);
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-100}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
 }else{
  await target.evaluate((el:HTMLElement)=>{el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight-30);});await page.waitForTimeout(30);
  await target.dispatchEvent('wheel',{deltaY:120});
  await target.evaluate((el:HTMLElement)=>{el.scrollTop=el.scrollHeight-el.clientHeight;});
 }
};
const topBefore=await scroll.evaluate(el=>el.scrollHeight-el.clientHeight);
await scroll.evaluate(el=>{
 let reached=0;
 const atEnd=()=>{if(el.scrollHeight-el.clientHeight-el.scrollTop<=2)reached=performance.now();};
 const observer=new MutationObserver(()=>{
  if(document.querySelectorAll('[data-thread-id^="recent"]').length<20)return;
  (window as any).appendMs=reached ? performance.now()-reached : null;
  observer.disconnect();
  el.removeEventListener('scroll',atEnd);
 });
 el.addEventListener('scroll',atEnd,{passive:true});
 observer.observe(el,{subtree:true,childList:true});
});
await pullToEnd(scroll);
await waitRows(20);await page.waitForTimeout(80);
assert.equal(await rows.count(),20,'user scroll arrival loads exactly one page');
console.log(JSON.stringify({touch,theme,locale,appendMs:await page.evaluate(()=>(window as any).appendMs)}));
assert.equal(await firstRow!.evaluate(el=>el===document.querySelector('.sidebar-activity-group[aria-label="Recent"] .sidebar-activity-item, .sidebar-activity-group[aria-label="最近"] .sidebar-activity-item')),true,'existing row identity preserved');
const topAfter=await scroll.evaluate(el=>el.scrollTop);assert.ok(Math.abs(topAfter-topBefore)<2,`page reveal keeps scroll position ${touch}: ${topBefore} -> ${topAfter}`);
await scroll.evaluate(el=>{el.scrollTop=0;});await page.waitForTimeout(30);assert.equal(await rows.count(),20,'upward scrolling does not load');
// Repeat with a real keyboard end scroll or native touch swipe.
if(touch){
 const box=await scroll.boundingBox();const x=box!.x+box!.width/2,y=box!.y+box!.height-80;
 // Start close enough that a single physical swipe reaches the existing end.
 await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight-el.clientHeight-30;});await page.waitForTimeout(30);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
 await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-100}]});
 await waitRows(30);
 await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-150}]});
 assert.equal(await rows.count(),30,'one page per held touch');
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
}else{
 await scroll.evaluate(el=>{el.tabIndex=0;el.focus();});await page.keyboard.press('End');await waitRows(30);
}
await page.waitForTimeout(100);assert.equal(await rows.count(),30);
await pullToEnd(scroll);await waitRows(31);
await checkMenu(false,true);
assert.equal(await recent.locator('.sidebar-activity-pagination').count(),0);
await page.screenshot({path:join(output,locale+'-'+theme+'-'+(touch?'touch':'desktop')+'-auto.png')});
await useMenu(lessLabel);
// Move the same panel into another Shell host without remounting it.
await page.evaluate(()=>{
 const panel=document.querySelector('.sidebar-panel')!;const old=panel.closest('.shell-sidebar__column')!;
 const column=old.cloneNode(false) as HTMLElement;column.classList.add('owner-probe');column.style.position='fixed';column.style.inset='0';
 const scroll=document.createElement('div');scroll.className='shell-sidebar__scroll';column.append(scroll);old.parentElement!.append(column);scroll.append(panel);
});
const movedScroll=page.locator(touch?'.owner-probe .shell-sidebar__scroll':'.owner-probe .sidebar-activity-list');
await movedScroll.evaluate(el=>{el.scrollTop=0});await page.waitForTimeout(30);
await pullToEnd(movedScroll);await waitRows(20);
assert.equal(await rows.count(),20,'scroll arrival follows retained panel into new Shell owner');
await useMenu(lessLabel);
for(const count of [10,11,0]){await page.evaluate(n=>(window as any).setCount(n),count);await page.waitForTimeout(30);assert.equal(await rows.count(),Math.min(count,10));await checkMenu(count>10,false);
assert.equal(await recent.locator('.sidebar-activity-pagination').count(),0);}
// Mount Recent again after the empty catalog removed its scroll listeners.
await page.evaluate(()=>(window as any).setCount(31));
await rows.first().waitFor();
await waitRows(10);
await movedScroll.evaluate(el=>{el.scrollTop=0;});
await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
await pullToEnd(movedScroll);
await waitRows(20);
await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
assert.equal(await rows.count(),20,'automatic continuation rebinds once after the list remounts');
assert.deepEqual(errors,[]);await page.close();}
console.log(JSON.stringify({passed:true,output}));}finally{await browser?.close();await vite.close();}
