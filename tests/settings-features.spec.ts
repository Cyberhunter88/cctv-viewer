import {test,expect,answerConfirm,openPage,type Page} from './fixtures';
import {login,useDistinctClients} from './preference-helpers';
useDistinctClients();

/** Two set-up live cameras without a running live service. */
async function mockLive(page:Page){
 const camera={enabled:true,high:true,zoom:true,zoomHigh:false};
 await page.route('**/api/live',route=>route.fulfill({json:{ready:false,message:'Live-Dienst nicht erreichbar',cameras:{'Testkamera-A':camera,'Testkamera-B':camera}}}));
}
const replay=(page:Page)=>page.getByRole('button',{name:'Aufnahme von vor 1 Minute öffnen: Testkamera-B'});

test('a live picture leads to the recording of a minute ago',async({page})=>{
 await mockLive(page);await login(page);
 await page.locator('#date').fill('2026-10-15');
 await page.clock.setFixedTime(new Date('2026-10-14T08:31:10+02:00'));
 await openPage(page,'live');await replay(page).click();
 await expect(page).toHaveURL(/#recordings$/);await expect(page.locator('#date')).toHaveValue('2026-10-14');
 await expect(page.locator('#clock')).toHaveText(/^08:30:[1-3]\d$/);
 await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause');
});

test('without that minute the newest recording is shown and named',async({page})=>{
 await mockLive(page);await login(page);
 await page.clock.setFixedTime(new Date('2026-10-14T09:00:00+02:00'));
 await openPage(page,'live');await replay(page).click();
 await expect(page.locator('#toast')).toContainText('Die neueste Aufnahme endet um 08:30:35 Uhr.',{timeout:20000});
 await expect(page.locator('#clock')).toHaveText(/^08:30:/);
});

test('live tiles keep all controls in reach on phones',async({page})=>{
 await mockLive(page);await login(page);
 for(const width of [320,360,700]){
  await page.setViewportSize({width,height:760});await openPage(page,'live');
  const tile=page.locator('.live-tile').first(),box=(await tile.boundingBox())!;
  for(const button of await tile.locator('.live-tile-controls > :visible').all()){
   const control=(await button.boundingBox())!;
   expect(control.height,`height at ${width}`).toBeGreaterThanOrEqual(44);
   expect(control.x,`left at ${width}`).toBeGreaterThanOrEqual(box.x-.5);
   expect(control.x+control.width,`right at ${width}`).toBeLessThanOrEqual(box.x+box.width+.5);
  }
 }
});

test('search narrows every day to a time of day',async({page})=>{
 await login(page);await openPage(page,'search');
 await page.locator('#search-filters summary').click();
 await page.locator('[name=timeFrom]').fill('08:00');await page.locator('[name=timeTo]').fill('09:00');
 await expect(page.locator('#search-filter-count')).toHaveText('2 aktiv');
 await page.locator('#search-submit').click();await expect(page.locator('.search-result')).toHaveCount(2);
 await page.locator('[name=timeFrom]').fill('22:00');await page.locator('[name=timeTo]').fill('06:00');
 await page.locator('#search-submit').click();await expect(page.locator('.search-empty')).toBeVisible();
 await page.locator('[name=timeTo]').fill('22:00');await page.locator('#search-submit').click();
 await expect(page.locator('#search-error')).toContainText('dürfen nicht gleich sein');
 await page.getByRole('button',{name:'Suche erneut versuchen'}).waitFor();
 await page.locator('#search-form').evaluate((form:HTMLFormElement)=>form.reset());
 await expect(page.locator('#search-filter-count')).toHaveText('');
});

test('the second factor shows a QR code made in the browser',async({page})=>{
 await login(page);await openPage(page,'settings/account');
 const urls:string[]=[];page.on('request',request=>urls.push(request.url()));
 await page.locator('#totp-start').click();
 const code=page.getByRole('img',{name:'QR-Code für die Authenticator-App'});
 await expect(code).toBeVisible();expect((await code.boundingBox())!.width).toBeGreaterThan(180);
 expect(await code.evaluate(svg=>[getComputedStyle(svg.parentElement!).backgroundColor,getComputedStyle(svg.querySelector('path')!).fill])).toEqual(['rgb(255, 255, 255)','rgb(0, 0, 0)']);
 // The key stays available for typing, and only the setup request left the page.
 await page.getByText('Schlüssel von Hand eintragen').click();await expect(page.locator('#totp-secret')).toHaveValue(/^[A-Z2-7 ]{20,}$/);
 expect(urls.map(url=>new URL(url).pathname).filter(path=>!['/api/scan','/api/cameras','/api/admin/storage/low'].includes(path))).toEqual(['/api/totp/setup']);
 await openPage(page,'settings/playback');await openPage(page,'settings/account');await expect(code).toHaveCount(0);
});

test('a warning address is saved, tested and removed without being shown again',async({page})=>{
 await login(page);await openPage(page,'admin/notifications');
 await expect(page.locator('#notify-cameras')).toContainText('Testkamera-A');
 await expect(page.locator('#notify-actions')).toBeHidden();
 await expect(page.locator('[name=notifyURL]')).toHaveJSProperty('required',true);
 // Nothing listens on this port, so the test message fails without leaving the machine.
 await page.locator('[name=notifyURL]').fill('http://127.0.0.1:9/geheimes-token');await page.locator('[name=notifyFormat]').selectOption('text');
 await page.getByRole('button',{name:'Warnungen speichern'}).click();
 await expect(page.locator('#notify-status')).toContainText('gesendet wird an 127.0.0.1:9');
 await expect(page.locator('[name=notifyURL]')).toHaveValue('');
 expect(await(await page.request.get('/api/admin/settings')).text()).not.toContain('geheimes-token');
 await page.locator('#notify-test').click();
 await expect(page.locator('#settings-error')).toHaveText('Testnachricht nicht zugestellt: Empfänger nicht erreichbar');
 await page.locator('[name=notifyFormat]').selectOption('json');await page.locator('#notify-test').click();
 await expect(page.locator('#toast')).toContainText('Bitte zuerst speichern');
 page.once('dialog',dialog=>void dialog.accept());
 await page.getByRole('button',{name:'Änderungen verwerfen'}).click();
 await page.locator('#notify-remove').click();await expect(page.locator('#notify-status')).toContainText('Noch keine Adresse gespeichert');
 // Older versions refuse unknown settings, so nothing of it may stay stored.
 expect(Object.keys((await(await page.request.get('/api/admin/backup')).json()).settings).filter(key=>key.startsWith('notify'))).toEqual([]);
});

test('a backup file is explained before it restores cameras',async({page})=>{
 await login(page);await openPage(page,'admin/backup');
 const file=(content:string)=>({name:'sicherung.json',mimeType:'application/json',buffer:Buffer.from(content)});
 await page.locator('#backup-file').setInputFiles(file('{"a":1}'));
 await expect(page.locator('#settings-error')).toHaveText('Die Datei ist keine Sicherung des CCTV Viewers.');
 const backup=await(await page.request.get('/api/admin/backup')).json();
 const sent:string[]=[];
 await page.route('**/api/admin/backup',async route=>{sent.push(route.request().postData()!);await route.fulfill({json:{cameras:3}})});
 const content=JSON.stringify({...backup,cameras:[...backup.cameras.slice(0,2),{...backup.cameras[0],id:'neu',name:'Neue Kamera'}]});
 await page.locator('#backup-file').setInputFiles(file(content));
 await expect(page.locator('#confirm-message')).toHaveText('2 Kameras werden überschrieben und 1 Kamera wird neu angelegt. Andere Kameras und alle Aufnahmen bleiben unverändert.');
 await answerConfirm(page,false);expect(sent).toEqual([]);
 await page.locator('#backup-file').setInputFiles(file(content));await answerConfirm(page,true);
 await expect(page.locator('#toast')).toContainText('3 Kameras wiederhergestellt.');expect(sent).toEqual([content]);
});

test('an open settings page follows a narrower window',async({page})=>{
 await login(page);
 for(const path of ['admin/operation','admin/oidc','admin/notifications']){
  await page.setViewportSize({width:1440,height:900});await openPage(page,path);
  await page.setViewportSize({width:320,height:700});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth),path).toBeLessThanOrEqual(320);
  // The heading of a card lies inside it, above the fields, and names the group.
  for(const name of await page.locator('.settings-cards fieldset:visible > h3').allTextContents())await expect(page.getByRole('group',{name,exact:true})).toBeVisible();
  for(const card of await page.locator('.settings-cards fieldset:visible').all()){
   const box=(await card.boundingBox())!,title=(await card.locator('h3').boundingBox())!,field=(await card.locator('label').first().boundingBox())!;
   expect(title.y,path).toBeGreaterThan(box.y+8);expect(title.y+title.height,path).toBeLessThanOrEqual(field.y+1);
  }
 }
});

test('settings pages fit every width and old links still work',async({page})=>{
 await login(page);await page.goto('/#settings/appearance');
 await expect(page).toHaveURL(/#settings\/playback$/);await expect(page.locator('#theme')).toBeVisible();
 for(const width of [320,360,412,700,900,1440]){
  await page.setViewportSize({width,height:800});
  for(const path of ['settings/playback','settings/account','admin/notifications','admin/backup','admin/oidc','admin/operation']){
   await openPage(page,path);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth),`${path} at ${width}`).toBeLessThanOrEqual(0);
   const heading=page.locator('.content-page:visible > .dialog-heading h2');
   const range=await heading.evaluate(node=>{const r=document.createRange();r.selectNodeContents(node);return r.getBoundingClientRect().right});
   expect(range,`heading of ${path} at ${width}`).toBeLessThanOrEqual((await page.locator('#account-menu').boundingBox())!.x);
  }
 }
});
