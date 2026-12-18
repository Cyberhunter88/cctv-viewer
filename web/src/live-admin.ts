import {confirmAction} from './confirm-dialog';
import {formGuard,currentPage} from './navigation';
import {liveKeys,importLiveURL} from './live-source';
import {liveFormHTML,sourceNames} from './live-admin-template';
import {initLiveShare} from './live-share';
type Camera={id:string;name:string;viewMode?:string};
interface LiveConfig{
 enabled:boolean;username:string;hasPassword:boolean;sources:Record<string,string>;shared:boolean;
 preload?:Record<string,string>;skipTLSVerify?:Record<string,boolean>;
}
interface Context{
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;cameras:()=>Camera[];viewMode:(id:string)=>string;
 notify:(message:string)=>void;changed:()=>void;
}
interface LiveStream{codec_type:string;codec_name:string;width?:number;height?:number}
interface LiveTest{ok:boolean;message?:string;codecs?:{streams:LiveStream[]}}
export function initLiveAdmin(c:Context){
 const root=document.createElement('section');
 root.id='live-admin';
 root.className='live-editor';
 root.hidden=true;
 root.innerHTML=liveFormHTML();
 const share=initLiveShare({...c,action,busy:()=>busy});
 document.querySelector('.workspace')!.append(root,share.root);
 share.connect();
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
 const input=(id:string)=>$<HTMLInputElement>(id);
 const form=$<HTMLFormElement>('live-camera-form'),guard=formGuard(form);
 let current='',loading=0,loaded=false,busy=false,timer:ReturnType<typeof setTimeout>|undefined;
 function showSources(){
  const zoom=c.viewMode(current)==='dual';
  for(const key of ['zoomFast','zoomHigh'])root.querySelector<HTMLElement>(`[data-source="${key}"]`)!.hidden=!zoom
 }
 function types(){
  for(const key of liveKeys){
   const value=input('live-'+key).value;
   $('live-type-'+key).textContent=value.startsWith('https:')?'HTTPS · FLV':value?'RTSP':'Nicht eingerichtet';
   input('live-tls-'+key).disabled=busy||!value.startsWith('https:')
  }
 }
 /** Configured sources and unusual settings are open, everything else stays folded away. */
 function unfold(){
  for(const key of liveKeys){
   const card=root.querySelector<HTMLDetailsElement>(`[data-source="${key}"]`)!;
   card.open=key==='fast'||!!input('live-'+key).value;
   card.querySelector<HTMLDetailsElement>('details')!.open=input('live-tls-'+key).checked||$<HTMLSelectElement>('live-preload-'+key).value==='always'
  }
 }
 // The browser cannot point at an invalid address inside a closed section.
 form.addEventListener('invalid',event=>{(event.target as HTMLElement).closest<HTMLDetailsElement>('.live-source-card')?.setAttribute('open','')},true);
 function importURL(key:string){
  const field=input('live-'+key);if(!field.value)return;
  try{
   const imported=importLiveURL(field.value);
   if(imported.username==null&&imported.password==null){types();return}
   const username=input('live-username'),password=input('live-password');
   const differs=(field:HTMLInputElement,value?:string|null)=>!!field.value&&!!value&&field.value!==value;
   const conflict=differs(username,imported.username)||differs(password,imported.password);
   if(!conflict||confirm('Die Adresse enthält abweichende Zugangsdaten. Diese für alle Quellen der Kamera übernehmen?')){
    if(imported.username)username.value=imported.username;
    if(imported.password)password.value=imported.password;
    c.notify('Zugangsdaten aus der Adresse übernommen. Zum Übernehmen speichern.');
   }else c.notify('Vorhandene Zugangsdaten beibehalten.');
   field.value=imported.url;types();form.dispatchEvent(new Event('input',{bubbles:true}));
  }catch{$('live-admin-error').textContent='Die Streamadresse ist ungültig.'}
 }
 for(const key of liveKeys)input('live-'+key).addEventListener('change',()=>importURL(key));
 function payload(){
  for(const key of liveKeys)importURL(key);
  const password=input('live-password').value;
  return {enabled:input('live-enabled').checked,username:input('live-username').value,...(password?{password}:{}),
   clearPassword:input('live-clear-password').checked,shared:input('live-shared').checked,
   sources:Object.fromEntries(liveKeys.map(key=>[key,input('live-'+key).value.trim()])),
   preload:Object.fromEntries(liveKeys.map(key=>[key,$<HTMLSelectElement>('live-preload-'+key).value])),
   skipTLSVerify:Object.fromEntries(liveKeys.map(key=>[key,input('live-tls-'+key).checked]))};
 }
 const states:Record<string,string>={
  disconnected:'Nicht verbunden',connecting:'Verbindet …',ready:'Bereit',idle:'Nachlauf',active:'In Verwendung',
  error:'Verbindung fehlgeschlagen · neuer Versuch folgt'
 };
 async function poll(){
  clearTimeout(timer);
  if(root.hidden||!current||!currentPage().startsWith('admin/cameras')||document.hidden)return;
  const id=current;
  try{
   const status=await c.api<Record<string,string>>('/api/cameras/'+encodeURIComponent(id)+'/live/status');
   if(id!==current)return;
   for(const key of liveKeys)$('live-status-'+key).textContent=states[status[key]]||'Nicht verbunden'
  }catch{/* Configuration and playback remain available if a status refresh fails. */}
  if(!root.hidden&&currentPage().startsWith('admin/cameras')&&!document.hidden)timer=setTimeout(()=>void poll(),3000);
 }
 async function load(id:string,force=false){
  if(id===current&&loaded&&!force){if(!root.hidden)void poll();return}
  const generation=++loading;
  loaded=false;
  current=id;
  showSources();
  $('live-load-retry').hidden=true;
  form.hidden=true;
  $('live-admin-empty').hidden=!!id;
  $('live-admin-error').textContent='';
  $('live-test-result').hidden=true;
  if(!id){loaded=true;guard.clean();return}
  root.setAttribute('aria-busy','true');
  try{
   const config=await c.api<LiveConfig>('/api/cameras/'+encodeURIComponent(id)+'/live');
   if(generation!==loading)return;
   input('live-enabled').checked=config.enabled;
   input('live-username').value=config.username;
   input('live-password').value='';
   input('live-clear-password').checked=false;
   input('live-shared').checked=config.shared;
   for(const key of liveKeys){
    input('live-'+key).value=config.sources[key]||'';
    $<HTMLSelectElement>('live-preload-'+key).value=config.preload?.[key]||'idle';
    input('live-tls-'+key).checked=config.skipTLSVerify?.[key]||false
   }
   $('live-password-state').textContent=config.hasPassword?'Passwort gespeichert. Leer lassen, um es beizubehalten.':'Noch kein Passwort gespeichert.';
   types();
   unfold();
   guard.clean();
   form.hidden=false;
   loaded=true;
  }catch(error){if(generation===loading){$('live-admin-error').textContent=(error as Error).message;$('live-load-retry').hidden=false}}
  finally{if(generation===loading){root.removeAttribute('aria-busy');if(!root.hidden)void poll()}}
 }
 async function action(fn:()=>Promise<void>,errorID='live-admin-error'){
  if(busy||root.hasAttribute('aria-busy'))return;
  busy=true;
  type Control=HTMLInputElement|HTMLSelectElement|HTMLButtonElement;
  const controls=[root,share.root].flatMap(part=>[...part.querySelectorAll<Control>('input,select,button')]);
  const disabled=controls.map(control=>control.disabled);
  controls.forEach(control=>control.disabled=true);
  try{$(errorID).textContent='';await fn()}catch(error){$(errorID).textContent=(error as Error).message}
  finally{controls.forEach((control,i)=>control.disabled=disabled[i]);busy=false;types()}
 }
 form.onsubmit=event=>{
  event.preventDefault();
  void action(async()=>{
   await c.api('/api/cameras/'+encodeURIComponent(current)+'/live',{method:'PUT',body:JSON.stringify(payload())});
   guard.clean();
   await load(current,true);
   c.changed();
   c.notify('Liveeinstellungen gespeichert.')
  })
 };
 $('live-load-retry').onclick=()=>void load(current,true);
 $('live-discard').onclick=()=>{if(guard.leave())void load(current,true)};
 $('live-test').onclick=()=>void action(async()=>{
  const result=await c.api<Record<string,LiveTest>>('/api/cameras/'+encodeURIComponent(current)+'/live/test',{
   method:'POST',body:JSON.stringify(payload())
  });
  $('live-test-result').hidden=false;
  const size=(stream:LiveStream)=>stream.width?` ${stream.width}×${stream.height}`:'';
  const codec=(stream:LiveStream)=>`${stream.codec_type==='audio'?'Ton':'Bild'} ${stream.codec_name.toUpperCase()}${size(stream)}`;
  const rows=Object.entries(result).map(([key,value])=>{
   const row=document.createElement('li'),name=document.createElement('strong');
   row.className=value.ok?'is-ok':'is-bad';
   name.textContent=sourceNames[key as keyof typeof sourceNames]||key;
   const connected=()=>['Verbunden',...(value.codecs?.streams||[]).map(codec)].join(' · ');
   row.append(name,' '+(value.ok?connected():value.message||'Verbindung fehlgeschlagen'));
   return row
  });
  if(!rows.length){const row=document.createElement('li');row.textContent='Noch keine Streamadresse eingetragen.';rows.push(row)}
  $('live-test-result').replaceChildren(...rows);
 });
 $('live-remove').onclick=async()=>{
  if(!await confirmAction({
   title:'Livekonfiguration entfernen',confirm:'Livekonfiguration entfernen',danger:true,
   message:'Die Livequellen und die gespeicherten Kamerazugangsdaten dieser Kamera werden entfernt.'
  }))return;
  void action(async()=>{
   await c.api('/api/cameras/'+encodeURIComponent(current)+'/live',{method:'DELETE'});
   guard.clean();
   await load(current,true);
   c.changed()
  })
 };
 guard.clean();
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else if(!root.hidden)void poll()});
 document.addEventListener('pagechange',()=>{if(!currentPage().startsWith('admin/cameras'))clearTimeout(timer)});
 return {root,load,leave:()=>!busy&&!root.hasAttribute('aria-busy')&&guard.leave(),show(){
  showSources();
  root.hidden=false;
  void poll()
 },hide(){
  root.hidden=true;
  clearTimeout(timer)
 },dirty:()=>form.dataset.dirty==='true',busy:()=>busy,clean:()=>guard.clean()};
}
