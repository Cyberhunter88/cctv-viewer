import {registerPage,goBack,formGuard} from './navigation';
import {liveKeys} from './live-source';
import {liveShareHTML,sourceNames} from './live-admin-template';
interface Share{
 enabled:boolean;username:string;password:string;hasPassword:boolean;
 address:string;listening:boolean;serverUrl:string;secure?:boolean;
}
interface Context{
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;
 cameras:()=>{id:string;name:string;viewMode?:string}[];
 notify:(message:string)=>void;
 /** Runs one request at a time with all live settings disabled meanwhile. */
 action:(fn:()=>Promise<void>,errorID?:string)=>Promise<void>;
 busy:()=>boolean;
}
/** Settings page that shares live streams with Home Assistant. connect() follows once root is in the document. */
export function initLiveShare(c:Context){
 const root=document.createElement('section');
 root.className='content-page settings-page';
 root.id='live-share-page';
 root.innerHTML=liveShareHTML;
 return {root,connect:()=>connectLiveShare(root,c)};
}
function connectLiveShare(root:HTMLElement,c:Context){
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
 const input=(id:string)=>$<HTMLInputElement>(id);
 const shareForm=$<HTMLFormElement>('live-share-form'),picker=$<HTMLSelectElement>('live-admin-camera');
 const shareGuard=formGuard(shareForm);
 function showShare(value:Share){
  input('live-share-enabled').checked=value.enabled;
  input('live-share-reset').checked=false;
  input('live-share-server-url').value=value.serverUrl||'';
  shareSecure=value.secure===true;
  const state=value.enabled?(value.listening?'Freigabe aktiv':'Listener nicht verfügbar'):'Freigabe deaktiviert';
  const transport=shareSecure?'verschlüsselt (RTSPS)':'unverschlüsselt (RTSP)';
  $('live-share-status').textContent=`Benutzer: ${value.username} · ${state} · Listener: ${value.address} · ${transport}`;
  $('live-share-secret').hidden=!value.password;
  $('live-share-password').textContent=value.password||'';
  shareGuard.clean();
  renderShareURLs()
 }
 let shareSources:{sources:Record<string,string>}|undefined,shareSecure=false;
 function renderShareURLs(){
  const id=picker.value,container=$('live-share-urls');
  container.replaceChildren();
  if(!id||!shareSources)return;
  const zoom=c.cameras().find(camera=>camera.id===id)?.viewMode==='dual';
  const base=input('live-share-server-url').value.trim().replace(/\/$/,'')||(shareSecure?'rtsps':'rtsp')+'://<viewer-im-heimnetz>:8554';
  for(const key of liveKeys)if(shareSources.sources[key]&&(!key.startsWith('zoom')||zoom)){
   const view=key.startsWith('zoom')?'zoom':'wide',quality=key==='high'||key==='zoomHigh'?'high':'fast';
   const row=document.createElement('div');
   row.className='share-url-row';
   const code=document.createElement('code');
   code.textContent=`${base}/live/${encodeURIComponent(id)}/${view}/${quality}`;
   const copy=document.createElement('button');
   copy.type='button';
   copy.className='button secondary';
   copy.textContent='Kopieren';
   copy.setAttribute('aria-label',sourceNames[key]+' Adresse kopieren');
   copy.onclick=()=>void navigator.clipboard.writeText(code.textContent||'').then(
    ()=>c.notify('Adresse kopiert.'),()=>c.notify('Kopieren nicht möglich. Adresse bitte markieren.')
   );
   row.append(code,copy);
   container.append(row)
  }
  if(!container.childElementCount)container.textContent='Noch keine Livequellen eingerichtet.';
 }
 async function urls(){
  const id=picker.value,container=$('live-share-urls');shareSources=undefined;container.replaceChildren();if(!id)return;
  try{const config=await c.api<{sources:Record<string,string>}>('/api/cameras/'+encodeURIComponent(id)+'/live');if(picker.value!==id)return;
   shareSources=config;renderShareURLs();
  }catch(error){$('live-share-error').textContent=(error as Error).message}
 }
 input('live-share-server-url').addEventListener('input',renderShareURLs);
 $('live-share-back').onclick=goBack;
 picker.onchange=()=>void urls();
 shareForm.onsubmit=event=>{
  event.preventDefault();
  void c.action(async()=>{
   const wanted={
    enabled:input('live-share-enabled').checked,resetPassword:input('live-share-reset').checked,
    serverUrl:input('live-share-server-url').value.trim()
   };
   showShare(await c.api<Share>('/api/admin/live-share',{method:'PUT',body:JSON.stringify(wanted)}));
   c.notify('Streamfreigabe gespeichert.')
  },'live-share-error')
 };
 $('live-share-discard').onclick=()=>{if(shareGuard.leave())void c.action(async()=>showShare(await c.api<Share>('/api/admin/live-share')),'live-share-error')};
 shareGuard.clean();
 registerPage('admin/live-share',{element:root,title:'Streamfreigabe',admin:true,enter:async()=>{
  picker.replaceChildren(...c.cameras().map(camera=>new Option(camera.name,camera.id)));
  $('live-share-error').textContent='';
  await c.action(async()=>{
   showShare(await c.api<Share>('/api/admin/live-share'));
   await urls()
  },'live-share-error')
 },leave:()=>{
  if(c.busy()||!shareGuard.leave())return false;
  $('live-share-secret').hidden=true;
  $('live-share-password').textContent='';
  return true
 }});
}
