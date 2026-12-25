import {test,expect,openPage,seekToRecording,type Page,answerConfirm} from './fixtures';
test.beforeEach(async({context},info)=>{const hash=[...info.testId].reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,0);await context.setExtraHTTPHeaders({'X-Forwarded-For':`2001:db8:2::${(hash>>>16).toString(16)}:${(hash&65535).toString(16)}`})});
async function login(page:Page){await page.goto('/');await page.locator('#login-form input[name=username]').fill('browser');await page.locator('#login-form input[name=password]').fill('synthetic browser test password');await page.locator('#login-form button').click();await expect(page.locator('#app')).toBeVisible()}

test('the views stay at the bottom edge on every width and reopen the last settings page',async({page})=>{
 await page.setViewportSize({width:1366,height:800});await login(page);
 // Accounts from older versions may still store the collapsed sidebar; it no longer changes anything.
 const session=await(await page.request.get('/api/session')).json();
 expect((await page.request.patch('/api/preferences',{headers:{'X-CSRF-Token':session.csrf,Origin:new URL(page.url()).origin},data:{railCollapsed:true}})).ok()).toBe(true);
 await page.reload();await expect(page.locator('#app')).toBeVisible();
 await expect(page.locator('#rail-nav > a')).toHaveCount(4);
 for(const width of [768,1024,1366,1920]){
  await page.setViewportSize({width,height:800});
  await expect.poll(()=>page.locator('#rail-nav').evaluate(el=>Math.round(el.getBoundingClientRect().bottom))).toBe(800);
  for(const label of await page.locator('#rail-nav .rail-label').all())await expect(label).toBeInViewport({ratio:1});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 await expect(page.getByRole('link',{name:'Betrieb'})).toBeHidden();
 await page.locator('#settings-entry').click();await expect(page).toHaveURL(/#settings\/playback$/);
 await expect(page.locator('#settings-entry')).toHaveClass(/active/);await expect(page.locator('#settings-nav')).toBeVisible();
 await page.getByRole('link',{name:'Betrieb'}).click();await expect(page).toHaveURL(/#admin\/operation$/);
 // Leaving and returning through the navigation reopens the last settings page.
 await page.locator('a[data-page="recordings"]').click();await expect(page.locator('#settings-nav')).toBeHidden();
 await page.locator('#settings-entry').click();await expect(page).toHaveURL(/#admin\/operation$/);
 await expect(page.locator('#operation-panel')).toBeVisible();
});

test('phone navigation stays at the bottom and exposes settings links',async({page})=>{
 await page.setViewportSize({width:390,height:844});await login(page);
 await expect(page.locator('#rail-nav > a:visible')).toHaveCount(4);
 await expect(page.getByRole('link',{name:'Einstellungen'})).toBeVisible();await page.getByRole('link',{name:'Einstellungen'}).click();
 await expect(page.getByRole('link',{name:/^Ansicht/})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await openPage(page,'settings/playback');
 await expect(page.locator('#preferences-dialog')).toBeVisible();
});

test('narrow screens open the settings list, go back one level and keep old links',async({page})=>{
 await page.setViewportSize({width:360,height:740});await login(page);
 await page.locator('#settings-entry').click();await expect(page).toHaveURL(/#settings$/);
 await expect(page.locator('#settings-page h2')).toHaveText('Einstellungen');await expect(page.locator('.settings-link:visible')).toHaveCount(12);
 await expect(page.locator('a[data-page="admin/cameras"]')).toContainText('Hinzufügen, bearbeiten, Livebild');
 await page.locator('a[data-page="admin/cameras"]').click();await expect(page.locator('#settings-nav')).toBeHidden();
 await page.locator('.camera-edit').first().click();await expect(page).toHaveURL(/#admin\/cameras\/edit$/);
 await page.keyboard.press('Escape');await expect(page).toHaveURL(/#admin\/cameras$/);
 await page.locator('#close-dialog').click();await expect(page).toHaveURL(/#settings$/);
 await page.keyboard.press('Escape');await expect(page).toHaveURL(/#recordings$/);
 // Every page's back button leads to the list.
 for(const [path,close] of [['settings/playback','preferences-close'],['settings/account','password-close'],['admin/live-share','live-share-back'],['admin/operation','management-close'],['admin/audit','audit-close']]){
  await openPage(page,path);await page.locator('#'+close).click();await expect(page).toHaveURL(/#settings$/)
 }
 // With room beside the pages the list has no page of its own.
 await page.setViewportSize({width:1200,height:800});await expect(page).toHaveURL(/#admin\/audit$/);await expect(page.locator('#settings-nav')).toBeVisible();
});

test('settings and administration pages use matching menu names and back actions',async({page})=>{
 await login(page);
 for(const [path,heading] of [['settings/playback','Ansicht'],['settings/account','Mein Konto'],['settings/sessions','Meine Sitzungen'],['admin/cameras','Kameras'],['admin/users','Benutzer'],['admin/sessions','Alle Sitzungen'],['admin/oidc','Anmeldung / OIDC'],['admin/operation','Betrieb'],['admin/notifications','Warnungen'],['admin/backup','Sicherung']] as const){
  await openPage(page,path);await expect(page.locator('a[data-page="'+path+'"]').first()).toHaveAttribute('aria-current','page');
  await expect(page.locator('.content-page:visible h2').first()).toHaveText(heading);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 await openPage(page,'settings/sessions');await page.locator('#sessions-close').click();await expect(page).toHaveURL(/#recordings$/);
});

test('direct links, history, draft guards and paused playback',async({page})=>{
 await login(page);await page.locator('#date').fill('2026-10-14');await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen');await seekToRecording(page);await page.locator('#play').click();await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause');
 const selected=await page.locator('#camera-filters .selected').allTextContents();
 await openPage(page,'search');const position=await page.locator('#clock').textContent();await expect(page.locator('dialog[open]')).toHaveCount(0);await expect.poll(()=>page.locator('video').evaluateAll(videos=>videos.every(v=>(v as HTMLVideoElement).paused))).toBe(true);
 await page.goBack();await expect(page).toHaveURL(/#recordings$/);await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');await expect(page.locator('#clock')).toHaveText(position!);expect(await page.locator('#camera-filters .selected').allTextContents()).toEqual(selected);await expect(page.locator('#date')).toHaveValue('2026-10-14');
 await page.goForward();await expect(page.locator('#search-dialog')).toBeVisible();await page.reload();await expect(page.locator('#search-dialog')).toBeVisible();
 await openPage(page,'settings/playback');await page.locator('#theme').selectOption('dark');await openPage(page,'settings/account');await openPage(page,'settings/playback');await expect(page.locator('#theme')).toHaveValue('dark');await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 // Settings are saved at once, so history and links leave them without a confirmation.
 let asked=false;const onDialog=(dialog:import('@playwright/test').Dialog)=>{asked=true;void dialog.dismiss()};page.on('dialog',onDialog);
 await page.goBack();await expect(page).toHaveURL(/#settings\/account$/);await page.locator('a[data-page=search]').click();await expect(page).toHaveURL(/#search$/);
 page.off('dialog',onDialog);expect(asked).toBe(false);await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await page.goto('/#admin/operation');await expect(page.locator('#operation-panel')).toBeVisible();await expect(page.locator('#operation-form input[name=cacheMB]')).not.toHaveValue('');
 // Operating figures are shown and refreshed only while the page is open.
 await expect(page.locator('#operation-metrics')).toContainText('Wiedergabesitzungen');await expect(page.locator('#operation-metrics')).toContainText('Verlorene Pakete der Freigabe');await expect(page.locator('#operation-metrics')).toContainText('Vor der Freigabe verlorene Pakete');
 let polls=0;page.on('request',r=>{if(r.url().endsWith('/api/admin/metrics'))polls++});
 await page.goto('/#unknown');await expect(page).toHaveURL(/#recordings$/);const after=polls;await page.waitForTimeout(6000);expect(polls).toBe(after);
});

test('local user lifecycle and session revocation through the GUI',async({page,browser})=>{
 await login(page);const username='synthetic-ui-reader';const password='synthetic user lifecycle password';let created=false;
 const secondContext=await browser.newContext({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.201'}});const second=await secondContext.newPage();
 try{
  await openPage(page,'admin/users');await page.locator('#user-form input[name=username]').fill(username);await page.locator('#user-form input[name=password]').fill(password);await page.locator('#user-form button[type=submit]').click();await expect(page.locator('#user-list')).toContainText(username);created=true;
  await page.locator('#user-search').fill('synthetic-ui-reader');await expect(page.locator('#user-list .camera-entry')).toHaveCount(1);
  await second.goto('/');await second.locator('#login-form input[name=username]').fill(username);await second.locator('#login-form input[name=password]').fill(password);await second.locator('#login-form button').click();await expect(second.locator('#app')).toBeVisible();await expect(second.locator('[data-admin]')).toBeHidden();
  await second.goto('/#admin/users');await expect(second).toHaveURL(/#recordings$/);await openPage(second,'settings/sessions');await expect(second.locator('#session-list')).toContainText('Diese Sitzung');await expect(second.locator('#session-list .session-entry')).toHaveCount(1);
  await openPage(page,'admin/sessions');const row=page.locator('.session-entry').filter({hasText:username});await expect(row).toHaveCount(1);await row.getByRole('button',{name:'Sitzung beenden'}).click();await answerConfirm(page,true);await expect(row).toHaveCount(0);
  await second.reload();await expect(second.locator('#login')).toBeVisible();
  await openPage(page,'admin/users');await page.locator('#user-search').fill(username);await page.locator('#user-list .camera-entry button').first().click();await page.locator('#user-form input[name=disabled]').check();await page.locator('#user-form button[type=submit]').click();await expect(page.locator('#user-list')).toContainText('gesperrt');
  await page.locator('#user-list .camera-entry button').first().click();await page.locator('#user-form input[name=disabled]').uncheck();await page.locator('#user-form select[name=role]').selectOption('admin');await page.locator('#user-form input[name=password]').fill('synthetic reset lifecycle password');await page.locator('#user-form button[type=submit]').click();await expect(page.locator('#user-list')).toContainText('Administrator');
  await page.locator('#user-list').getByRole('button',{name:'Löschen'}).click();await answerConfirm(page,true);await expect(page.locator('#user-list .camera-entry')).toHaveCount(0);created=false;
 }finally{await secondContext.close();if(created){const s=await(await page.request.get('/api/session')).json();await page.request.delete('/api/admin/users/'+username,{headers:{Origin:new URL(page.url()).origin,'X-CSRF-Token':s.csrf}})}}
});

test('own sessions can be ended together',async({page,browser})=>{
 await login(page);const secondContext=await browser.newContext({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.202'}});const second=await secondContext.newPage();
 try{await login(second);await openPage(page,'settings/sessions');await expect(page.locator('#session-list')).toContainText('Diese Sitzung');await page.locator('#sessions-end-own').click();await answerConfirm(page,true);await expect(page.locator('#login')).toBeVisible();await second.reload();await expect(second.locator('#login')).toBeVisible()}finally{await secondContext.close()}
});
