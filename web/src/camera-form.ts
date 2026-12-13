import type {Camera,ViewDetection} from './types';
import type {CameraEditorCamera} from './camera-editor';
import {createFolderBrowser,folderName} from './folder-browser';
import {createLatestRequest} from './latest-request';
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
function element<K extends keyof HTMLElementTagNameMap>(tag:K,className='',text=''):HTMLElementTagNameMap[K]{const e=document.createElement(tag);e.className=className;e.textContent=text;return e}
interface CameraFormOptions {
 form:HTMLFormElement;
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;
 notify:(message:string,action?:{label:string;run:()=>void})=>void;
 setSaving:(saving:boolean)=>void;saving:()=>boolean;
 input:()=>CameraEditorCamera;
 saved:(camera:Camera)=>Promise<void>;
 showLive:()=>void;
}
interface Preview {examples:{file:string;time?:string;error?:string;view?:string}[];limited:boolean;detection?:ViewDetection;wideMarker:string;zoomMarker:string}
// Changing one of these decides which files belong to the camera.
const detectionFields=new Set(['folder','viewMode','wideMarker','zoomMarker','format','indexingMode','directoryPattern','pattern','timezone','offset']);
const views:Record<string,string>={wide:'Weitwinkel',zoom:'Zoom',unknown:'Kennung unklar'};

/** Choosing a folder, checking which files the settings match, and saving a camera. */
export function initCameraForm(o:CameraFormOptions){
 const field=(name:string)=>o.form.elements.namedItem(name) as HTMLInputElement;
 const result=$('preview-result'),latest=createLatestRequest();
 let suggestedName='';

 /** A new folder names the camera as long as nobody typed another name. */
 function suggestName(){
  const name=folderName(field('folder').value.trim());
  if(!field('name').value||field('name').value===suggestedName){field('name').value=name;suggestedName=name}
 }
 const browser=createFolderBrowser({root:$('folder-browser'),api:o.api,choose:path=>{
  field('folder').value=path;
  $('folder-browser').hidden=true;
  field('folder').dispatchEvent(new Event('change',{bubbles:true}));
  $('browse-folder').focus()
 }});
 function browse(focus:boolean){$('folder-browser').hidden=false;void browser.open(field('folder').value.trim(),focus)}
 $('browse-folder').addEventListener('click',()=>{if($('folder-browser').hidden)browse(true);else $('folder-browser').hidden=true});

 function stamp(time:string){
  try{return new Date(time).toLocaleString('de-DE',{dateStyle:'medium',timeStyle:'medium',timeZone:field('timezone').value})}catch{return time}
 }
 function showPreview(good:boolean,text:string,...details:HTMLElement[]){
  result.hidden=false;
  result.className='detection '+(good?'is-ok':'is-bad');
  result.replaceChildren(element('strong','',text),...details)
 }
 function renderPreview(data:Preview){
  const failed=data.examples.filter(example=>example.error).length,count=data.examples.length,unclear=data.detection?.status==='unclear';
  const details:HTMLElement[]=[];
  if(data.detection)details.push(element('p','',`${data.detection.message} Kennungen: Weitwinkel ${data.wideMarker}, Zoom ${data.zoomMarker}`));
  if(count){
   const block=element('details'),list=element('ul');
   block.open=failed>0;
   for(const example of data.examples){
    const item=element('li','',example.file+(example.view?' · '+(views[example.view]||example.view):''));
    item.append(element('span',example.error?'error':'muted',example.error||stamp(example.time||'')));
    list.append(item)
   }
   block.append(element('summary','','Beispieldateien'),list);
   details.push(block)
  }
  if(data.limited)details.push(element('small','','Suche auf 10.000 Einträge begrenzt.'));
  if(!count)showPreview(false,'Keine passenden Videodateien gefunden. Ist es der richtige Ordner?',...details);
  else if(failed)showPreview(false,`${failed} von ${count} Beispieldateien werden nicht erkannt.`,...details);
  else showPreview(!unclear,count===1?'Aufnahmen erkannt: 1 Beispieldatei geprüft.':`Aufnahmen erkannt: ${count} Beispieldateien geprüft.`,...details)
 }
 async function detect(){
  const request=latest.begin();
  if(!field('folder').value.trim()){result.hidden=true;return}
  result.hidden=false;result.className='detection';result.textContent='Aufnahmen werden geprüft …';
  const payload=o.input();
  try{
   const data=await o.api<Preview>('/api/cameras/preview',{method:'POST',signal:request.signal,body:JSON.stringify({...payload,name:payload.name||folderName(payload.folder)})});
   if(request.current())renderPreview(data)
  }catch(e){if(request.current())showPreview(false,(e as Error).message)}
 }
 o.form.addEventListener('change',event=>{
  const name=(event.target as HTMLInputElement).name;
  if(name==='folder')suggestName();
  if(detectionFields.has(name))void detect()
 });
 $('preview').addEventListener('click',()=>void detect());

 o.form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(o.saving())return;
  latest.cancel();
  o.setSaving(true);
  const controls=[...o.form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('input,select,button'),$<HTMLButtonElement>('close-dialog')];
  const disabled=controls.map(c=>c.disabled),payload=o.input();
  controls.forEach(c=>c.disabled=true);
  try{
   $('camera-error').textContent='';
   const saved=await o.api<Camera&{detection?:ViewDetection}>('/api/cameras',{method:'POST',body:JSON.stringify(payload)});
   // The POST committed successfully even if refreshing recordings subsequently fails.
   field('id').value=saved.id;
   await o.saved(saved);
   o.notify(saved.detection?`Kamera gespeichert. ${saved.detection.message}`:'Kamera gespeichert. Aufnahmen werden eingelesen.',payload.id?undefined:{label:'Livebild einrichten',run:o.showLive});
  }catch(e){$('camera-error').textContent=(e as Error).message}
  finally{controls.forEach((c,i)=>c.disabled=disabled[i]);o.setSaving(false)}
 });

 /** Clears everything that belongs to the previously opened camera; a new one starts with its folder. */
 return {opened(camera?:Camera){
  latest.cancel();
  browser.cancel();
  suggestedName='';
  result.hidden=true;
  $('folder-browser').hidden=true;
  if(!camera)browse(false)
 }};
}
