import {test,expect,openPage,answerConfirm,cameraAction,cameraMutation,type Page} from './fixtures';

async function login(page:Page){await page.goto('/');await page.locator('#login-form input[name=username]').fill('browser');await page.locator('#login-form input[name=password]').fill('synthetic browser test password');await page.locator('#login-form button').click();await expect(page.locator('#app')).toBeVisible()}
const field=(page:Page,name:string)=>page.locator(`#camera-form [name=${name}]`);
const folder=(page:Page,name:string)=>page.locator('#folder-browser').getByRole('button',{name,exact:true});
// The server refuses camera changes while it reads recordings.
const idle=(page:Page)=>expect.poll(async()=>(await(await page.request.get('/api/scan')).json()).running,{timeout:20000}).toBe(false);
async function removeCamera(page:Page,name:string){
 const session=await(await page.request.get('/api/session')).json(),cameras=await(await page.request.get('/api/cameras')).json();
 const camera=cameras.find((c:{name:string})=>c.name===name);
 if(camera)expect((await cameraMutation(page,()=>page.request.delete('/api/cameras/'+encodeURIComponent(camera.id),{headers:{Origin:new URL(page.url()).origin,'X-CSRF-Token':session.csrf}}))).ok()).toBe(true)
}

test('a new camera goes from its folder to the live setup by keyboard and is removed again',async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:360,height:740});await login(page);await openPage(page,'admin/cameras');
 try{
  await page.locator('#new-camera').press('Enter');await expect(page).toHaveURL(/#admin\/cameras\/edit$/);await expect(page.locator('#camera-actions')).toBeHidden();
  await folder(page,'Reolink').press('Enter');await expect(page.locator('#folder-browser [aria-current]')).toBeFocused();
  await folder(page,'Testkamera-A').press('Enter');
  // A key press does not wait for the button like a click does.
  await expect(page.locator('#folder-browser [aria-current]')).toHaveText('Testkamera-A');await page.getByRole('button',{name:'Diesen Ordner verwenden'}).press('Enter');
  await expect(field(page,'folder')).toHaveValue('Reolink/Testkamera-A');await expect(field(page,'name')).toHaveValue('Testkamera-A');await expect(page.locator('#browse-folder')).toBeFocused();
  await expect(page.locator('#preview-result')).toContainText('Aufnahmen erkannt: 2 Beispieldateien geprüft.');
  await page.locator('#preview-result summary').press('Enter');await expect(page.locator('#preview-result')).toContainText('14.10.2026, 06:12:17');
  await field(page,'name').fill('Assistentenkamera');
  // Another folder keeps a name somebody typed.
  await field(page,'folder').fill('Reolink/Bilder');await field(page,'folder').press('Tab');await expect(page.locator('#preview-result')).toContainText('Keine passenden Videodateien gefunden');await expect(field(page,'name')).toHaveValue('Assistentenkamera');
  await field(page,'folder').fill('Reolink/Testkamera-A');await field(page,'folder').press('Tab');await expect(page.locator('#preview-result')).toHaveClass(/is-ok/);
  // Unsaved changes keep the save button above the navigation.
  await page.evaluate(()=>scrollTo(0,0));const save=page.locator('#camera-form button[type=submit]');await expect(save).toBeInViewport();
  expect(await save.evaluate(el=>el.getBoundingClientRect().bottom<=document.querySelector('#rail-nav')!.getBoundingClientRect().top)).toBe(true);
  await idle(page);await save.click();await expect(page.locator('#camera-title')).toHaveText('Assistentenkamera');
  await expect(page.locator('#camera-actions')).toBeVisible();
  await page.locator('#toast').getByRole('button',{name:'Livebild einrichten'}).click();await expect(page.locator('#live-camera-form')).toBeVisible();
  // The history entry knows the camera.
  await page.reload();await expect(page.locator('#camera-title')).toHaveText('Assistentenkamera');
  await page.keyboard.press('Escape');await expect(page.locator('#camera-list')).toContainText('Assistentenkamera');
  await page.locator('#camera-list .camera-edit').filter({hasText:'Assistentenkamera'}).click();
  await page.locator('#camera-remove').click();await answerConfirm(page,false);await expect(page.locator('#camera-title')).toHaveText('Assistentenkamera');
  await idle(page);await page.locator('#camera-remove').click();await answerConfirm(page,true);await expect(page).toHaveURL(/#admin\/cameras$/);
  await expect(page.locator('#camera-list')).not.toContainText('Assistentenkamera');
 }finally{await removeCamera(page,'Assistentenkamera')}
});

test('recognition reports unreadable files and errors, and drops outdated answers',async({page})=>{
 await login(page);await openPage(page,'admin/cameras');await page.locator('#new-camera').click();
 let release=()=>{};const held=new Promise<void>(resolve=>{release=resolve});
 await page.route('**/api/cameras/preview',async route=>{
  const value=route.request().postDataJSON().folder;
  if(value==='Alt')await held;
  if(value==='Fehler')return route.fulfill({status:400,json:{error:'Synthetischer Ordnerfehler'}}).catch(()=>{});
  return route.fulfill({json:{examples:[{file:value+'/a.mp4',error:'Zeit nicht erkannt'},{file:value+'/b.mp4',time:'2026-10-14T04:00:00Z'}],limited:false,wideMarker:'',zoomMarker:''}}).catch(()=>{});
 });
 const choose=async(value:string)=>{await field(page,'folder').fill(value);await field(page,'folder').press('Tab')};
 await choose('Alt');await expect(page.locator('#preview-result')).toContainText('Aufnahmen werden geprüft');
 await choose('Neu');await expect(page.locator('#preview-result')).toContainText('1 von 2 Beispieldateien werden nicht erkannt');await expect(page.locator('#preview-result')).toContainText('Zeit nicht erkannt');
 release();await page.waitForTimeout(200);await expect(page.locator('#preview-result')).not.toContainText('Alt/a.mp4');
 await choose('Fehler');await expect(page.locator('#preview-result')).toContainText('Synthetischer Ordnerfehler');
 // Back asks once and keeps the draft when declined.
 await page.keyboard.press('Escape');await answerConfirm(page,false);await expect(field(page,'folder')).toHaveValue('Fehler');
 await page.locator('#batch-from-form').click();await expect(page.locator('#batch-settings')).toContainText('neuen Kamera');
 await page.locator('#batch-close').click();await expect(field(page,'folder')).toHaveValue('Fehler');
 await page.keyboard.press('Escape');await answerConfirm(page,true);await expect(page).toHaveURL(/#admin\/cameras$/);
});

test('a folder cannot be chosen while the next one is still loading',async({page})=>{
 await login(page);await openPage(page,'admin/cameras');await page.locator('#new-camera').click();await folder(page,'Reolink').click();
 const choose=page.getByRole('button',{name:'Diesen Ordner verwenden'});await expect(choose).toBeEnabled();
 let release=()=>{};const held=new Promise<void>(resolve=>{release=resolve});
 await page.route('**/api/cameras/folders?path=Reolink%2F*',async route=>{await held;await route.continue()});
 await folder(page,'Testkamera-A').click();await expect(choose).toBeDisabled();
 release();await choose.click();await expect(field(page,'folder')).toHaveValue('Reolink/Testkamera-A');
});

test('an open camera menu survives rendering the list again',async({page})=>{
 await login(page);await openPage(page,'admin/cameras');
 const entry=page.locator('.camera-entry').first(),menu=entry.locator('details');
 await entry.locator('summary').click();await entry.getByRole('button',{name:/Jetzt einlesen/}).focus();
 const before=await entry.elementHandle();
 await page.locator('#camera-search').evaluate(el=>el.dispatchEvent(new Event('input')));
 expect(await before!.evaluate(el=>el.isConnected)).toBe(false);
 await expect(menu).toHaveAttribute('open','');await expect(entry.getByRole('button',{name:/Jetzt einlesen/})).toBeFocused();
});

test('stream tests answer in plain words and only configured streams are unfolded',async({page})=>{
 // The server may come with live sources of its own, so the configuration is fixed here.
 const sources={fast:'rtsp://camera.example.org/sub',high:'',zoomFast:'',zoomHigh:''};
 await page.route('**/api/cameras/*/live',route=>route.fulfill({json:{enabled:true,username:'',hasPassword:false,shared:false,sources}}));
 await page.route('**/live/test',route=>route.fulfill({json:{fast:{ok:true,codecs:{streams:[{codec_type:'video',codec_name:'h264',width:640,height:360}]}},high:{ok:false,message:'Kamera nicht erreichbar'}}}));
 await login(page);await openPage(page,'admin/cameras');await cameraAction(page,'Testkamera-A','Livebild einrichten');
 await expect(page.locator('#live-fast')).toBeVisible();await expect(page.locator('#live-high')).toBeHidden();await expect(page.locator('#live-preload-fast')).toBeHidden();
 await page.locator('#live-test').click();
 await expect(page.locator('#live-test-result li')).toHaveText(['Weitwinkel · Schnell Verbunden · Bild H264 640×360','Weitwinkel · Hohe Qualität Kamera nicht erreichbar']);
 sources.high='rtsp://camera.example.org/main';await page.reload();
 await expect(page.locator('#live-high')).toBeVisible();await expect(page.locator('#live-high')).toHaveValue(sources.high);
});
