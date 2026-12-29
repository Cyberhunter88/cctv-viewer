import {test,expect,openPage,type Page} from './fixtures';
async function login(page:Page){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
}
const epoch=(text:string)=>Date.parse(text)/1000;
const berlinDay=(offset=0)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(new Date(Date.now()+offset*86400000));
/** Serves days with one camera; each entry is a start time of day and a length in seconds. */
async function serveDays(page:Page,days:Record<string,[string,number][]>){
 await page.route('**/api/scan',route=>route.fulfill({json:{running:false,date:'2026-10-14',camera:'',indexed:0,warnings:[],completion:1}}));
 await page.route('**/api/day?*',route=>{
  const date=new URL(route.request().url()).searchParams.get('date')!,offset=date.startsWith('2026-10')?'+02:00':'Z',from=epoch(date+'T00:00:00'+offset);
  const recordings=(days[date]||[]).map(([time,duration],i)=>({id:`${date}-${i}`,cameraId:'Testkamera-A',start:epoch(date+'T'+time+offset),duration,codec:'h264'}));
  return route.fulfill({json:{recordings,from,to:from+86400,scan:{running:false,date,camera:'',indexed:0,warnings:[],completion:1}}});
 });
}
const clock=(page:Page)=>page.locator('#clock'),date=(page:Page)=>page.locator('#date');
const october:Record<string,[string,number][]>={
 '2026-10-13':[['06:00:00',60],['14:00:00',3600],['20:00:00',60]],
 '2026-10-14':[['08:00:00',60],['16:00:00',60]],
 '2026-10-15':[['09:00:00',60],['14:00:00',3600]],
};

test('another day keeps the chosen time of day',async({page})=>{
 await serveDays(page,october);await login(page);
 // Without a chosen position a past day opens at its first recording.
 await date(page).fill('2026-10-14');await expect(clock(page)).toHaveText('08:00:00');
 await page.locator('#prev-day').click();await expect(clock(page)).toHaveText('06:00:00');
 await page.locator('#skip-forward').click();await page.locator('#skip-forward').click();await expect(clock(page)).toHaveText('14:00:00');
 for(let i=0;i<3;i++)await page.locator('#seek-forward').click();await expect(clock(page)).toHaveText('14:00:30');
 // No recording at that time: the next one is shown, but the chosen time is not forgotten.
 await page.locator('#next-day').click();await expect(date(page)).toHaveValue('2026-10-14');await expect(clock(page)).toHaveText('16:00:00');
 await page.locator('#next-day').click();await expect(date(page)).toHaveValue('2026-10-15');await expect(clock(page)).toHaveText('14:00:30');
});
test('jumps continue on the neighbouring day',async({page})=>{
 await serveDays(page,{...october,'2026-10-13':[['06:00:00',60],['23:59:00',60]],'2026-10-14':[['00:00:00',60],['16:00:00',60]]});await login(page);
 await date(page).fill('2026-10-14');await expect(clock(page)).toHaveText('00:00:00');
 await page.locator('#seek-back').click();await expect(date(page)).toHaveValue('2026-10-13');await expect(clock(page)).toHaveText('23:59:50');
 await page.locator('#seek-forward').click();await expect(date(page)).toHaveValue('2026-10-14');await expect(clock(page)).toHaveText('00:00:00');
 // The end of the timeline itself stays on the day.
 await page.locator('#timeline').focus();await page.keyboard.press('End');await expect(clock(page)).toHaveText('23:59:59');await expect(date(page)).toHaveValue('2026-10-14');
 await page.locator('#skip-forward').click();await expect(date(page)).toHaveValue('2026-10-15');await expect(clock(page)).toHaveText('09:00:00');
 await page.locator('#skip-back').click();await expect(date(page)).toHaveValue('2026-10-14');await expect(clock(page)).toHaveText('16:00:00');
 await date(page).fill('2026-10-15');await expect(clock(page)).toHaveText('09:00:00');
 await page.locator('#timeline').focus();await page.keyboard.press('End');
 await page.locator('#skip-forward').click();await expect(date(page)).toHaveValue('2026-10-16');await expect(page.locator('#toast')).toContainText('An diesem Tag gibt es keine Aufnahmen');
});
test('today opens at its newest recording',async({page})=>{
 const today=berlinDay(),yesterday=berlinDay(-1);
 await serveDays(page,{[today]:[['00:00:10',5],['00:00:30',5]],[yesterday]:[['05:00:00',60],['06:00:00',60]]});await login(page);
 const newest=await clock(page).textContent();expect(newest).toMatch(/:00:30$/);
 await page.locator('#skip-back').click();await expect(clock(page)).not.toHaveText(newest!);
 await page.locator('#today').click();await expect(clock(page)).toHaveText(newest!);
 await page.locator('#timeline').focus();await page.keyboard.press('End');await page.locator('#skip-forward').click();
 await expect(page.locator('#toast')).toContainText('Neuere Aufnahmen gibt es noch nicht');await expect(date(page)).toHaveValue(today);
});
test('search finds a time of day and returns to the opened result',async({page})=>{
 const queries:string[]=[];
 await page.route('**/api/recordings/*/thumbnail*',route=>route.fulfill({status:404}));
 await page.route('**/api/search?*',route=>{
  queries.push(new URL(route.request().url()).search);
  const results=Array.from({length:60},(_,i)=>({id:'r'+i,cameraId:'Testkamera-A',cameraName:'Testkamera-A',filename:`20261014083000_${i}.mp4`,start:epoch('2026-10-14T08:30:00+02:00'),duration:30}));
  return route.fulfill({json:{results,total:60,offset:0,limit:100,hasMore:false}});
 });
 await serveDays(page,october);await login(page);await openPage(page,'search');
 await page.locator('#search-form [name=q]').fill('8:30');await page.locator('#search-submit').click();
 await expect(page.locator('#search-count')).toHaveText('60 von 60 Treffern angezeigt · Aufnahmen um 08:30 Uhr');
 const query=new URLSearchParams(queries[0]);expect([query.get('q'),query.get('timeFrom'),query.get('timeTo')]).toEqual([null,'08:30','08:31']);
 const result=page.locator('.search-result').nth(40);await result.scrollIntoViewIfNeeded();const position=await page.evaluate(()=>scrollY);expect(position).toBeGreaterThan(500);
 await result.click();await expect(page).toHaveURL(/#recordings$/);await expect(clock(page)).toHaveText('08:30:00');
 await page.goBack();await expect(page).toHaveURL(/#search$/);await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(position);await expect(result).toBeInViewport();
 // Two different times contradict each other instead of silently finding nothing.
 await page.locator('#search-filters').evaluate((e:HTMLDetailsElement)=>{e.open=true});await page.locator('#search-form [name=timeFrom]').fill('10:00');await page.locator('#search-submit').click();
 await expect(page.locator('#search-error')).toContainText('entweder im Suchfeld');expect(queries).toHaveLength(1);
});
test('a page change needs a single history call',async({page})=>{
 // Safari refuses more than 100 calls in 10 seconds, and with them the page change.
 await page.addInitScript(()=>{
  (window as any).historyCalls=0;
  for(const name of ['pushState','replaceState'] as const){const original=history[name];history[name]=function(...args:Parameters<History['pushState']>){(window as any).historyCalls++;return original.apply(this,args)}}
 });
 await login(page);await page.evaluate(()=>{(window as any).historyCalls=0});
 for(const path of ['search','live','recordings','search','recordings'])await openPage(page,path);
 expect(await page.evaluate(()=>(window as any).historyCalls)).toBe(5);
});
