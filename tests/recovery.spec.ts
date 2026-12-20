import {test,expect,seekToRecording} from './fixtures';
test('a corrupt tile fails independently while the healthy camera keeps playing',async({page})=>{
 await page.route('**/api/recordings/*/file',async route=>{if(route.request().url().includes('api/recordings/')){const url=route.request().url();const records=await(await page.request.get('/api/day?date=2026-10-14')).json();const first=records.recordings.find((r:{cameraId:string})=>r.cameraId==='Testkamera-A');if(first&&url.includes(first.id)){await route.fulfill({status:422,contentType:'application/json',body:'{"error":"synthetic failure"}'});return}}await route.continue()});
 await page.goto('/');await page.locator('#login-form input[name=username]').fill('browser');await page.locator('#login-form input[name=password]').fill('synthetic browser test password');await page.locator('#login-form button').click();await expect(page.locator('#app')).toBeVisible();await page.locator('#date').fill('2026-10-14');await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});await page.locator('#layout').selectOption('2x2');await page.locator('#quality').selectOption('native');await page.locator('#play').click();await expect(page.locator('.tile-message.error')).toHaveCount(1,{timeout:25000});await expect.poll(()=>page.locator('.camera-tile').filter({has:page.locator('.tile-title').filter({hasText:'Testkamera-B'})}).locator('video').evaluate(v=>v.currentTime),{timeout:20000}).toBeGreaterThan(.5);await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause');
 await page.unroute('**/api/recordings/*/file');await page.locator('.tile-retry').click();await expect(page.locator('.tile-message.error')).toHaveCount(0);await expect.poll(()=>page.locator('.camera-tile').filter({has:page.locator('.tile-title').filter({hasText:'Testkamera-A'})}).locator('video').evaluate(v=>v.currentTime),{timeout:20000}).toBeGreaterThan(.5);
});
test('an old hiccup does not fail a later reload of the same recording',async({page})=>{
 // Stands for the minutes between the hiccup and the reload.
 await page.addInitScript(()=>{const now=performance.now.bind(performance);let skipped=0;performance.now=()=>now()+skipped;(window as unknown as {skipTime:(ms:number)=>void}).skipTime=ms=>{skipped+=ms}});
 await page.goto('/');await page.locator('#login-form input[name=username]').fill('browser');await page.locator('#login-form input[name=password]').fill('synthetic browser test password');await page.locator('#login-form button').click();await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
 await page.locator('#quality').selectOption('balanced');
 let failures=0;
 await page.route('**/api/streams',async route=>{if(route.request().method()==='POST'&&failures++===0)await route.fulfill({status:503,contentType:'application/json',body:'{"error":"synthetic"}'});else await route.continue()});
 await seekToRecording(page);
 const ready=()=>page.locator('video').evaluateAll(v=>v.filter(x=>(x as HTMLVideoElement).readyState>=2).length);
 await expect.poll(ready,{timeout:20000}).toBe(1);expect(failures).toBeGreaterThanOrEqual(2);
 await page.evaluate(()=>(window as unknown as {skipTime:(ms:number)=>void}).skipTime(60000));
 const before=failures;
 await page.locator('#speed').selectOption('2');
 await expect.poll(()=>failures,{timeout:10000}).toBeGreaterThan(before);
 await expect.poll(ready,{timeout:20000}).toBe(1);
 await expect(page.locator('.tile-message.error')).toHaveCount(0);
 // Release the conversion: the shared test server counts streams across tests.
 const released=page.waitForResponse(r=>r.request().method()==='DELETE'&&r.url().includes('/api/streams/'));
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));await released;
});
