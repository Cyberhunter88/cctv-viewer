import {answerConfirm,expect,preferenceControl,test,savePreferences as save} from './fixtures';
import {login,open,useDistinctClients} from './preference-helpers';
useDistinctClients();
test('account preferences cross devices, merge edits and keep server values above stale caches',async({page,browser})=>{
 await login(page);
 const secondContext=await browser.newContext({
  storageState:{cookies:await page.context().cookies(),origins:[]},extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.144'}
 });
 const second=await secondContext.newPage();
 try{
  await second.goto('/');await expect(second.locator('#app')).toBeVisible();
  await page.locator('#layout').selectOption('3x2');await page.locator('#camera-filters').getByRole('button',{name:'Testkamera-A',exact:true}).click();
  await open(page);
  await (await preferenceControl(page,'pref-tileLabels')).selectOption('top-right');
  await (await preferenceControl(page,'theme')).selectOption('dark');
  await (await preferenceControl(page,'pref-seekStep')).selectOption('30');
  await save(page);
  await expect(page.locator('#preferences-dialog')).toBeHidden();
  await expect(second.locator('body')).toHaveAttribute('data-tile-labels','top-left');
  // The second device edits a different field from its older snapshot.
  await open(second);
  await (await preferenceControl(second,'pref-showTimestamps')).uncheck();
  await save(second);
  await expect(second.locator('#preferences-dialog')).toBeHidden();
  await second.reload();await expect(second.locator('#app')).toBeVisible();
  await expect(second.locator('body')).toHaveAttribute('data-tile-labels','top-right');
  await expect(second.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(second.locator('body')).toHaveClass(/hide-showTimestamps/);
  await expect(second.locator('#layout')).toHaveValue('3x2');await expect(second.locator('#camera-filters .selected')).toHaveText('Testkamera-B');
  const session=await(await page.request.get('/api/session')).json();
  await page.evaluate(key=>localStorage.setItem('cctv-view:'+key,JSON.stringify({tileLabels:'top-left',theme:'light'})),session.preferenceKey);
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-tile-labels','top-right');
  await expect(page.locator('body')).toHaveClass(/hide-showTimestamps/);
  await open(page);
  await expect(page.locator('#pref-seekStep')).toHaveValue('30');
  await page.locator('#preferences-reset').click();
  await answerConfirm(page,true);
  await save(page);
  await expect(page.locator('#preferences-dialog')).toBeHidden();
  await second.reload();
  await expect(second.locator('#app')).toBeVisible();
  await expect(second.locator('body')).toHaveAttribute('data-tile-labels','top-left');
  await expect(second.locator('body')).not.toHaveClass(/hide-showTimestamps/);
 }finally{await secondContext.close()}
});

test('save failures remain visible and retry persists the same changes',async({page})=>{
 await login(page);
 await page.route('**/api/preferences',async route=>{
  if(route.request().method()==='PATCH')await route.fulfill({status:503,json:{error:'synthetic preference storage failure'}});
  else await route.continue()
 });
 await open(page);await (await preferenceControl(page,'pref-tileLabels')).selectOption('top-right');
 await expect(page.locator('#preference-status')).toContainText('nicht gespeichert');
 await expect(page.locator('#preferences-dialog')).toBeVisible();
 await expect(page.locator('#preferences-retry')).toBeVisible();
 await page.unroute('**/api/preferences');await page.locator('#preferences-retry').click();await expect(page.locator('#preferences-retry')).toBeHidden();
 await page.locator('#preferences-close').click();
 await page.reload();
 await expect(page.locator('#app')).toBeVisible();
 await expect(page.locator('body')).toHaveAttribute('data-tile-labels','top-right');
});

test('a failed load never imports a stale browser cache over server preferences',async({page})=>{
 await login(page);
 await open(page);
 await (await preferenceControl(page,'pref-tileLabels')).selectOption('top-right');
 await save(page);
 await expect(page.locator('#preferences-dialog')).toBeHidden();
 let writes=0;
 await page.route('**/api/preferences',async route=>{
  if(route.request().method()==='GET')await route.fulfill({status:503,json:{error:'synthetic unavailable'}});
  else{writes++;await route.continue()}
 });
 await page.reload();await expect(page.locator('#boot-error')).toBeVisible();expect(writes).toBe(0);
 await page.unroute('**/api/preferences');
 await page.locator('#boot-retry').click();
 await expect(page.locator('#app')).toBeVisible();
 await expect(page.locator('body')).toHaveAttribute('data-tile-labels','top-right');
});

test('a competing first import reloads the existing account values',async({page})=>{
 await login(page);
 await open(page);
 await (await preferenceControl(page,'pref-tileLabels')).selectOption('top-right');
 await save(page);
 await expect(page.locator('#preferences-dialog')).toBeHidden();
 const session=await(await page.request.get('/api/session')).json();
 await page.evaluate(key=>localStorage.setItem('cctv-view:'+key,JSON.stringify({tileLabels:'top-left',theme:'light'})),session.preferenceKey);
 let first=true,conflicts=0;
 page.on('response',r=>{if(r.url().endsWith('/api/preferences')&&r.status()===412)conflicts++});
 await page.route('**/api/preferences',async route=>{
  if(first&&route.request().method()==='GET'){first=false;await route.fulfill({json:null})}
  else await route.continue()
 });
 await page.reload();
 await expect(page.locator('#app')).toBeVisible();
 await expect(page.locator('body')).toHaveAttribute('data-tile-labels','top-right');
 expect(conflicts).toBe(1);
 await expect(page.locator('#boot-error')).toBeHidden();
});

test('new cameras stay deselected after saving and reloading',async({page})=>{
 await login(page);const session=await(await page.request.get('/api/session')).json(),headers={'X-CSRF-Token':session.csrf,Origin:new URL(page.url()).origin};
 await expect.poll(async()=>(await(await page.request.get('/api/scan')).json()).running).toBe(false);
 const response=await page.request.post('/api/cameras',{headers,data:{
  name:'Synthetic preference camera',folder:'SixSingle1',format:'automatic',
  indexingMode:'full',timezone:'Europe/Berlin',offset:0,viewMode:'single'
 }});
 expect(response.ok(),await response.text()).toBe(true);
 const camera=await response.json();
 try{
  await page.reload();await expect(page.locator('#app')).toBeVisible();
  const filter=page.locator('#camera-filters').getByRole('button',{name:'Synthetic preference camera',exact:true});
  await expect(filter).toHaveAttribute('aria-pressed','true');
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/preferences')&&r.request().method()==='PATCH'&&r.ok());
  await filter.click();
  await saved;
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();
  await expect(filter).toHaveAttribute('aria-pressed','false');
 }finally{await expect.poll(async()=>(await(await page.request.get('/api/scan')).json()).running).toBe(false);
 const removed=await page.request.delete('/api/cameras/'+camera.id,{headers});
 expect(removed.ok(),await removed.text()).toBe(true)}
});

test('a scan completing during the day response refreshes the recording snapshot',async({page})=>{
 await login(page);let requests=0,finished=false;
 await page.route('**/api/scan',route=>route.fulfill({json:{running:false,completion:finished?1000000:0,warnings:[],cameras:[]}}));
 await page.route('**/api/day?*',async route=>{
  const response=await route.fetch(),day=await response.json();requests++;
  // Match an index commit between the database reads and status serialization.
  if(requests===1)day.recordings=day.recordings.slice(0,1);
  day.scan={...day.scan,running:false,completion:1000000};finished=true;await route.fulfill({json:day});
 });
 await page.locator('#date').dispatchEvent('change');await expect(page.locator('#recording-count')).toContainText('1 Aufnahmen');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:12000});expect(requests).toBeGreaterThanOrEqual(2);
 await page.unrouteAll({behavior:'wait'});
});
