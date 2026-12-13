import {confirmAction} from './confirm-dialog';
import {moveCamera} from './view-state';
import {formatBytes,dailyAverage,diskText,type StorageOverview} from './storage';
import {createReorderToggle} from './chip-order';
import {popoverMenus} from './popover-menu';
import type {Camera,Scan} from './types';
interface Context {
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;notify:(message:string)=>void;cameras:()=>Camera[];order:()=>string[];setOrder:(order:string[])=>void;
 date:()=>string;setScan:(scan:Scan)=>void;
 open:(id:string,tab?:'recordings'|'live')=>void;toList:()=>void;editing:()=>Camera|undefined;
 renderCameras:()=>void;saveView:()=>Promise<void>;refreshCameras:()=>Promise<void>;loadDay:()=>Promise<void>;
}
// Camera administration list with scan history and the actions of one camera.
export function initCameraList(ctx:Context){
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
 function element<K extends keyof HTMLElementTagNameMap>(tag:K,className='',text=''):HTMLElementTagNameMap[K]{const e=document.createElement(tag);e.className=className;e.textContent=text;return e}
 const on=(id:string,fn:()=>void|Promise<void>)=>$(id).addEventListener('click',()=>{Promise.resolve(fn()).catch(e=>ctx.notify(e.message))});
 // The maintenance panel with storage overview and scan history is static markup in index.html.
 type ScanHistoryRow={cameraId:string;cameraName:string;date:string;manual:boolean;finished:number;state:string;inspected:number;added:number;changed:number;skipped:number;warnings:string[]};
 let storageRequest=0;
 async function loadStorage(){
  const own=++storageRequest,root=$('storage-list');
  let data:StorageOverview;
  try{data=await ctx.api<StorageOverview>('/api/admin/storage')}catch(error){if(own===storageRequest)root.textContent='Speicherbelegung nicht verfügbar: '+(error as Error).message;return}
  if(own!==storageRequest)return;
  root.replaceChildren();
  if(!data.cameras.length){root.textContent='Noch keine Kameras eingerichtet.';return}
  const date=(seconds:number)=>seconds?new Date(seconds*1000).toLocaleDateString('de-DE',{dateStyle:'medium',timeZone:'Europe/Berlin'}):'–';
  const table=element('table','storage-table'),head=element('thead'),body=element('tbody'),foot=element('tfoot');
  table.setAttribute('aria-labelledby','storage-title');
  const row=(cells:string[],tag:'td'|'th',first:'row'|'col')=>{
   const tr=element('tr');
   cells.forEach((text,i)=>{
    const cell=element(tag==='td'&&i===0?'th':tag,i?'numeric':'',text);
    if(cell.tagName==='TH')cell.setAttribute('scope',i===0&&tag==='td'?'row':first);
    tr.append(cell)
   });
   return tr
  };
  head.append(row(['Kamera','Videos','Belegt','Ø je Aufnahmetag','Älteste Aufnahme'],'th','col'));
  for(const camera of data.cameras)body.append(row([camera.name,camera.videos.toLocaleString('de-DE'),formatBytes(camera.bytes),formatBytes(dailyAverage(camera.days)),date(camera.oldest)],'td','row'));
  foot.append(row(['Gesamt',data.videos.toLocaleString('de-DE'),formatBytes(data.bytes),'',''],'td','row'));
  table.append(head,body,foot);
  root.append(table);
  // With several file systems each line names its cameras.
  for(const disk of data.disks??[]){
   const names=disk.cameras.map(id=>data.cameras.find(c=>c.id===id)?.name).filter(Boolean).join(', ');
   root.append(element('p','storage-disk',(data.disks!.length>1?names+': ':'')+diskText(disk)));
  }
 }
 async function loadScanHistory(){
  const rows=await ctx.api<ScanHistoryRow[]>('/api/index/history'),root=$('scan-history-list');root.replaceChildren();
  for(const row of rows){
   const item=element('div','scan-history-entry');
   const when=new Date(row.finished*1000).toLocaleString('de-DE');
   item.append(element('strong','',`${row.cameraName} · ${when} · ${row.state}`),element('span','',` ${row.inspected} geprüft · ${row.added} neu · ${row.changed} geändert · ${row.skipped} übersprungen`));
   for(const warning of row.warnings)item.append(element('p','warning',warning));
   if(row.manual&&['partial','failed','interrupted'].includes(row.state)){
    const retry=element('button','button secondary','Erneut scannen');
    retry.type='button';
    retry.onclick=async()=>{
     ctx.setScan(await ctx.api<Scan>('/api/scan',{method:'POST',body:JSON.stringify({camera:row.cameraId,date:row.date,all:true})}));
     ctx.notify('Scan erneut gestartet.')
    };
    item.append(retry);
   }
   root.append(item);
  }
  if(!rows.length)root.textContent='Noch keine abgeschlossene Indexierung.';
 }
 let cameraLiveCapabilities:Record<string,{enabled:boolean}>={};
 async function loadCameraLiveStatus(){
  try{
   const info=await ctx.api<{cameras:Record<string,{enabled:boolean}>}>('/api/live');
   cameraLiveCapabilities=info.cameras;
   renderCameraList()
  }catch{/* Recording configuration remains usable without live status. */}
 }
 const cameraSearch=$<HTMLInputElement>('camera-search'),list=$('camera-list');
 let sorting=false;
 const stamp=(seconds:number)=>new Date(seconds*1000).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'});
 const action=(className:string,text:string,run:()=>void|Promise<void>)=>{
  const b=element('button',className,text);
  b.type='button';
  b.onclick=()=>void Promise.resolve(run()).catch(e=>ctx.notify(e.message));
  return b
 };
 async function scan(camera:Camera){
  ctx.setScan(await ctx.api<Scan>('/api/scan',{method:'POST',body:JSON.stringify({date:ctx.date(),camera:camera.id,all:true})}));
  ctx.notify(`„${camera.name}“ wird eingelesen.`)
 }
 function move(source:string,target:string){
  ctx.setOrder(moveCamera(ctx.order(),source,target));
  ctx.renderCameras();
  renderCameraList();
  void ctx.saveView()
 }
 function cameraCard(c:Camera,index:number){
  const offline=c.sourceStatus==='offline',videos=c.indexedVideos||0,live=cameraLiveCapabilities[c.id];
  const entry=element('article','camera-entry'+(offline?' is-offline':''));
  const edit=action('camera-edit','',()=>ctx.open(c.id)),status=element('span','camera-status');
  edit.id='camera-edit-'+c.id;
  // Only a problem stands out; the normal state is quiet text.
  if(offline)status.append(element('span','camera-chip is-bad','Quelle offline'));
  else if(c.alert==='stale')status.append(element('span','camera-chip is-bad','Keine neuen Aufnahmen'));
  const facts=[`${videos.toLocaleString('de-DE')} ${videos===1?'Video':'Videos'}`];
  if(live)facts.push(live.enabled?'Livebild eingerichtet':'kein Livebild');
  status.append(element('span','camera-meta',facts.join(' · ')),element('span','camera-meta',c.lastRecording?'Letzte Aufnahme '+stamp(c.lastRecording):'Noch keine Aufnahme im Index'));
  edit.append(element('strong','camera-name',c.name),status);
  entry.append(edit);
  if(!sorting){
   const menu=element('details','popover-menu'),summary=element('summary','icon-button'),panel=element('div','popover-panel');
   summary.id='camera-menu-'+c.id;
   summary.setAttribute('aria-label','Aktionen · '+c.name);
   summary.title='Aktionen';
   summary.append($('selection-menu').querySelector('summary svg')!.cloneNode(true));
   for(const [text,run] of [['Bearbeiten',()=>ctx.open(c.id)],['Livebild einrichten',()=>ctx.open(c.id,'live')],['Jetzt einlesen',()=>scan(c)]] as const){
    const b=action('text-button',text,run);
    b.setAttribute('aria-label',text+' · '+c.name);
    panel.append(b)
   }
   menu.append(summary,panel);
   entry.append(menu);
   return entry
  }
  const order=ctx.order(),moves=element('div','camera-moves');
  for(const [delta,text,label] of [[-1,'↑','Nach oben verschieben'],[1,'↓','Nach unten verschieben']] as const){
   const b=action('icon-button',text,()=>{
    move(c.id,order[index+delta]);
    const next=$<HTMLButtonElement>(b.id);
    (next.disabled?$('camera-edit-'+c.id):next).focus({preventScroll:true})
   });
   b.id=`camera-move-${delta}-${c.id}`;
   b.setAttribute('aria-label',label+' · '+c.name);
   b.disabled=order[index+delta]===undefined;
   moves.append(b)
  }
  entry.append(moves);
  entry.draggable=true;
  entry.ondragstart=e=>e.dataTransfer?.setData('text/plain',c.id);
  entry.ondragover=e=>e.preventDefault();
  entry.ondrop=e=>{
   e.preventDefault();
   const source=e.dataTransfer?.getData('text/plain');
   if(source&&source!==c.id&&ctx.order().includes(source))move(source,c.id)
  };
  return entry
 }
 function renderCameraList(){
  const cameras=ctx.cameras(),offline=cameras.filter(c=>c.sourceStatus==='offline').length,query=cameraSearch.value.toLocaleLowerCase('de');
  $('camera-list-count').textContent=(cameras.length===1?'1 Kamera':`${cameras.length} Kameras`)+(offline?` · ${offline} offline`:'');
  $('camera-list-count').classList.toggle('error',offline>0);
  // Searching and sorting only help with several cameras.
  cameraSearch.hidden=cameras.length<5&&!query;
  reorder.hidden=cameras.length<2;
  list.classList.toggle('sorting',sorting);
  // Status updates render again; an open menu and the focus must survive that.
  const open=list.querySelector('details[open] > summary')?.id,focused=document.activeElement,label=focused?.getAttribute('aria-label'),focusedId=list.contains(focused)?focused!.id:'';
  const inMenu=!!open&&!!label&&!!focused?.closest('.popover-panel');
  list.replaceChildren();
  ctx.order().forEach((id,index)=>{
   const camera=cameras.find(c=>c.id===id);
   if(camera&&camera.name.toLocaleLowerCase('de').includes(query))list.append(cameraCard(camera,index))
  });
  if(!list.childElementCount)list.append(element('p','camera-empty',cameras.length?'Keine Kamera mit diesem Namen.':'Noch keine Kameras eingerichtet. Füge deine erste Aufnahmequelle hinzu.'));
  const menu=open?document.getElementById(open)?.parentElement as HTMLDetailsElement|null:null;
  if(menu){
   menu.open=true;
   if(inMenu)[...menu.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label)?.focus({preventScroll:true})
  }
  if(focusedId)document.getElementById(focusedId)?.focus({preventScroll:true})
 }
 const reorder=createReorderToggle('camera-reorder',()=>sorting,()=>{sorting=!sorting;renderCameraList()});
 $('scan-all-quick').after(reorder);
 cameraSearch.addEventListener('input',renderCameraList);
 popoverMenus(list);

 // Actions on the page of a saved camera.
 const current=()=>{const camera=ctx.editing();if(!camera)throw new Error('Zuerst die Kamera speichern.');return camera};
 on('camera-scan',()=>scan(current()));
 on('camera-cleanup',async()=>{
  const c=current(),preview=await ctx.api<{camera:string;count:number;digest:string}>('/api/index/cleanup?camera='+encodeURIComponent(c.id));
  if(!preview.count){ctx.notify('Keine fehlenden Indexeinträge.');return}
  if(!await confirmAction({title:'Fehlende Indexeinträge entfernen',message:`${preview.count} fehlende Indexeinträge von „${c.name}“ werden entfernt. Originalaufnahmen bleiben erhalten. Bitte vorher prüfen, ob die Quelle vollständig gemountet ist.`,confirm:'Einträge entfernen',danger:true}))return;
  const result=await ctx.api<{removed:number}>('/api/index/cleanup',{method:'POST',body:JSON.stringify({camera:c.id,digest:preview.digest})});
  ctx.notify(`${result.removed} Indexeinträge entfernt.`);
  await ctx.refreshCameras();
  await ctx.loadDay()
 });
 on('camera-remove',async()=>{
  const c=current();
  if(!await confirmAction({title:'Kamera entfernen',message:`Kamera „${c.name}“ wird aus dem Viewer entfernt. Die Originalaufnahmen bleiben erhalten.`,confirm:'Kamera entfernen',danger:true}))return;
  await ctx.api('/api/cameras/'+c.id,{method:'DELETE'});
  ctx.toList();
  await ctx.refreshCameras();
  await ctx.loadDay();
  ctx.notify(`„${c.name}“ wurde entfernt.`)
 });
 return {renderCameraList,loadScanHistory,loadCameraLiveStatus,loadStorage};
}
