import {test,expect,seekToRecording,type Page} from './fixtures';
export async function login(page:Page){await page.goto('/');await page.locator('#login-form input[name=username]').fill('browser');await page.locator('#login-form input[name=password]').fill('synthetic browser test password');await page.locator('#login-form button').click();await expect(page.locator('#app')).toBeVisible();await page.locator('#date').fill('2026-10-14');await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});await expect(page.locator('#rescan')).toBeEnabled({timeout:20000})}

test('synchronized originals, thumbnails, camera paging and both compressed profiles including 16x',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);await seekToRecording(page);
 // Preview frames now appear in the timeline tooltip; the endpoint still serves a decodable image.
 const day=await(await page.request.get('/api/day?date='+await page.locator('#date').inputValue())).json();const preview=await page.request.get('/api/recordings/'+encodeURIComponent(day.recordings[0].id)+'/thumbnail');expect(preview.ok()).toBe(true);expect(preview.headers()['content-type']).toMatch(/^image\//);
 await page.locator('#play').click();await expect.poll(()=>page.locator('video').first().evaluate(v=>v.currentTime)).toBeGreaterThan(.5);
 await page.waitForTimeout(5500);const times=await page.locator('video').evaluateAll(v=>v.map(x=>x.currentTime));expect(times).toHaveLength(2);expect(Math.abs(times[0]-times[1]-5)).toBeLessThan(1);
 await page.locator('#play').click();await page.locator('#layout').selectOption('1x1');await expect(page.locator('.camera-tile')).toHaveCount(1);await page.locator('#page-next').click();await expect(page.locator('#page-display')).toHaveText('Seite 2 von 2');await page.locator('#page-prev').click();
 for(const profile of ['balanced','fast']){await seekToRecording(page);await page.locator('#quality').selectOption(profile);await expect.poll(()=>page.locator('video').first().evaluate(v=>v.readyState),{timeout:25000}).toBeGreaterThanOrEqual(2);await page.locator('#play').click();await expect.poll(()=>page.locator('video').first().evaluate(v=>v.currentTime)).toBeGreaterThan(.4);await expect(page.locator('.tile-message.error')).toHaveCount(0);await page.locator('#play').click()}
 await seekToRecording(page);await page.locator('#quality').selectOption('fast');await page.locator('#speed').selectOption('16');await expect.poll(()=>page.locator('video').first().evaluate(v=>v.readyState),{timeout:25000}).toBeGreaterThanOrEqual(2);await page.locator('#play').click();await expect.poll(()=>page.locator('video').first().evaluate(v=>v.currentTime),{timeout:10000}).toBeGreaterThan(.05);await expect(page.locator('.tile-message.error')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('empty tiles jump to the next or last recording of their camera',async({page})=>{
 await login(page);await expect(page.locator('#clock')).toHaveText('08:30:00');
 // Testkamera-B starts five seconds after Testkamera-A, so its tile is empty at the day's first recording.
 const tile=page.locator('.camera-tile').filter({has:page.locator('.tile-title',{hasText:'Testkamera-B'})});
 await expect(tile.locator('.tile-jump')).toHaveText('Nächste Aufnahme · 08:30:05');
 await tile.locator('.tile-jump').click();await expect(page.locator('#clock')).toHaveText('08:30:05');await expect(tile.locator('.tile-jump')).toHaveCount(0);
 await page.locator('#timeline').focus();await page.keyboard.press('End');
 await expect(tile.locator('.tile-jump')).toHaveText('Letzte Aufnahme · 08:30:05');
 await tile.locator('.tile-jump').click();await expect(page.locator('#clock')).toHaveText('08:30:05');
});
