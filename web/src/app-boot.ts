import {$,api,app,dateInput,state} from './app-state';
import {createBootRetry} from './boot-retry';
import {allowPolling,forbidPolling,loadDay,refreshCameras,refreshStorageAlert} from './day-loader';
import {startNavigation} from './navigation';
import {pause,playbackClock,seek} from './playback-control';
import {PreferenceWriter} from './preferences';
import {berlinDate} from './timeline';
import {attachTimelineControls} from './timeline-controls';
import {bounds,canvas,showRange,timelinePreview,timelineTrack,zoom} from './timeline-page';
import {notify} from './toast';
import {defaultView,validView} from './view-state';
import {preferenceSnapshot,preferenceStatus} from './view-preferences';
import type {Camera} from './types';
interface BootOptions{
 loginForm:HTMLElement;accountMenu:HTMLDetailsElement;
 applyPreferences:()=>void;setTimelineHeight:(height:number)=>void;renderCameras:()=>void;
}
let o:BootOptions;
let managementInitialized=false;
/** View of an account without stored preferences: taken over once from this browser, unless another device was faster. */
async function importLegacyView():Promise<unknown>{
 let stored:unknown;
 try{stored=JSON.parse(localStorage.getItem('cctv-view:'+app.session.preferenceKey)||'null')}catch{}
 const legacy=validView(stored,app.cameras.map(c=>c.id));
 if(legacy.originalQualityVersion!==1){legacy.quality='adaptive';legacy.originalQualityVersion=1}
 let theme='system';try{theme=localStorage.getItem('cctv-theme')||'system'}catch{}
 if(!['system','light','dark'].includes(theme))theme='system';
 const initial={...defaultView(),cameras:[...app.selected],order:[...app.order],...legacy,theme:legacy.theme||theme};
 try{await api('/api/preferences',{method:'PATCH',headers:{'If-None-Match':'*'},body:JSON.stringify(initial)});return initial}
 catch(error){if((error as {status?:number}).status!==412)throw error;return api('/api/preferences')}
}
async function boot(){
 forbidPolling();
 playbackClock.stop();
 $('app').hidden=true;
 $('login').hidden=true;
 const response=await fetch('/api/session');
 if(response.status===401){
  const methods=await api<{local:boolean;oidc:boolean}>('/auth/methods');
  // The server answers again: no further automatic attempt is needed.
  bootRetry.stop();bootRetry.succeeded();
  rememberReturnPage();
  o.loginForm.hidden=!methods.local;$('oidc-login').hidden=!methods.oidc;
  $('login-divider').hidden=!(methods.local&&methods.oidc);
  $('boot-error').hidden=true;$('login').hidden=false;
  // Focus synchronously after revealing the form. Native autofocus on a hidden
  // input can run later in WebKit and steal focus from password entry.
  if(methods.local)o.loginForm.querySelector<HTMLInputElement>('[name=username]')!.focus();
  return;
 }
 if(!response.ok)throw new Error(`Sitzung konnte nicht geladen werden (${response.status})`);
 app.session=await response.json();
 $('password-button').hidden=false;
 $('password-button').textContent='Mein Konto';
 o.accountMenu.open=false;
 // Account, session and administration pages load as a separate chunk after sign-in;
 // it registers its pages before navigation starts. Nothing here depends on the other
 // answers, so all three are fetched at once.
 const [{initManagement},cameraRequest,preferences]=await Promise.all([
  import('./management'),api<Camera[]>('/api/cameras'),api<unknown>('/api/preferences')
 ]);
 if(!managementInitialized){
  initManagement({api,getSession:()=>app.session,getCameras:()=>app.cameras,getCursor:()=>app.cursor,notify,storageLimitChanged:()=>refreshStorageAlert(),
   camerasChanged:async()=>{await refreshCameras();await loadDay()}});
  managementInitialized=true
 }
 $('user-name').textContent=app.session.name;
 $('avatar').dataset.initials=app.session.name.slice(0,2).toUpperCase();
 document.querySelector('#account-menu summary')!.setAttribute('aria-label','Konto: '+app.session.name);
 document.querySelector('#account-menu summary')!.setAttribute('title',app.session.name);
 $('settings-button').hidden=app.session.role!=='admin';
 $('rescan').hidden=app.session.role!=='admin';
 dateInput.value=berlinDate(new Date());
 await refreshCameras(Promise.resolve(cameraRequest));
 // The previous visit stays the reference for this whole visit; leaving the page records the new one.
 const visitKey='cctv-last-visit:'+app.session.preferenceKey;
 try{app.lastVisit=Number(localStorage.getItem(visitKey))||0}catch{}
 const noteVisit=()=>{try{localStorage.setItem(visitKey,String(Math.floor(Date.now()/1000)))}catch{}};
 addEventListener('pagehide',noteVisit);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)noteVisit()});
 const remote=preferences??await importLegacyView();
 const saved=validView(remote,app.cameras.map(c=>c.id));
 for(const id of ['layout','quality','speed'] as const)$<HTMLSelectElement>(id).value=saved[id]||defaultView()[id];

 delete state.hotspot;
 Object.assign(state,defaultView(),saved);
 state.theme=saved.theme||'system';
 window.dispatchEvent(new CustomEvent('themecommit',{detail:state.theme}));
 app.hotspot=saved.hotspot;
 // Cameras the saved order does not know yet are new and start selected.
 const unknown=saved.order?app.cameras.filter(c=>!saved.order!.includes(c.id)).map(c=>c.id):[];
 if(saved.cameras)app.selected=new Set([...saved.cameras,...unknown]);
 if(saved.order)app.order=[...saved.order,...app.order.filter(id=>!saved.order!.includes(id))];
 for(const id of ['preload','aspect'] as const)$<HTMLSelectElement>(id).value=state[id];
 $<HTMLInputElement>('grid-columns').value=String(state.columns);
 $<HTMLInputElement>('grid-rows').value=String(state.rows);
 $<HTMLInputElement>('auto-hotspot').checked=state.autoHotspot;
 o.applyPreferences();
 o.setTimelineHeight(state.timelineHeight);
 o.renderCameras();
 await loadDay();
 const initialSnapshot=preferenceSnapshot();
 // Remember the server's known cameras so the next edit also saves newly
 // discovered cameras and their order. Otherwise a deselected new camera
 // would be mistaken for a new addition again after every reload.
 const known={...initialSnapshot,cameras:saved.cameras??initialSnapshot.cameras,order:saved.order??initialSnapshot.order};
 app.preferenceWriter=new PreferenceWriter(
  known,changes=>api('/api/preferences',{method:'PATCH',body:JSON.stringify(changes),keepalive:true}),preferenceStatus
 );
 try{localStorage.setItem('cctv-view:'+app.session.preferenceKey,JSON.stringify(preferenceSnapshot()))}catch{}
 // The pointer hint below the timeline is shown until it has been used once; later visits omit it.
 const hintKey='cctv-timeline-hint';
 try{if(localStorage.getItem(hintKey)==='known')document.documentElement.classList.add('timeline-hint-known')}catch{}
 const noteTimelineUse=()=>{try{localStorage.setItem(hintKey,'known')}catch{}};
 app.refreshRange=attachTimelineControls(canvas,{
  bounds,track:timelineTrack,preview:timelinePreview,seekStep:()=>state.seekStep,
  seek:time=>{noteTimelineUse();seek(time)},
  zoom:(factor,anchor)=>{noteTimelineUse();zoom(factor,anchor)},
  pan:showRange
 });
 $('boot-error').hidden=true;
 bootRetry.stop();bootRetry.succeeded();
 restoreReturnPage();
 $('app').hidden=false;
 startNavigation(()=>app.session.role==='admin',pause);
 allowPolling();
}
function showBootError(error:unknown){
 $('boot-error-message').textContent=(error as Error).message||'Unbekannter Fehler';
 $('boot-error').hidden=false;
 bootRetry.start()
}
// A shortcut such as /#live must survive the sign-in. Local sign-in reloads the same address;
// single sign-on returns to "/", so the page remembers its target for this tab.
const returnPageKey='cctv-return-page';
function rememberReturnPage(){
 const target=location.hash.slice(1);
 try{if(target)sessionStorage.setItem(returnPageKey,target)}catch{}
}
function restoreReturnPage(){
 let target:string|null=null;
 try{target=sessionStorage.getItem(returnPageKey);sessionStorage.removeItem(returnPageKey)}catch{}
 // Navigation accepts only registered pages; the pattern keeps anything else out of the address.
 if(target&&!location.hash.slice(1)&&/^[a-z0-9/-]{1,64}$/.test(target))history.replaceState(history.state,'','#'+target);
}
async function runBoot(){
 const button=$<HTMLButtonElement>('boot-retry');
 button.disabled=true;
 if(!$('boot-error').hidden)$('boot-error-message').textContent='Verbindung wird hergestellt …';
 try{
  await boot()
 }catch(error){
  showBootError(error)
 }finally{
  button.disabled=false
 }
}
const bootAttemptsKey='cctv-boot-attempts';
const bootRetry=createBootRetry({
 check:async()=>(await fetch('/auth/methods',{cache:'no-store',credentials:'same-origin'})).ok,
 reload:()=>location.reload(),
 status:text=>{const status=$('boot-retry-status');if(status.textContent!==text)status.textContent=text},
 hidden:()=>document.hidden,
 attempts:{
  read:()=>{try{return Number(sessionStorage.getItem(bootAttemptsKey))||0}catch{return 0}},
  write:value=>{try{if(value)sessionStorage.setItem(bootAttemptsKey,String(value));else sessionStorage.removeItem(bootAttemptsKey)}catch{}}
 }
});
/** Signs in or loads the app, and tries again by itself while the server is away. */
export function startApp(options:BootOptions){
 o=options;
 addEventListener('online',()=>bootRetry.now());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)bootRetry.now()});
 $('boot-retry').addEventListener('click',()=>void runBoot());
 void runBoot();
}
