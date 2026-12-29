import AxeBuilder from '@axe-core/playwright';
import {test,expect,openPage,type Page} from './fixtures';
const shots=process.env.CTV_TEST_SHOTS;
const shot=async(page:Page,name:string)=>{if(shots)await page.screenshot({path:`${shots}/${name}.png`,fullPage:true})};
const rows=(page:Page)=>page.locator('#day-events-list button');
async function login(page:Page){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');
}
/** Replaces the recordings of the day: 120 events of one camera, two minutes apart, three clips each. */
async function longDay(page:Page){
 await page.route('**/api/day?*',async route=>{
  const response=await route.fetch(),day=await response.json(),sample=day.recordings.find((r:{kind?:string})=>r.kind!=='image');
  if(!sample)return route.fulfill({response});
  day.recordings=Array.from({length:360},(_,i)=>({...sample,id:`${sample.id.slice(0,-4)}${String(i).padStart(4,'0')}`,start:day.from+Math.floor(i/3)*600+i%3*60,duration:60}));
  await route.fulfill({response,json:day})
 });
}

test('the events of the day jump to their recording and follow position, order and cameras',async({page})=>{
 await login(page);
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
 const box=page.locator('#day-events');
 await expect(box).not.toHaveAttribute('open');await expect(rows(page)).toHaveCount(0);
 await box.locator('summary').click();
 const count=2;await expect(rows(page)).toHaveCount(count);
 await expect(page.locator('#day-events-count')).toHaveText(` · ${count}`);
 const times=async()=>rows(page).locator('.search-text > span').allTextContents();
 const newest=await times();expect(newest).toEqual([...newest].sort().reverse());
 await page.locator('#day-events-order').selectOption('asc');
 expect((await times()).map(t=>t.slice(0,8))).toEqual([...newest].reverse().map(t=>t.slice(0,8)));
 await shot(page,'events-desktop');
 const last=rows(page).last(),start=(await last.locator('.search-text > span').textContent())!.slice(0,8);
 await last.click();
 await expect(page.locator('#clock')).toHaveText(start);await expect(last).toHaveAttribute('aria-current','true');
 await expect(page.locator('#play')).toBeFocused();await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(0);
 await page.locator('#timeline').focus();await page.keyboard.press('Home');
 await expect(page.locator('#day-events-list [aria-current]')).toHaveCount(await page.locator('#clock').textContent()===start?1:0);
 // Opening state and order stay in this browser.
 await page.reload();await page.locator('#date').fill('2026-10-14');
 await expect(box).toHaveAttribute('open','');await expect(page.locator('#day-events-order')).toHaveValue('asc');await expect(rows(page)).toHaveCount(count);
 await page.locator('#selection-menu summary').click();await page.locator('#select-none').click();
 await expect(rows(page)).toHaveCount(0);await expect(page.locator('#day-events-empty')).toHaveText('Keine Kameras ausgewählt.');
});

test('a long day is shown in steps, stays within narrow screens and is accessible',async({page})=>{
 await page.route('**/api/cameras',async route=>{
  if(route.request().method()!=='GET')return route.continue();
  const response=await route.fetch(),cameras=await response.json();
  for(const camera of cameras)camera.name+=' Hofeinfahrt-Nordseite_mit_sehr_langem_Kameranamen';
  await route.fulfill({response,json:cameras})
 });
 // Previews take part of the narrow rows.
 let open=0,most=0,previews=0;
 await page.route('**/api/recordings/*/thumbnail*',async route=>{
  previews++;most=Math.max(most,++open);await new Promise(done=>setTimeout(done,40));open--;
  await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#468"/></svg>'})
 });
 await longDay(page);await login(page);
 await page.locator('#day-events summary').click();
 await expect(page.locator('#day-events-count')).toHaveText(' · 120',{timeout:20000});await expect(rows(page)).toHaveCount(50);
 await expect(rows(page).first().locator('img')).toHaveJSProperty('naturalWidth',320);
 // Only previews near the visible part are requested, and never more than the server renders at once.
 await page.waitForTimeout(500);expect(previews).toBeLessThan(50);expect(most).toBeLessThanOrEqual(2);
 await rows(page).nth(49).scrollIntoViewIfNeeded();await expect(rows(page).nth(49).locator('img')).toHaveJSProperty('naturalWidth',320);
 await expect(rows(page).first()).toContainText('19:50:00–19:53:00 Uhr · 3 Min. · 3 Aufnahmen');
 await page.locator('#day-events-more').click();await expect(rows(page)).toHaveCount(100);await expect(rows(page).nth(50)).toBeFocused();
 await expect(page.locator('#day-events-more')).toHaveText('Weitere 20 anzeigen');await page.locator('#day-events-more').click();
 await expect(rows(page)).toHaveCount(120);await expect(page.locator('#day-events-more')).toBeHidden();
 for(const [width,height,scale] of [[1440,900,1],[768,1024,1],[700,900,1],[412,900,1],[360,800,1.3],[320,700,1.3]] as const){
  await page.setViewportSize({width,height});await page.evaluate(scale=>{document.documentElement.style.fontSize=scale===1?'':`${scale*100}%`},scale);
  const outside=await page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('#day-events,#day-events *')].filter(e=>{const b=e.getBoundingClientRect();return b.width&&(b.left<-1||b.right>innerWidth+1||e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).display!=='inline')}).map(e=>e.id||e.className||e.tagName).concat(document.documentElement.scrollWidth>innerWidth?['page']:[]));
  expect(outside,String(width)).toEqual([]);
  await shot(page,`events-${width}`);
  for(const selector of ['#day-events summary','#day-events-list button','#day-events-order'])expect((await page.locator(selector).first().boundingBox())!.height,`${width}: ${selector}`).toBeGreaterThanOrEqual(44);
 }
 for(const colorScheme of ['light','dark'] as const){
  await page.emulateMedia({colorScheme});
  const result=await new AxeBuilder({page}).include('#day-events').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(result.violations.map(v=>v.id),colorScheme).toEqual([]);
 }
 // Another page and back keeps the list.
 await openPage(page,'live');await openPage(page,'recordings');await expect(rows(page)).toHaveCount(120);
});
