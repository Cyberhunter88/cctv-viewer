import AxeBuilder from '@axe-core/playwright';
import {test,expect,openPage,type Page} from './fixtures';
const shots=process.env.CTV_TEST_SHOTS;
const shot=async(page:Page,name:string)=>{if(shots)await page.screenshot({path:`${shots}/${name}.png`})};
async function login(page:Page){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');
}
const at=(time:string)=>Date.parse(`2026-10-14T${time}+02:00`)/1000;
/** Camera A records in short clips with a long pause, camera B the whole time. The clips use the real test videos. */
async function serveDay(page:Page){
 await page.route('**/api/day?*',async route=>{
  const response=await route.fetch(),day=await response.json();
  const real=(camera:string)=>day.recordings.find((r:{cameraId:string})=>r.cameraId===camera),a=real('Testkamera-A'),b=real('Testkamera-B');
  if(!a||!b)return route.fulfill({response});
  day.recordings=[{...a,start:at('08:00:00'),duration:4},{...b,cameraId:a.cameraId,start:at('08:20:00'),duration:25},{...b,start:at('08:00:00'),duration:3600}];
  await route.fulfill({response,json:day})
 });
}
const clock=(page:Page)=>page.locator('#clock'),follow=(page:Page)=>page.locator('#follow-camera');
const seconds=async(page:Page)=>{const [h,m,s]=(await clock(page).textContent())!.split(':').map(Number);return h*3600+m*60+s};

test('playback skips the pauses of the followed camera while another one records',async({page})=>{
 await serveDay(page);await login(page);
 await expect(page.locator('#recording-count')).toContainText('3 Aufnahmen',{timeout:20000});await expect(clock(page)).toHaveText('08:00:00');
 // All cameras: camera B records, so the pause of camera A plays.
 await expect(follow(page)).toHaveValue('');await expect(follow(page).locator('option')).toHaveText(['allen Kameras','Testkamera-A','Testkamera-B']);
 await page.locator('#play').click();await expect.poll(()=>seconds(page),{timeout:20000}).toBeGreaterThan(8*3600+5);
 expect(await seconds(page)).toBeLessThan(8*3600+120);
 // The choice takes effect during playback and jumps to the next recording of camera A.
 await follow(page).selectOption('Testkamera-A');await expect(clock(page)).toHaveText(/^08:20:/);
 await page.locator('#play').click();await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
 // The event buttons know only the recordings of camera A and stop at beginnings.
 await page.locator('#timeline').focus();await page.keyboard.press('Home');
 for(const time of ['08:00:00','08:20:00']){await page.locator('#skip-forward').click();await expect(clock(page)).toHaveText(time)}
 // Starting in the pause begins at the next recording.
 await page.locator('#skip-back').click();await expect(clock(page)).toHaveText('08:00:00');await page.locator('#seek-forward').click();await expect(clock(page)).toHaveText('08:00:10');
 await page.locator('#play').click();await expect(clock(page)).toHaveText(/^08:20:/);await page.locator('#play').click();
 // Nothing is stored: the next visit follows all cameras again.
 await page.reload();await expect(page.locator('#app')).toBeVisible();await expect(follow(page)).toHaveValue('');
});

test('jumping to another camera and deselecting the followed one return to all cameras',async({page})=>{
 await serveDay(page);await login(page);
 await expect(page.locator('#recording-count')).toContainText('3 Aufnahmen',{timeout:20000});
 await follow(page).selectOption('Testkamera-B');
 await page.locator('#timeline').focus();await page.keyboard.press('Home');
 // The empty picture of the followed camera keeps the choice, that of another camera ends it.
 const jump=(name:string)=>page.locator('.camera-tile').filter({hasText:name}).getByRole('button',{name:/Nächste Aufnahme/});
 await jump('Testkamera-B').click();await expect(clock(page)).toHaveText('08:00:00');await expect(follow(page)).toHaveValue('Testkamera-B');
 await page.locator('#timeline').focus();await page.keyboard.press('Home');
 await jump('Testkamera-A').click();await expect(follow(page)).toHaveValue('');await expect(page.locator('#toast')).toContainText('folgt wieder allen Kameras');
 // The same goes for the events of the day.
 await follow(page).selectOption('Testkamera-B');await page.locator('#day-events summary').click();
 const event=(name:string)=>page.locator('#day-events-list button').filter({hasText:name}).first();
 await event('Testkamera-B').click();await expect(clock(page)).toHaveText('08:00:00');await expect(follow(page)).toHaveValue('Testkamera-B');
 await event('Testkamera-A').click();await expect(clock(page)).toHaveText('08:20:00');await expect(follow(page)).toHaveValue('');
 await follow(page).selectOption('Testkamera-A');
 await page.locator('#recording-filter-Testkamera-A').click();await expect(page.locator('#follow-control')).toBeHidden();
 await page.locator('#recording-filter-Testkamera-A').click();await expect(follow(page)).toHaveValue('');
 // A camera on another page of the grid cannot lead; its choice returns with it.
 await follow(page).selectOption('Testkamera-A');await page.locator('#layout').selectOption('1x1');await expect(follow(page)).toHaveValue('Testkamera-A');
 await page.locator('#page-next').click();await expect(follow(page)).toHaveValue('');
 await page.locator('#page-prev').click();await expect(follow(page)).toHaveValue('Testkamera-A');
});

for(const mode of ['fullscreen','overlay'] as const)test(`playback follows an enlarged camera and returns to all cameras afterwards (${mode})`,async({page})=>{
 // Some browsers have no native fullscreen for elements; the overlay replaces it there.
 if(mode==='overlay')await page.addInitScript(()=>Object.defineProperty(Document.prototype,'fullscreenEnabled',{configurable:true,get:()=>false}));
 await serveDay(page);await login(page);
 await expect(page.locator('#recording-count')).toContainText('3 Aufnahmen',{timeout:20000});await expect(clock(page)).toHaveText('08:00:00');
 const tile=page.locator('.camera-tile').filter({hasText:'Testkamera-A'});
 await tile.hover();await tile.locator('.tile-expand').click();
 await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el||el.classList.contains('expanded'))).toBe(true);
 await page.keyboard.press(' ');
 await expect.poll(()=>seconds(page),{timeout:20000}).toBeGreaterThanOrEqual(8*3600+1200);
 await page.keyboard.press(' ');await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
 // P and N follow the enlarged camera as well.
 await page.keyboard.press('p');await page.keyboard.press('p');await expect(clock(page)).toHaveText('08:00:00');
 await tile.hover();await tile.locator('.tile-expand').click();
 await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el||el.classList.contains('expanded'))).toBe(false);
 await expect(follow(page)).toHaveValue('');
 await page.locator('#play').click();await expect.poll(()=>seconds(page),{timeout:20000}).toBeGreaterThan(8*3600+5);
 expect(await seconds(page)).toBeLessThan(8*3600+120);
});

test('the day overview shows only the followed camera',async({page})=>{
 await serveDay(page);await login(page);
 await expect(page.locator('#recording-count')).toContainText('3 Aufnahmen',{timeout:20000});
 // Colour of the overview at 08:45, when only camera B records.
 const pixel=()=>page.locator('#overview').evaluate((c:HTMLCanvasElement)=>[...c.getContext('2d')!.getImageData(Math.round(c.width*8.75/24),Math.round(6*devicePixelRatio),1,1).data].join());
 const recorded=await pixel();
 await follow(page).selectOption('Testkamera-A');await expect(page.locator('#overview')).toHaveAttribute('aria-label','Tagesübersicht · Testkamera-A');
 await expect.poll(pixel).not.toBe(recorded);
 await follow(page).selectOption('Testkamera-B');await expect.poll(pixel).toBe(recorded);
 await follow(page).selectOption('');await expect.poll(pixel).toBe(recorded);await expect(page.locator('#overview')).toHaveAttribute('aria-label','Tagesübersicht');
});

test('the choice fits beside the timeline tools with long camera names',async({page})=>{
 await page.route('**/api/cameras',async route=>{
  if(route.request().method()!=='GET')return route.continue();
  const response=await route.fetch(),cameras=await response.json();
  for(const camera of cameras)camera.name+=' Hofeinfahrt-Nordseite_mit_sehr_langem_Kameranamen';
  await route.fulfill({response,json:cameras})
 });
 await serveDay(page);await login(page);await expect(page.locator('#recording-count')).toContainText('3 Aufnahmen',{timeout:20000});
 await follow(page).selectOption('Testkamera-A');
 for(const [width,height,scale] of [[1440,900,1],[1024,768,1],[768,1024,1],[844,390,1],[701,900,1],[700,900,1],[412,900,1],[360,800,1.3],[320,700,1.3]] as const){
  await page.setViewportSize({width,height});await page.evaluate(scale=>{document.documentElement.style.fontSize=scale===1?'':`${scale*100}%`},scale);
  await page.evaluate(()=>document.querySelector('#timeline-section')!.scrollIntoView({block:'center',behavior:'instant'}));
  await shot(page,`follow-${width}`);
  const result=await page.evaluate(()=>{
   const parts=['#recording-count','#follow-camera','#zoom-out','#zoom-in','#reset-zoom','#timeline-viewport','.timeline-help-touch','.timeline-help-pointer','#speed'].map(s=>({s,r:document.querySelector(s)!.getBoundingClientRect()})).filter(p=>p.r.width);
   const hits:string[]=[];
   parts.forEach((a,i)=>{if(a.r.left<0||a.r.right>innerWidth)hits.push(a.s);for(const b of parts.slice(i+1))if(Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left)>1&&Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top)>1)hits.push(a.s+' × '+b.s)});
   if(document.documentElement.scrollWidth>innerWidth)hits.push('page');
   return {hits,height:document.querySelector('#follow-camera')!.getBoundingClientRect().height}
  });
  expect(result.hits,String(width)).toEqual([]);await expect(page.locator('#follow-control .compact-caption')).toBeVisible();expect(result.height,String(width)).toBeGreaterThanOrEqual(44);
 }
 for(const colorScheme of ['light','dark'] as const){
  await page.emulateMedia({colorScheme});
  const result=await new AxeBuilder({page}).include('#timeline-section').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(result.violations.map(v=>v.id),colorScheme).toEqual([]);
 }
 await openPage(page,'live');await openPage(page,'recordings');await expect(follow(page)).toHaveValue('Testkamera-A');
});
