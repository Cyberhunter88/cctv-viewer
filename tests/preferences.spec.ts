import {answerConfirm,expect,openPage,preferenceControl,test,savePreferences as save,type Page} from './fixtures';
import {login,open,useDistinctClients} from './preference-helpers';
useDistinctClients();
let legacyUsername:string|undefined;
test.afterEach(async({page})=>{
 if(!legacyUsername)return;const username=legacyUsername;legacyUsername=undefined;
 await page.request.post('/auth/local',{
  headers:{'X-Forwarded-For':'192.0.2.145',Origin:new URL(page.url()).origin},
  data:{username:'browser',password:'synthetic browser test password'}
 });
 const session=await(await page.request.get('/api/session')).json();
 const removed=await page.request.delete('/api/admin/users/'+username,{headers:{'X-CSRF-Token':session.csrf,Origin:new URL(page.url()).origin}});
 expect(removed.ok(),await removed.text()).toBe(true);
});
async function legacyAccount(page:Page){
 const session=await(await page.request.get('/api/session')).json(),headers={'X-CSRF-Token':session.csrf,Origin:new URL(page.url()).origin};
 const username='synthetic-prefs-'+Date.now();legacyUsername=username;
 const created=await page.request.post('/api/admin/users',{headers,data:{username,password:'synthetic preference test password',role:'admin',create:true}});
 expect(created.ok(),await created.text()).toBe(true);
 const signedIn=await page.request.post('/auth/local',{
  headers:{Origin:new URL(page.url()).origin},data:{username,password:'synthetic preference test password'}
 });
 expect(signedIn.ok()).toBe(true);
 return (await page.request.get('/api/session')).json();
}
test('legacy settings migrate, personal preferences persist and reset',async({page})=>{
 await login(page);const session=await legacyAccount(page);
 await page.evaluate(key=>localStorage.setItem('cctv-view:'+key,JSON.stringify({
  layout:'4',quality:'compatible',cameras:['Testkamera-B'],order:['Testkamera-B','Testkamera-A'],timelineHeight:300
 })),session.preferenceKey);
 await page.reload();
 await expect(page.locator('#layout')).toHaveValue('2x2');
 await expect(page.locator('#quality')).toHaveValue('adaptive');
 await expect(page.locator('#camera-filters .filter').first()).toHaveText('Testkamera-B');
 await open(page);
 await (await preferenceControl(page,'pref-tileLabels')).selectOption('top-right');
 await (await preferenceControl(page,'pref-showTimestamps')).uncheck();
 await (await preferenceControl(page,'pref-showOverview')).uncheck();
 await (await preferenceControl(page,'pref-showThumbnails')).uncheck();
 await (await preferenceControl(page,'pref-shortcuts')).uncheck();
 await (await preferenceControl(page,'pref-seekStep')).selectOption('30');
 await (await preferenceControl(page,'theme')).selectOption('dark');
 await save(page);
 // The timeline height is set at its separator only (300 px from the legacy value, 20 px per step).
 await page.locator('#timeline-resize').focus();
 for(let step=0;step<5;step++)await page.keyboard.press('ArrowDown');
 await expect(page.locator('#timeline-resize')).toHaveAttribute('aria-valuenow','400');
 const thumbs:string[]=[];
 page.on('request',r=>{if(r.url().includes('/thumbnail'))thumbs.push(r.url())});
 await page.reload();
 await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen');
 await expect(page.locator('body')).toHaveAttribute('data-tile-labels','top-right');
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await expect(page.locator('#overview')).toBeHidden();
 await expect(page.locator('#timeline-viewport')).toHaveCSS('height','400px');
 expect(thumbs).toEqual([]);
 await expect(page.locator('.camera-tile').first()).toHaveAccessibleName('Testkamera-B');
 await open(page);
 await expect(page.locator('#pref-seekStep')).toHaveValue('30');
 await expect(page.locator('#pref-shortcuts')).not.toBeChecked();
 await page.locator('#preferences-reset').click();await answerConfirm(page,false);await expect(page.locator('#pref-tileLabels')).toHaveValue('top-right');
 await page.locator('#preferences-reset').click();
 await answerConfirm(page,true);
 await expect(page.locator('#pref-tileLabels')).toHaveValue('top-left');
 await expect(page.locator('#pref-showTimestamps')).toBeChecked();
 await expect(page.locator('#pref-shortcuts')).toBeChecked();
 await expect(page.locator('#theme')).toHaveValue('system');
 await expect(page.locator('#pref-seekStep')).toHaveValue('5');
 await save(page);
 await expect(page.locator('#timeline-resize')).toHaveAttribute('aria-valuenow','240');
 await expect(page.locator('#layout')).toHaveValue('auto');
 await expect(page.locator('#quality')).toHaveValue('adaptive');
 await expect(page.locator('#camera-filters .filter.selected')).toHaveCount(2);
});
test('shortcuts share the configured step and never interfere with forms',async({page})=>{
 await login(page);
 // Exercise the asynchronous save/close boundary even on fast local servers.
 await page.route('**/api/preferences',async route=>{
  if(route.request().method()!=='PATCH')return route.continue();
  const response=await route.fetch(),body=await response.body(),status=response.status(),headers=response.headers();
  await new Promise(resolve=>setTimeout(resolve,250));
  await route.fulfill({status,headers,body});
 });
 await open(page);
 await (await preferenceControl(page,'pref-seekStep')).selectOption('30');
 await save(page);
 await page.locator('#timeline').focus();
 await expect(page.locator('#clock')).toHaveText('08:30:00');
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('#clock')).toHaveText('08:30:30');
 await page.keyboard.press('Shift+ArrowLeft');
 await expect(page.locator('#clock')).toHaveText('08:29:30');
 await page.keyboard.press('Shift+ArrowRight');
 await expect(page.locator('#clock')).toHaveText('08:30:30');
 const after=await page.locator('#clock').textContent();
 await open(page);await (await preferenceControl(page,'pref-shortcuts')).uncheck();await save(page);
 // The focused timeline sliders stay keyboard operable (WCAG 2.1.1); only global single-key shortcuts are disabled.
 await page.locator('#timeline').focus();
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('#clock')).toHaveText('08:31:00');
 await page.locator('#overview').focus();
 await page.keyboard.press('ArrowLeft');
 await expect(page.locator('#clock')).toHaveText(after!);
 await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('#clock')).toHaveText(after!);
 await open(page);
 await (await preferenceControl(page,'pref-shortcuts')).check();
 await (await preferenceControl(page,'pref-seekStep')).focus();
 await page.keyboard.press('ArrowDown');
 await expect(page.locator('#clock')).toHaveText(after!);
 page.once('dialog',d=>d.accept());
 await page.keyboard.press('Escape');
 await expect(page.locator('#preferences-dialog')).toBeHidden();
 await expect(page).toHaveURL(/#recordings$/);
 await page.locator('#selection-menu summary').click();
 await page.locator('#select-none').click();
 await expect(page.locator('#selection-menu')).not.toHaveAttribute('open','');
 await expect(page.locator('#video-grid')).toContainText('Keine Kameras ausgewählt');
 await expect(page.locator('#camera-range')).toHaveText('Keine Kamera ausgewählt');
 await page.locator('#selection-menu summary').click();
 await page.locator('#select-all').click();
 await expect(page.locator('.camera-tile')).toHaveCount(2);
 await page.unrouteAll({behavior:'wait'});
});
for(const role of ['admin','viewer'])test(`${role} responsive shell and settings in both themes`,async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 if(role==='viewer')await page.route('**/api/session',async route=>{
  const response=await route.fetch();if(response.status()!==200)return route.fulfill({response});
  const session=await response.json();
  await route.fulfill({response,json:{...session,role:'viewer',kind:'oidc',preferenceKey:'viewer-redesign'}})
 });
 await login(page);
 if(role==='viewer')await expect(page.locator('[data-admin]')).toBeHidden();
 for(const theme of ['light','dark'])for(const width of [390,768,1440,1920]){
  await page.setViewportSize({width,height:1000});
  await open(page);
  await (await preferenceControl(page,'theme')).selectOption(theme);
  await save(page);
  await open(page);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const box=await page.locator('#preferences-dialog').boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x+box!.width).toBeLessThanOrEqual(width);
  await page.screenshot({path:info.outputPath(`${theme}-${width}-settings.png`)});await openPage(page,'recordings');
  await page.locator('#account-menu summary').click();
  await expect(page.locator('#password-button')).toBeVisible();
  await page.locator('#password-button').click();
  await expect(page.locator('#account-info')).toContainText(role==='viewer'?'Identity Provider':'Lokales Konto');
  if(role==='viewer')await expect(page.locator('#password-form')).toBeHidden();
  await page.locator('#password-close').click();
 }
 expect(errors).toEqual([]);
});

test('original migration, account placement and laptop controls',async({page},info)=>{
 await login(page);const session=await legacyAccount(page);
 await page.evaluate(key=>localStorage.setItem('cctv-view:'+key,JSON.stringify({quality:'fast',tileLabels:'top-left'})),session.preferenceKey);
 await page.reload();await expect(page.locator('#quality')).toHaveValue('adaptive');
 await page.locator('#quality').selectOption('balanced');await page.reload();await expect(page.locator('#quality')).toHaveValue('balanced');
 await page.locator('#quality').selectOption('native');await page.reload();await expect(page.locator('#quality')).toHaveValue('native');
 await page.setViewportSize({width:1366,height:768});
 await expect(page.locator('.page-heading #account-menu')).toHaveCount(0);
 const account=page.locator('#account-menu');await expect(page.locator('.rail-bottom #account-menu')).toHaveCount(1);
 await account.locator('summary').click();await expect(page.locator('#logout')).toBeVisible();
 await page.keyboard.press('Escape');await expect(account).not.toHaveAttribute('open','');await expect(account.locator('summary')).toBeFocused();
 for(const theme of ['light','dark'])for(const width of [1366,1440,768,390]){
  await page.setViewportSize({width,height:width===1366?768:900});
  await open(page);await (await preferenceControl(page,'theme')).selectOption(theme);await save(page);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const {gridBottom,transportTop}=await page.evaluate(()=>({
   gridBottom:document.querySelector('#video-grid')!.getBoundingClientRect().bottom,
   transportTop:document.querySelector('#playback-controls')!.getBoundingClientRect().top
  }));
  expect(transportTop).toBeGreaterThanOrEqual(gridBottom);
  await expect(page.locator('#timeline-section > #playback-controls')).toHaveCount(1);
  await account.locator('summary').click();await expect(page.locator('#logout')).toBeVisible();
  const menu=await account.locator('.account-actions').boundingBox();
  expect(menu!.x).toBeGreaterThanOrEqual(0);
  expect(menu!.y).toBeGreaterThanOrEqual(0);
  expect(menu!.x+menu!.width).toBeLessThanOrEqual(width);
  expect(menu!.y+menu!.height).toBeLessThanOrEqual(width===1366?768:900);
  await page.screenshot({path:info.outputPath(`account-${theme}-${width}.png`)});await page.keyboard.press('Escape');
 }
});

test('settings pages scroll in short windows without horizontal overflow',async({page},info)=>{
 await login(page);
 for(const width of [1366,390])for(const path of ['settings/playback','admin/cameras','search']){
  await page.setViewportSize({width,height:500});await openPage(page,path);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
  await page.screenshot({path:info.outputPath(`page-${path.replace('/','-')}-${width}.png`),fullPage:true});
  await openPage(page,'recordings');
 }
});

test('settings page actions remain reachable in short windows',async({page},info)=>{
 await login(page);
 for(const theme of ['light','dark'])for(const width of [390,1366]){
  await page.setViewportSize({width,height:500});
  await open(page);
  await (await preferenceControl(page,'theme')).selectOption(theme);
  await save(page);
  await openPage(page,'settings/playback');
  await page.locator('#preferences-reset').scrollIntoViewIfNeeded();await expect(page.locator('#preferences-reset')).toBeInViewport();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.locator('#diagnostics-open')).toHaveCount(0);
  await page.screenshot({path:info.outputPath(`settings-${theme}-${width}.png`)});await openPage(page,'recordings');
 }
});
