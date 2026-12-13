import {createFolderBrowser,folderName} from './folder-browser';
import {navigate,registerPage} from './navigation';
import type {Camera,ViewDetection} from './types';
interface Context {
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;notify:(message:string)=>void;cameras:()=>Camera[];date:()=>string;
 cameraInput:()=>{viewMode?:string;indexingMode?:string;timezone:string};
 /** The page was opened from a new camera whose values apply to every folder. */
 fromForm:()=>boolean;discardCamera:()=>boolean;closeForm:()=>void;
 refreshCameras:()=>Promise<void>;loadDay:()=>Promise<void>;
}
// Adds several camera folders at once; they share the settings of the open camera form.
export function initCameraBatch(c:Context){
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
 function element<K extends keyof HTMLElementTagNameMap>(tag:K,className='',text=''):HTMLElementTagNameMap[K]{const e=document.createElement(tag);e.className=className;e.textContent=text;return e}
 const on=(id:string,fn:()=>void|Promise<void>)=>$(id).addEventListener('click',()=>{Promise.resolve(fn()).catch(e=>c.notify(e.message))});
 const batchSelection=new Map<string,string>();
 function renderBatchSelection(){
  $('batch-dialog').dataset.dirty=String(batchSelection.size>0);
  const root=$('batch-selected');
  root.replaceChildren();
  for(const [folder,name] of batchSelection){
   const row=element('div','batch-row'),input=element('input');
   row.append(element('span','',folder));
   input.value=name;
   input.maxLength=100;
   input.setAttribute('aria-label','Anzeigename für '+folder);
   input.oninput=()=>batchSelection.set(folder,input.value);
   const remove=element('button','text-button','Entfernen');
   remove.type='button';
   remove.onclick=()=>{
    batchSelection.delete(folder);
    renderBatchSelection();
    void browser.reload()
   };
   row.append(input,remove);
   root.append(row)
  }
  $<HTMLButtonElement>('batch-save').disabled=batchSelection.size===0
 }
 const browser=createFolderBrowser({root:$('batch-browser'),api:c.api,control:path=>{
  const check=element('input');
  check.type='checkbox';
  check.checked=batchSelection.has(path);
  check.disabled=c.cameras().some(camera=>camera.folder===path);
  check.setAttribute('aria-label','Kameraordner '+path+' auswählen');
  check.onchange=()=>{
   if(check.checked)batchSelection.set(path,folderName(path));else batchSelection.delete(path);
   renderBatchSelection()
  };
  return {before:check,note:check.disabled?'Bereits eingerichtet':''}
 }});
 function describeSettings(){
  const value=c.cameraInput();
  $('batch-settings').textContent=`Für alle gilt: ${value.viewMode==='dual'?'Weitwinkel + Zoom':'eine Ansicht'} · ${value.indexingMode==='full'?'gesamter Ordner':'Ordner nach Datum'} · ${value.timezone}. `+(c.fromForm()?'Die Angaben stammen aus der neuen Kamera.':'Für andere Angaben zuerst „Kamera hinzufügen“ öffnen und dort „Für mehrere Ordner verwenden“ wählen.')
 }
 let batchSaving=false;
 registerPage('admin/cameras/batch',{element:$('batch-dialog'),title:'Mehrere Kameras hinzufügen',admin:true,enter:async()=>{
  batchSelection.clear();
  $('batch-error').textContent='';
  renderBatchSelection();
  describeSettings();
  await browser.open()
 },back:()=>leaveBatch(),leave:next=>{
  if(batchSaving)return false;
  if(batchSelection.size&&!confirm('Ausgewählte Kameraordner verwerfen?'))return false;
  if(next!=='admin/cameras/edit'){
   if(!c.discardCamera())return false;
   c.closeForm()
  }
  browser.cancel();
  batchSelection.clear();
  $('batch-dialog').dataset.dirty='false';
  return true
 }});
 const leaveBatch=()=>navigate(c.fromForm()?'admin/cameras/edit':'admin/cameras');
 on('batch-open',()=>navigate('admin/cameras/batch'));
 on('batch-from-form',()=>navigate('admin/cameras/batch'));
 on('batch-close',leaveBatch);
 on('batch-save',async()=>{
  if(batchSaving)return;
  batchSaving=true;
  const button=$<HTMLButtonElement>('batch-save');
  button.disabled=true;
  try{
   const settings=c.cameraInput();
   const added=await c.api<(Camera&{detection?:ViewDetection})[]>('/api/cameras/batch',{method:'POST',body:JSON.stringify({date:c.date(),cameras:[...batchSelection].map(([folder,name])=>({...settings,id:'',folder,name}))})});
   batchSelection.clear();
   $('batch-dialog').dataset.dirty='false';
   batchSaving=false;
   c.closeForm();
   navigate('recordings');
   await c.refreshCameras();
   await c.loadDay();
   const dual=added.filter(c=>c.viewMode==='dual').length,swapped=added.filter(c=>c.detection?.status==='swapped').length,unclear=added.filter(c=>c.detection?.status==='unclear').length;
   c.notify(dual?`Kameras hinzugefügt. ${swapped} Zuordnungen korrigiert${unclear?`, ${unclear} nicht sicher bestimmbar`:''}.`:'Kameras hinzugefügt. Bis zu drei Kameras werden gleichzeitig indexiert.')
  }catch(e){
   $('batch-error').textContent=(e as Error).message
  }finally{
   batchSaving=false;
   button.disabled=false
  }
 });
}
