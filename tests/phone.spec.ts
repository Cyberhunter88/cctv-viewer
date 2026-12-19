import {test,expect,openPage,seekToRecording,type Page} from './fixtures';
// The Android app shows this interface, so it has to work like one: picture first, controls in thumb reach.
test.use({hasTouch:true});
test.beforeEach(async({context},info)=>{const hash=[...info.testId].reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,0);await context.setExtraHTTPHeaders({'X-Forwarded-For':`2001:db8:9::${(hash>>>16).toString(16)}:${(hash&65535).toString(16)}`})});
async function login(page:Page){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
}

test('phone shows the picture in the upper third and keeps playback and navigation in reach',async({page})=>{
 await page.setViewportSize({width:412,height:860});await login(page);
 await expect(page.locator('.camera-tile')).toHaveCount(2);
 expect((await page.locator('.camera-tile').first().boundingBox())!.y).toBeLessThan(860/3);
 await expect(page.locator('#play')).toBeInViewport({ratio:1});
 await expect(page.locator('#rail-nav > a')).toHaveCount(4);
 for(const link of await page.locator('#rail-nav > a').all())await expect(link).toBeInViewport({ratio:1});
 // The last line of the page can be scrolled out from under the fixed bars.
 await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
 const last=await page.locator('.scan-details').boundingBox(),transport=await page.locator('.transport').boundingBox();
 expect(last!.y+last!.height).toBeLessThanOrEqual(transport!.y);
 await openPage(page,'live');await expect(page.locator('.transport')).toBeHidden();
});

test('quality and grid unfold behind the view button on phones only',async({page})=>{
 await page.setViewportSize({width:390,height:844});await login(page);
 const toggle=page.locator('#view-options-toggle');
 await expect(page.locator('#layout')).toBeHidden();await expect(toggle).toHaveAttribute('aria-expanded','false');
 await toggle.click();await expect(page.locator('#layout')).toBeVisible();await expect(page.locator('#quality')).toBeVisible();await expect(toggle).toHaveAttribute('aria-expanded','true');
 await toggle.click();await expect(page.locator('#layout')).toBeHidden();
 await page.setViewportSize({width:1366,height:768});await expect(toggle).toBeHidden();await expect(page.locator('#layout')).toBeVisible();
});

test('swiping over pictures and the timeline may scroll the page',async({page})=>{
 await page.setViewportSize({width:390,height:844});await login(page);
 for(const selector of ['.camera-tile video','#timeline','#overview'])await expect(page.locator(selector).first()).toHaveCSS('touch-action','pan-y');
});

test('a phone held sideways keeps the views as icons at the left edge and whole pictures',async({page})=>{
 await page.setViewportSize({width:915,height:412});await login(page);
 for(const link of await page.locator('#rail-nav > a').all())await expect(link).toBeInViewport({ratio:1});
 await expect(page.locator('#rail-nav .rail-label').first()).toBeHidden();
 for(const tile of await page.locator('.camera-tile').all())expect((await tile.boundingBox())!.height).toBeLessThanOrEqual(412-61);
 await expect(page.locator('#play')).toBeInViewport({ratio:1});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.setViewportSize({width:1366,height:800});
 await expect(page.locator('#rail-nav .rail-label').first()).toBeVisible();
});

const overlaps=(page:Page,selectors:string[])=>page.evaluate(selectors=>{
 const boxes=selectors.map(selector=>{const range=document.createRange();range.selectNodeContents(document.querySelector(selector)!);const node=document.querySelector(selector)!;return {selector,box:node.matches('button,select')?node.getBoundingClientRect():range.getBoundingClientRect()}});
 const hits:string[]=[];
 for(const [i,a] of boxes.entries()){
  if(!a.box.width||a.box.left<0||a.box.right>innerWidth)hits.push(a.selector+' outside the screen');
  for(const b of boxes.slice(i+1))if(Math.min(a.box.right,b.box.right)-Math.max(a.box.left,b.box.left)>1&&Math.min(a.box.bottom,b.box.bottom)-Math.max(a.box.top,b.box.top)>1)hits.push(a.selector+' × '+b.selector);
 }
 return hits;
},selectors);

test('a running scan, long paths and live errors never overlap the phone headings',async({page})=>{
 const busy=(scan:object)=>({...scan,running:true,state:'running',completed:13,total:28,indexed:12480,warnings:['Ordner /recordings/'+'langer_ordnername_'.repeat(5)+' ist nicht lesbar.']});
 const message='Live-Dienst nicht verfügbar. Neustart wird versucht …';
 await page.route('**/api/scan',async route=>{const response=await route.fetch();await route.fulfill({response,json:busy(await response.json())})});
 await page.route('**/api/day?*',async route=>{const response=await route.fetch(),day=await response.json();await route.fulfill({response,json:{...day,scan:busy(day.scan)}})});
 await page.route('**/api/live',async route=>{const response=await route.fetch();await route.fulfill({response,json:{...await response.json(),ready:false,message}})});
 await page.setViewportSize({width:360,height:780});await login(page);
 await expect(page.locator('#scan-status-short')).toHaveText('13/28 Kameras');await expect(page.locator('#scan-status')).toBeHidden();
 for(const width of [320,360,412,700]){
  await page.setViewportSize({width,height:780});
  expect(await overlaps(page,['#recordings h1','#scan-status-short','#rescan']),String(width)).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width)).toBe(true);
 }
 await page.locator('#scan-details summary').click();await expect(page.locator('#scan-summary')).toHaveText('Indexierung · 13/28 Kameras · 12480 neue/geänderte Videos');
 await openPage(page,'live');await expect(page.locator('#live-service-status')).toHaveText(message);
 for(const width of [320,360,412,700]){
  await page.setViewportSize({width,height:780});
  expect(await overlaps(page,['#live-page h1','#live-service-status']),String(width)).toEqual([]);
 }
});

test('the playback bar seeks ten seconds and hands the speed over to the timeline tools',async({page})=>{
 await page.setViewportSize({width:390,height:844});await login(page);
 const seconds=async()=>(await page.locator('#clock').textContent())!.split(':').reduce((sum,part)=>sum*60+Number(part),0);
 const start=await seconds();
 await page.locator('#seek-forward').tap();await expect.poll(seconds).toBe(start+10);
 await page.locator('#seek-back').tap();await expect.poll(seconds).toBe(start);
 const bar=['#skip-back','#seek-back','#play','#seek-forward','#skip-forward'],tools=['#speed','#zoom-out','#zoom-in','#reset-zoom'];
 for(const width of [320,360,412]){
  await page.setViewportSize({width,height:780});
  expect(await overlaps(page,[...bar,'#clock']),String(width)).toEqual([]);expect(await overlaps(page,tools),String(width)).toEqual([]);
  for(const selector of [...bar,...tools]){const box=(await page.locator(selector).boundingBox())!;expect(box.width,selector).toBeGreaterThanOrEqual(44);expect(box.height,selector).toBeGreaterThanOrEqual(44)}
 }
 await page.locator('#speed').selectOption('2');
 await page.setViewportSize({width:1366,height:768});
 await expect(page.locator('.transport > #overview + #speed')).toHaveValue('2');
 await expect(page.locator('#seek-back')).toBeVisible();await expect(page.locator('#seek-forward')).toBeVisible();
});

test('a 6.2 inch phone shows two whole pictures between the header and the playback bar',async({page})=>{
 // 360×712 is what the Android app has left between the system bars of a 1080×2340 screen.
 await page.setViewportSize({width:360,height:712});await login(page);
 const transport=(await page.locator('.transport').boundingBox())!;
 for(const tile of await page.locator('.camera-tile').all()){
  const box=(await tile.boundingBox())!,footer=(await tile.locator('.tile-footer').boundingBox())!;
  expect(box.width/box.height).toBeGreaterThan(1.7);expect(box.y+box.height).toBeLessThanOrEqual(transport.y+4);
  expect(footer.y+footer.height).toBeLessThanOrEqual(box.y+box.height+1);
 }
 const overview=(await page.locator('#overview').boundingBox())!;
 expect(overview.y).toBeGreaterThanOrEqual(transport.y);expect(overview.y+overview.height).toBeLessThanOrEqual((await page.locator('#play').boundingBox())!.y+1);
 expect(await overlaps(page,['#recordings h1','#scan-status-short','#rescan','#logout'])).toEqual([]);
});

test('a finger scrubs through the day on the overview',async({page,context,browserName})=>{
 test.skip(browserName!=='chromium','Touch drags need the Chromium protocol');
 await page.setViewportSize({width:360,height:712});await login(page);
 const box=(await page.locator('#overview').boundingBox())!,y=box.y+box.height/2,client=await context.newCDPSession(page);
 const touch=(type:'touchStart'|'touchMove'|'touchEnd',part?:number)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:part===undefined?[]:[{x:box.x+box.width*part,y}]});
 await touch('touchStart',.25);await touch('touchMove',.4);await touch('touchMove',.5);
 await expect(page.locator('#clock')).toHaveText(/^1[12]:/);
 await touch('touchMove',.75);await touch('touchEnd');
 await expect(page.locator('#clock')).toHaveText(/^1[78]:/);await expect(page.locator('#zoom-label')).toHaveText('24 Std.');
});

test('hiding the day overview gives its room back to the pictures',async({page})=>{
 await page.setViewportSize({width:360,height:712});await login(page);
 const before=(await page.locator('.transport').boundingBox())!.height;
 await page.locator('#overview').evaluate(node=>{(node as HTMLElement).hidden=true});
 await expect.poll(async()=>before-(await page.locator('.transport').boundingBox())!.height).toBeGreaterThan(30);
});

/** Pretends the Network Information API of Android: tests switch between WLAN and mobile data. */
async function fakeConnection(page:Page,type:string){
 await page.addInitScript(initial=>{
  const connection=Object.assign(new EventTarget(),{type:initial,effectiveType:'4g',downlink:10,saveData:false});
  Object.defineProperty(Navigator.prototype,'connection',{configurable:true,get:()=>connection});
  (window as unknown as {setConnection:(type:string)=>void}).setConnection=type=>{connection.type=type;connection.dispatchEvent(new Event('change'))};
 },type);
}
test('automatic quality loads reduced pictures on mobile data and the original on WLAN',async({page})=>{
 await page.setViewportSize({width:412,height:915});
 await fakeConnection(page,'cellular');
 const profiles:string[]=[],originals:string[]=[];
 page.on('request',r=>{const path=new URL(r.url()).pathname;if(r.method()==='POST'&&path==='/api/streams')profiles.push(r.postDataJSON().profile);if(/\/api\/recordings\/[^/]+\/file$/.test(path)&&r.method()==='GET')originals.push(path)});
 await login(page);
 await expect(page.locator('#quality')).toHaveValue('adaptive');
 await seekToRecording(page);
 await expect.poll(()=>profiles.length,{timeout:20000}).toBeGreaterThan(0);
 expect(profiles.every(p=>p==='balanced')).toBe(true);
 expect(originals).toEqual([]);
 await expect(page.locator('.tile-header small').first()).toContainText('reduziert');
 await expect(page.locator('#toast-text')).toContainText('reduziert geladen');
 // Back on WLAN the same pictures switch to the original recordings.
 await page.evaluate(()=>(window as unknown as {setConnection:(type:string)=>void}).setConnection('wifi'));
 await expect.poll(()=>originals.length,{timeout:20000}).toBeGreaterThan(0);
 await expect(page.locator('.tile-header small').first()).not.toContainText('reduziert');
 await expect(page.locator('video').first()).toHaveAttribute('src',/\/api\/recordings\/[^/]+\/file$/);
});
