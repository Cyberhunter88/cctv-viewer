import {test as base,expect,type Page,type APIResponse} from '@playwright/test';
import {defaultView} from '../web/src/view-state';
export {expect};
export type {Page} from '@playwright/test';

export async function cameraMutation(page:Page,send:()=>Promise<APIResponse>){
 for(let attempt=0;attempt<40;attempt++){
  const response=await send();
  if(response.status()!==409)return response;
  await page.waitForTimeout(250);
 }
 throw new Error('Kameraänderung blieb durch eine laufende Indexierung blockiert');
}

// Deleting and resetting ask in the themed confirmation dialog instead of window.confirm().
export async function answerConfirm(page:Page,accept:boolean){
 const dialog=page.locator('#confirm-dialog');
 await expect(dialog).toBeVisible();
 await dialog.locator(accept?'#confirm-accept':'#confirm-cancel').click();
 await expect(dialog).toBeHidden();
}

// Successful page saves finish asynchronously after the account API reply.
export async function savePreferences(page:Page){
 // Settings save on every change; wait until the account has them, then return to recordings.
 await expect(page.locator('#preference-status')).not.toHaveText(/werden gespeichert/);
 await page.locator('#preferences-close').click();
 await expect(page.locator('#preferences-dialog')).toBeHidden();
 await openPage(page,'recordings');
}

// Browser cases share a disposable server and synthetic account. Reset its
// server preferences once per case; reloads and second devices remain real.
export const test=base.extend<{preferenceIsolation:void;connectionType:string}>({
 // "Automatisch" follows the browser's connection estimate, which differs between machines.
 // Cases see a fixed WLAN unless they choose another type; window.setConnection switches it and
 // window.setEstimate changes the noisy bandwidth estimate. An empty type is a desktop browser.
 connectionType:['wifi',{option:true}],
 preferenceIsolation:[async({page,context,connectionType},use,info)=>{
  await context.addInitScript(initial=>{
   const connection=Object.assign(new EventTarget(),{type:initial||undefined,effectiveType:'4g',downlink:10,saveData:false});
   Object.defineProperty(Navigator.prototype,'connection',{configurable:true,get:()=>connection});
   (window as unknown as {setConnection:(type:string)=>void}).setConnection=type=>{connection.type=type;connection.dispatchEvent(new Event('change'))};
   (window as unknown as {setEstimate:(effectiveType:string,downlink:number)=>void}).setEstimate=(effectiveType,downlink)=>{Object.assign(connection,{effectiveType,downlink});connection.dispatchEvent(new Event('change'))};
  },connectionType);
  // Keep the real login limiter enabled without sharing its IP bucket across cases.
  const hash=[...info.testId].reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,0);
  await context.setExtraHTTPHeaders({'X-Forwarded-For':`2001:db8:10::${(hash>>>16).toString(16)}:${(hash&65535).toString(16)}`});
  // The disk of the test machine may be nearly full; cases that need the warning route it themselves.
  await page.route('**/api/admin/storage/low',route=>route.fulfill({json:{disks:[],percent:5}}));
  let initialized=false;
  await page.route('**/api/preferences',async route=>{
   if(initialized||route.request().method()!=='GET'){await route.continue();return}
   initialized=true;
   const session=await(await page.request.get('/api/session')).json();
   const cameras=await(await page.request.get('/api/cameras')).json();
   const ids=cameras.map((c:{id:string})=>c.id);
   const response=await page.request.patch('/api/preferences',{headers:{'X-CSRF-Token':session.csrf,Origin:new URL(page.url()).origin},data:{...defaultView(),cameras:ids,order:ids,liveCameras:ids,liveOrder:ids,liveLayout:'auto',hotspot:'',railCollapsed:null,theme:'system'}});
   expect(response.ok(),await response.text()).toBe(true);
   await route.continue();
  });
  await use();
 },{auto:true}],
});

/** Phones fold quality and grid away behind "Ansicht"; wider layouts always show them. */
export async function openViewOptions(page:Page){
 const toggle=page.locator('#view-options-toggle');
 if(await toggle.isVisible()&&await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
}
export async function openPage(page:Page,path:string){
 if(new URL(page.url()).hash==='#'+path)return;
 const link=page.locator('a[data-page="'+path+'"]');
 // Settings and administration pages sit behind the single entry "Einstellungen"; narrow screens open their list.
 if(!(await link.isVisible())&&/^(settings|admin)\//.test(path)){
  await page.locator('#settings-entry').click();
  await expect(page.locator('#settings-nav')).toBeVisible();
  if(new URL(page.url()).hash==='#'+path)return;
 }
 await link.click();await expect(page).toHaveURL(new RegExp('#'+path+'$'));await expect(page.locator('.content-page[aria-busy=true]:visible')).toHaveCount(0);
}
/** The actions of one camera sit behind its menu button in the list. */
export async function cameraAction(page:Page,name:string,action:string){
 const entry=page.locator('#camera-list .camera-entry').filter({has:page.locator('.camera-name').getByText(name,{exact:true})});
 await entry.locator('summary').click();await entry.getByRole('button',{name:action}).click();
}
export async function openNavigation(page:Page,id:string){
 const routes:Record<string,string>={'preferences-button':'settings/playback','settings-button':'admin/cameras','search-button':'search'};
 await openPage(page,routes[id]);
}
export async function preferenceControl(page:Page,id:string){
 await openPage(page,'settings/playback');
 return page.locator('#'+id);
}

/**
 * Moves the playback cursor to the start of the first or last-starting recording of the
 * shown day with the boundary buttons (the former thumbnail strip did the same).
 */
export async function seekToRecording(page:Page,which:'first'|'last'='first'){
 const date=await page.locator('#date').inputValue();
 const day=await(await page.request.get('/api/day?date='+encodeURIComponent(date))).json() as {recordings:{start:number;kind?:string}[]};
 const starts=day.recordings.filter(r=>r.kind!=='image').map(r=>r.start).sort((a,b)=>a-b);
 const target=which==='first'?starts[0]:starts.at(-1)!;
 const label=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(target*1000));
 await page.locator('#timeline').focus();await page.keyboard.press('Home');
 for(let step=0;step<40&&await page.locator('#clock').textContent()!==label;step++)await page.locator('#skip-forward').click();
 await expect(page.locator('#clock')).toHaveText(label);
}
