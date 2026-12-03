import type {Camera,ViewDetection} from './types';
import type {CameraEditorCamera} from './camera-editor';
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
interface CameraFormOptions {
 form:HTMLFormElement;
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;
 notify:(message:string)=>void;
 saving:()=>boolean;setSaving:(saving:boolean)=>void;
 input:()=>CameraEditorCamera;
 renderList:()=>void;
 saved:(camera:Camera)=>Promise<void>;
}

/** Saving a camera and checking which files its settings would match. */
export function initCameraForm(o:CameraFormOptions){
 o.form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(o.saving())return;
  o.setSaving(true);
  const submit=o.form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  submit.disabled=true;
  o.renderList();
  const controls=[...o.form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('input,select,button'),...['close-dialog','new-camera','batch-open'].map(id=>$<HTMLButtonElement>(id))];
  const disabled=controls.map(c=>c.disabled);
  const payload=o.input();
  controls.forEach(c=>c.disabled=true);
  try{
   $('camera-error').textContent='';
   const saved=await o.api<Camera&{detection?:ViewDetection}>('/api/cameras',{method:'POST',body:JSON.stringify(payload)});
   // The POST committed successfully even if refreshing recordings subsequently fails.
   (o.form.elements.namedItem('id') as HTMLInputElement).value=saved.id;
   await o.saved(saved);
   o.notify(saved.detection?`Kamera gespeichert. ${saved.detection.message}`:'Kamera gespeichert. Aufnahmen werden eingelesen.');
  }catch(e){$('camera-error').textContent=(e as Error).message}
  finally{controls.forEach((c,i)=>c.disabled=disabled[i]);o.setSaving(false);submit.disabled=false;o.renderList()}
 });
 $('preview').addEventListener('click',async()=>{
  try{
   const result=await o.api<{examples:{file:string;time?:string;error?:string;view?:string}[];limited:boolean;detection?:ViewDetection;wideMarker:string;zoomMarker:string}>('/api/cameras/preview',{method:'POST',body:JSON.stringify(o.input())});
   $('preview-result').hidden=false;
   const status=result.detection?`${result.detection.message}\nKennungen: Weitwinkel ${result.wideMarker}, Zoom ${result.zoomMarker}\n\n`:'';
   $('preview-result').textContent=status+(result.examples.length?result.examples.map(v=>`${v.file}${v.view?" · "+({wide:"Weitwinkel",zoom:"Zoom",unknown:"Kennung unklar"}[v.view]||v.view):""}\n→ ${v.error||v.time}`).join('\n\n'):'Keine passenden Videodateien gefunden.');
   if(result.limited)$('preview-result').textContent+='\nSuche auf 10.000 Einträge begrenzt.'
  }catch(e){
   $('camera-error').textContent=(e as Error).message
  }
 });
}
