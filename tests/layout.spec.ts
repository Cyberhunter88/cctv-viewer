import {test,expect,openPage,openViewOptions,type Page} from './fixtures';
// One layout for every screen: the same bars at the bottom edge, only wider.
async function login(page:Page){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
}
const box=async(page:Page,selector:string)=>(await page.locator(selector).first().boundingBox())!;

test('tablet and desktop keep playback and navigation in reach without covering the page',async({page})=>{
 await login(page);
 for(const [width,height] of [[768,1024],[1024,768],[1366,768],[1920,1080]]){
  await page.setViewportSize({width,height});
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  const nav=await box(page,'#rail-nav'),transport=await box(page,'.transport');
  expect(Math.abs(transport.y+transport.height-nav.y),String(width)).toBeLessThan(2);
  // Buttons, time, day overview and speed stand side by side and stay inside the bar.
  const parts=await page.evaluate(()=>['#skip-back','#seek-back','#play','#seek-forward','#skip-forward','#clock','#overview','#speed'].map(selector=>{const r=document.querySelector(selector)!.getBoundingClientRect();return {selector,left:r.left,right:r.right,top:r.top,bottom:r.bottom}}));
  for(const [i,a] of parts.entries()){
   expect(a.left,a.selector).toBeGreaterThanOrEqual(0);expect(a.right,a.selector).toBeLessThanOrEqual(width);
   expect(a.top,a.selector).toBeGreaterThanOrEqual(transport.y);expect(a.bottom,a.selector).toBeLessThanOrEqual(nav.y+1);
   for(const b of parts.slice(i+1))expect(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1,`${width}: ${a.selector} × ${b.selector}`).toBe(false);
  }
  const account=await box(page,'#account-menu'),rescan=await box(page,'#rescan');
  expect(rescan.x+rescan.width).toBeLessThanOrEqual(account.x);
  for(const tile of await page.locator('.camera-tile').all())expect((await tile.boundingBox())!.height).toBeLessThanOrEqual(height-transport.height-nav.height);
  await page.evaluate(()=>scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
  const last=await box(page,'.scan-details');expect(last.y+last.height).toBeLessThanOrEqual(transport.y);
 }
 await openPage(page,'live');await expect(page.locator('.transport')).toBeHidden();await expect(page.locator('#rail-nav')).toBeInViewport();
});

test('the day overview seeks to the clicked time in one line and in two',async({page})=>{
 await login(page);
 for(const width of [1920,1366,768]){
  await page.setViewportSize({width,height:900});
  for(const [part,hour] of [[.25,'06'],[.75,'18']] as const){
   const overview=await box(page,'#overview');
   await page.mouse.click(overview.x+overview.width*part,overview.y+overview.height/2);
   const seconds=(await page.locator('#clock').textContent())!.split(':').reduce((sum,value)=>sum*60+Number(value),0);
   expect(Math.abs(seconds-Number(hour)*3600),`${width}: ${hour}`).toBeLessThan(300);
  }
  // The canvas is drawn at its real size, so the marks are not stretched.
  expect(await page.locator('#overview').evaluate((canvas:HTMLCanvasElement)=>Math.abs(canvas.width-canvas.clientWidth*devicePixelRatio))).toBeLessThanOrEqual(1);
 }
});

test('the automatic grid keeps the timeline in sight and fixed grids offer the jump to it',async({page})=>{
 await login(page);
 const visibleTracks=()=>page.evaluate(()=>{
  const tracks=document.querySelector('#timeline-viewport')!.getBoundingClientRect(),bar=document.querySelector('.transport')!.getBoundingClientRect();
  return Math.min(tracks.bottom,bar.top)-tracks.top
 });
 for(const [width,height] of [[1280,720],[1366,768],[1180,820],[1920,1080]]){
  await page.setViewportSize({width,height});await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  await expect.poll(visibleTracks,`${width}×${height}`).toBeGreaterThanOrEqual(100);
  await expect(page.locator('#timeline-jump')).toBeHidden();
  for(const tile of await page.locator('.camera-tile').all()){const box=(await tile.boundingBox())!;expect(box.width).toBeGreaterThanOrEqual(260);expect(Math.abs(box.width/box.height-16/9)).toBeLessThan(.05)}
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 // A chosen grid keeps its large pictures; the button in the bar leads down and back.
 await page.setViewportSize({width:1366,height:768});await page.locator('#layout').selectOption('1x1');
 const jump=page.locator('#timeline-jump');
 await expect(jump).toHaveAccessibleName('Zur Zeitleiste');expect(await visibleTracks()).toBeLessThan(60);
 await jump.click();await expect.poll(visibleTracks).toBeGreaterThanOrEqual(100);
 await expect(jump).toHaveAccessibleName('Zu den Kamerabildern');await jump.click();
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(0);await expect(jump).toHaveAccessibleName('Zur Zeitleiste');
 await page.locator('#layout').selectOption('auto');await expect(jump).toBeHidden();
});

test('a resized window does not flash the jump to the timeline while its pictures are fitted',async({page})=>{
 await login(page);await expect(page.locator('#timeline-jump')).toBeHidden();
 // Even one frame with the button moves the day overview under the pointer.
 await page.evaluate(()=>{
  const button=document.querySelector('#timeline-jump')!,seen:string[]=[];
  (window as unknown as {jumpSeen:string[]}).jumpSeen=seen;
  new MutationObserver(()=>{if(button.classList.contains('needed'))seen.push(`${innerWidth}×${innerHeight}`)}).observe(button,{attributes:true,attributeFilter:['class']})
 });
 for(const [width,height] of [[1920,900],[1366,768],[1920,1080],[1280,720],[1440,1000],[1920,900]]){
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise<void>(done=>{let frames=0;const next=()=>{if(++frames>5)done();else requestAnimationFrame(next)};next()}));
 }
 expect(await page.evaluate(()=>(window as unknown as {jumpSeen:string[]}).jumpSeen)).toEqual([]);
});

test('fitting the pictures settles without a resize loop',async({page})=>{
 // WebKit reports the loop as a page error, Chromium only as an error event of the window.
 await page.addInitScript(()=>{(window as any).loops=0;addEventListener('error',e=>{if(/ResizeObserver/.test(e.message))(window as any).loops++})});
 await login(page);
 for(const layout of ['auto','1x1','auto'])for(const [width,height] of [[1920,1080],[1366,768],[1024,768],[820,1180],[390,844],[1280,720]]){
  await page.setViewportSize({width,height});await openViewOptions(page);await page.locator('#layout').selectOption(layout);
  for(const hidden of [false,true]){
   await page.locator('#camera-alerts').evaluate((node,hidden)=>{node.hidden=hidden},hidden);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
 }
 expect(await page.evaluate(()=>(window as any).loops)).toBe(0);
});
