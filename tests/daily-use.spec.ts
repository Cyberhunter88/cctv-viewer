import AxeBuilder from '@axe-core/playwright';
import {test,expect,openPage,answerConfirm,cameraMutation,type Page} from './fixtures';
const shots=process.env.CTV_TEST_SHOTS;
const shot=async(page:Page,name:string)=>{if(shots)await page.screenshot({path:`${shots}/${name}.png`})};
async function login(page:Page,name='browser',password='synthetic browser test password'){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill(name);
 await page.locator('#login-form input[name=password]').fill(password);
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
}
const fits=(page:Page,selector:string)=>page.evaluate(selector=>{
 const outside=[...document.querySelectorAll<HTMLElement>(selector+','+selector+' *')].filter(e=>{const b=e.getBoundingClientRect();return b.width&&!e.closest('svg')&&(b.left<-1||b.right>innerWidth+1||e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).display!=='inline')});
 return [...outside.map(e=>e.id||e.className||e.tagName),...(document.documentElement.scrollWidth>innerWidth?['page']:[])];
},selector);
const days={month:'2026-10',days:Array.from({length:31},(_,i)=>({date:`2026-10-${String(i+1).padStart(2,'0')}`,state:i<9?'unknown':i%4===0?'empty':'recorded'}))};

test('calendar marks recorded days and opens the chosen one',async({page})=>{
 await page.route('**/api/recording-days?month=2026-10',route=>route.fulfill({json:days}));
 await login(page);await page.locator('#date').fill('2026-10-14');
 await page.locator('#calendar-open').click();
 const dialog=page.locator('#calendar-dialog');
 await expect(dialog).toBeVisible();await expect(page.locator('#calendar-title')).toHaveText('Oktober 2026');
 const day=(date:string)=>dialog.locator(`[data-date="${date}"]`);
 await expect(day('2026-10-14')).toBeFocused();await expect(day('2026-10-14')).toHaveAttribute('aria-pressed','true');
 await expect(day('2026-10-15')).toHaveAccessibleName('Donnerstag, 15. Oktober 2026, Aufnahmen vorhanden');
 await expect(day('2026-10-13')).toHaveAccessibleName(/keine Aufnahmen$/);await expect(day('2026-10-01')).toHaveAccessibleName(/noch nicht eingelesen$/);
 await page.keyboard.press('ArrowDown');await expect(day('2026-10-21')).toBeFocused();
 await page.keyboard.press('PageDown');await expect(page.locator('#calendar-title')).toHaveText('November 2026');await expect(day('2026-11-21')).toBeFocused();
 await page.locator('#calendar-previous').click();await expect(page.locator('#calendar-title')).toHaveText('Oktober 2026');
 await page.keyboard.press('Escape');await expect(dialog).toBeHidden();await expect(page.locator('#recordings')).toBeVisible();await expect(page.locator('#date')).toHaveValue('2026-10-14');
 await page.locator('#calendar-open').click();await day('2026-10-15').click();
 await expect(dialog).toBeHidden();await expect(page.locator('#date')).toHaveValue('2026-10-15');
});
test('calendar stays usable when the recorded days cannot be loaded',async({page})=>{
 await page.route('**/api/recording-days*',route=>route.fulfill({status:503,json:{error:'Index nicht lesbar'}}));
 await login(page);await page.locator('#date').fill('2026-10-14');await page.locator('#calendar-open').click();
 await expect(page.locator('#calendar-status')).toContainText('Index nicht lesbar');
 await page.locator('[data-date="2026-10-15"]').click();await expect(page.locator('#date')).toHaveValue('2026-10-15');
});
test('calendar reads the real index',async({page})=>{
 await login(page);await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
 await page.locator('#calendar-open').click();await expect(page.locator('[data-date="2026-10-14"]')).toHaveAttribute('data-state','recorded');
});

const stopped=async(page:Page)=>page.route('**/api/cameras',async route=>{
 if(route.request().method()!=='GET')return route.continue();
 const response=await route.fetch(),cameras=await response.json();
 cameras[0].alert='offline';cameras[1].alert='stale';cameras[1].lastRecording=1791959400;
 cameras[1].name='Hintereingang mit einem sehr langen Kameranamen neben der Garageneinfahrt';
 await route.fulfill({response,json:cameras});
});
test('stopped cameras raise a warning that stays dismissed until something changes',async({page})=>{
 await stopped(page);await login(page);
 const box=page.locator('#camera-alerts');
 await expect(box).toBeVisible();await expect(page.locator('#camera-alerts-summary')).toHaveText('2 Kameras prüfen');
 await box.locator('summary').click();
 await expect(page.locator('#camera-alerts-list li')).toHaveText([/Aufnahmeordner nicht erreichbar$/,/keine neue Aufnahme seit 14\.10\.26, /]);
 await openPage(page,'admin/cameras');await expect(page.locator('.camera-chip',{hasText:'Keine neuen Aufnahmen'})).toHaveCount(1);
 await openPage(page,'recordings');await page.locator('#camera-alerts-close').click();await expect(box).toBeHidden();
 await page.reload();await expect(page.locator('#app')).toBeVisible();await expect(box).toBeHidden();
 await page.unroute('**/api/cameras');await page.reload();await expect(page.locator('#app')).toBeVisible();await expect(box).toBeHidden();
 await stopped(page);await page.reload();await expect(box).toBeVisible();
});

for(const [width,height] of [[320,640],[360,780],[412,860],[700,900],[915,412],[1366,800]] as const){
 test(`calendar, warning and camera rights fit at ${width} px`,async({page})=>{
  await page.route('**/api/recording-days?month=2026-10',route=>route.fulfill({json:days}));
  await stopped(page);await page.setViewportSize({width,height});await login(page);
  for(const scale of [1,1.3]){
   // Enlarges every text like a larger system font does in the app.
   if(scale>1)await page.evaluate(scale=>{
    const sizes=[...document.querySelectorAll<HTMLElement>('body *')].map(e=>[e,parseFloat(getComputedStyle(e).fontSize)] as const);
    for(const [e,size] of sizes)e.style.fontSize=size*scale+'px';
   },scale);
   await page.locator('#date').fill('2026-10-14');
   await expect(page.locator('#camera-alerts')).toBeVisible();
   if(scale===1)await page.locator('#camera-alerts summary').click();
   expect(await fits(page,'#camera-alerts')).toEqual([]);expect(await fits(page,'.date-control')).toEqual([]);
   await shot(page,`aufnahmen-${width}-${scale}`);
   await page.locator('#calendar-open').click();
   await expect(page.locator('[data-date="2026-10-15"]')).toHaveAttribute('data-state','recorded');
   expect(await fits(page,'#calendar-dialog')).toEqual([]);
   const box=(await page.locator('[data-date="2026-10-15"]').boundingBox())!;expect(box.height).toBeGreaterThanOrEqual(44);
   if(width>=360&&scale===1)expect(box.width).toBeGreaterThanOrEqual(44);
   await shot(page,`kalender-${width}-${scale}`);
   await page.locator('#calendar-close').click();
  }
  await page.reload();await expect(page.locator('#app')).toBeVisible();
  await openPage(page,'admin/users');await page.locator('#user-form [name=restricted]').check();
  expect(await fits(page,'#user-form .camera-rights')).toEqual([]);
  // A long name stays beside its box.
  const row=page.locator('#user-form .camera-pick-list label').nth(1);
  expect((await row.locator('span').boundingBox())!.x).toBeGreaterThan((await row.locator('input').boundingBox())!.x+20);
  await page.locator('#user-form .camera-rights').scrollIntoViewIfNeeded();await shot(page,`rechte-${width}`);
 });
}
for(const theme of ['light','dark'])test(`new controls are accessible in ${theme} theme`,async({page})=>{
 await page.route('**/api/recording-days?month=2026-10',route=>route.fulfill({json:days}));
 await stopped(page);await page.emulateMedia({colorScheme:theme as 'light'|'dark'});await login(page);await page.locator('#date').fill('2026-10-14');
 await page.locator('#camera-alerts summary').click();
 const check=async(selector:string)=>expect((await new AxeBuilder({page}).include(selector).analyze()).violations.map(v=>v.id+': '+v.nodes.map(n=>n.target).join(' '))).toEqual([]);
 await check('#recordings');await page.locator('#calendar-open').click();await expect(page.locator('[data-date="2026-10-15"]')).toHaveAttribute('data-state','recorded');
 await check('#calendar-dialog');await shot(page,'kalender-'+theme);await page.locator('#calendar-close').click();
 await openPage(page,'admin/users');await page.locator('#user-form [name=restricted]').check();await check('#users-panel');
});

const berlin=(text:string)=>Date.parse(text)/1000;
const dayData=(date:string,recordings:object[],running=false)=>({recordings,from:berlin(date+'T00:00:00+02:00'),to:berlin(date+'T00:00:00+02:00')+86400,scan:{running,date,camera:'',indexed:0,warnings:[],completion:running?0:1}});
async function nightCamera(page:Page,next:()=>object){
 await login(page);await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
 const real=await(await page.request.get('/api/day?refresh=1&date=2026-10-14')).json(),clip=real.recordings[0];
 const at=(text:string,duration:number)=>({...clip,start:berlin(text),duration});
 await page.route('**/api/day?*',route=>{
  const date=new URL(route.request().url()).searchParams.get('date')!;
  return route.fulfill({json:date==='2026-10-14'?dayData(date,[at('2026-10-14T23:59:50+02:00',4)]):date==='2026-10-15'?next():dayData(date,[])});
 });
 return at;
}
test('playback continues into the next day and keeps speed',async({page})=>{
 let at:Awaited<ReturnType<typeof nightCamera>>;
 at=await nightCamera(page,()=>dayData('2026-10-15',[at('2026-10-15T06:00:00+02:00',25)]));
 await page.locator('#date').fill('2026-10-13');await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#clock')).toHaveText('23:59:50');await page.locator('#speed').selectOption('2');
 await page.locator('#play').click();
 await expect(page.locator('#date')).toHaveValue('2026-10-15',{timeout:15000});
 await expect(page.locator('#clock')).toHaveText(/^06:00:/);await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause');await expect(page.locator('#speed')).toHaveValue('2');
 // Jumping to the end stays on the day.
 await page.locator('#timeline').focus();await page.keyboard.press('End');await expect(page.locator('#clock')).toHaveText('23:59:59');await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');await page.waitForTimeout(500);await expect(page.locator('#date')).toHaveValue('2026-10-15');
});
test('playback waits for a day that is still being read and stops on an empty one',async({page})=>{
 let read=false,recordings=true;
 let at:Awaited<ReturnType<typeof nightCamera>>;
 at=await nightCamera(page,()=>dayData('2026-10-15',read&&recordings?[at('2026-10-15T06:00:00+02:00',25)]:[],!read));
 await page.route('**/api/scan',route=>route.fulfill({json:dayData('2026-10-15',[],!read).scan}));
 const start=async()=>{await page.locator('#date').fill('2026-10-13');await page.locator('#date').fill('2026-10-14');await expect(page.locator('#clock')).toHaveText('23:59:50');await page.locator('#play').click();await expect(page.locator('#date')).toHaveValue('2026-10-15',{timeout:25000})};
 await start();
 await expect(page.locator('#toast')).toContainText('wird noch eingelesen');await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
 read=true;await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause',{timeout:15000});
 recordings=false;await start();
 await expect(page.locator('#toast')).toContainText('keine weiteren Aufnahmen');await page.waitForTimeout(500);await expect(page.locator('#date')).toHaveValue('2026-10-15');await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
});

test('a restricted viewer sees only the assigned camera',async({page,browser})=>{
 await login(page);await openPage(page,'admin/users');
 const form=page.locator('#user-form'),password='synthetic restricted password';
 await form.locator('[name=username]').fill('gast');await form.locator('[name=password]').fill(password);
 await expect(form.locator('.camera-picks')).toBeHidden();await form.locator('[name=restricted]').check();
 await form.getByLabel('Testkamera-A').check();await form.getByRole('button',{name:'Benutzer speichern'}).click();
 await expect(page.locator('#user-list')).toContainText('gast · Betrachter · aktiv · sieht: Testkamera-A');
 await page.locator('#user-list button',{hasText:'gast'}).click();await expect(form.getByLabel('Testkamera-A')).toBeChecked();await expect(form.getByLabel('Testkamera-B')).not.toBeChecked();
 await form.locator('[name=role]').selectOption('admin');await expect(form.locator('.camera-rights')).toBeHidden();await form.locator('[name=role]').selectOption('viewer');
 const context=await browser.newContext({extraHTTPHeaders:{'X-Forwarded-For':'2001:db8:77::1'}}),guest=await context.newPage();
 try{
  await login(guest,'gast',password);
  await expect(guest.locator('#camera-filters')).toContainText('Testkamera-A');await expect(guest.locator('#camera-filters')).not.toContainText('Testkamera-B');
  expect((await(await guest.request.get('/api/search')).json()).results.every((r:{cameraId:string})=>r.cameraId==='Testkamera-A')).toBe(true);
 }finally{
  await context.close();
  await page.locator('#user-list .camera-entry',{hasText:'gast'}).getByRole('button',{name:'Löschen'}).click();await answerConfirm(page,true);await expect(page.locator('#user-list')).not.toContainText('gast');
 }
});
test('group rules are saved, edited and deleted',async({page})=>{
 await login(page);await openPage(page,'admin/users');
 const form=page.locator('#camera-group-form'),list=page.locator('#camera-group-list');
 await form.locator('[name=group]').fill('gäste');await form.getByLabel('Testkamera-B').check();await form.getByRole('button',{name:'Gruppe speichern'}).click();
 await expect(list).toContainText('gäste · sieht: Testkamera-B');
 await list.locator('button',{hasText:'gäste'}).first().click();await form.locator('[name=group]').fill('besuch');await form.getByRole('button',{name:'Gruppe speichern'}).click();
 await expect(list).toContainText('besuch · sieht: Testkamera-B');await expect(list).not.toContainText('gäste');
 await list.getByRole('button',{name:'Einschränkung löschen · besuch'}).click();await answerConfirm(page,true);await expect(list).toBeEmpty();
});
test('sign-in duration and storage estimate are shown in plain words',async({page})=>{
 await page.route('**/api/admin/storage',route=>route.fulfill({json:{cameras:[{id:'Testkamera-A',name:'Testkamera-A',videos:5,bytes:5e9,oldest:1791959400,newest:1791959430,days:[]}],videos:5,bytes:5e9,days:30,disks:[{cameras:['Testkamera-A'],free:200*1024**3,total:1024**4,dailyBytes:10*1024**3}]}}));
 await login(page);await openPage(page,'admin/operation');
 const duration=page.locator('#operation-form [name=sessionMinutes]');
 await expect(duration).toHaveValue('43200');await expect(duration.locator('option:checked')).toHaveText('30 Tage');
 await duration.selectOption('10080');await page.locator('#operation-form').getByRole('button',{name:'Betrieb speichern'}).click();
 await expect.poll(async()=>(await(await page.request.get('/api/admin/settings')).json()).values.sessionMinutes).toBe(10080);
 await duration.selectOption('43200');await page.locator('#operation-form').getByRole('button',{name:'Betrieb speichern'}).click();
 await expect.poll(async()=>(await(await page.request.get('/api/admin/settings')).json()).values.sessionMinutes).toBe(43200);
 await openPage(page,'admin/cameras');await page.locator('#camera-section-maintenance').click();
 await expect(page.locator('.storage-disk')).toHaveText('200 GiB von 1 TiB frei · reicht noch etwa 20 Tage, wenn keine alten Aufnahmen gelöscht werden');
});
test('a recording disk that runs full raises a warning with an adjustable limit',async({page})=>{
 const disks=[{cameras:['Testkamera-A','Testkamera-B'],free:40*1024**3,total:1024**4,dailyBytes:0}];let limit=5;
 await page.route('**/api/admin/storage/low',route=>route.fulfill({json:{percent:limit,disks:limit>3?disks:[]}}));
 await login(page);
 const box=page.locator('#camera-alerts');
 await expect(page.locator('#camera-alerts-summary')).toHaveText('Aufnahmespeicher fast voll');await box.locator('summary').click();
 for(const width of [320,360,412,700,1366]){await page.setViewportSize({width,height:800});expect(await fits(page,'#camera-alerts'),String(width)).toEqual([])}
 await expect(page.locator('#camera-alerts-list li')).toHaveText('Aufnahmespeicher: noch 40 GiB von 1 TiB frei (3,9 %). Die Grenze steht unter Einstellungen → Warnungen.');
 await page.locator('#camera-alerts-close').click();await page.reload();await expect(page.locator('#app')).toBeVisible();await expect(box).toBeHidden();
 await openPage(page,'admin/notifications');
 const field=page.locator('[name=diskWarnPercent]'),save=page.getByRole('button',{name:'Speicherwarnung speichern'});
 await expect(field).toHaveValue('5');
 const stored=async()=>(await(await page.request.get('/api/admin/settings')).json()).values.diskWarnPercent;
 limit=3;await field.fill('3');await save.click();await expect.poll(stored).toBe(3);
 await openPage(page,'recordings');await expect(box).toBeHidden();
 // Solved in between, so the warning returns although it was dismissed before.
 limit=5;await openPage(page,'admin/notifications');await field.fill('5');await save.click();await expect.poll(stored).toBe(5);
 await openPage(page,'recordings');await expect(box).toBeVisible();
});
test('warning hours are stored with the camera',async({page})=>{
 await login(page);await openPage(page,'admin/cameras');await page.locator('#camera-edit-Testkamera-A').click();
 const hours=page.locator('#camera-form [name=alertHours]');await expect(hours).toHaveValue('24');
 const cameras=async()=>(await(await page.request.get('/api/cameras')).json()).find((c:{id:string})=>c.id==='Testkamera-A');
 const before=await cameras();
 await hours.fill('72');
 await expect(async()=>{await page.locator('#camera-form button[type=submit]').click();expect((await cameras()).alertHours).toBe(72)}).toPass({timeout:20000});
 const session=await(await page.request.get('/api/session')).json();
 const {name,folder,pattern,timezone,offset,format,indexingMode,directoryPattern,viewMode,wideMarker,zoomMarker,zoomOffset,supportsZoom,id}=before;
 const restored=await cameraMutation(page,()=>page.request.post('/api/cameras',{headers:{'X-CSRF-Token':session.csrf,Origin:new URL(page.url()).origin},data:{id,name,folder,pattern,timezone,offset,format,indexingMode,directoryPattern,viewMode,wideMarker,zoomMarker,zoomOffset,supportsZoom,alertHours:24}}));
 expect(restored.ok()).toBe(true);
});
