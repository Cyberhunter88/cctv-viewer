import {formatBytes,type StorageDisk} from './storage.ts';
import type {Camera} from './types.ts';

type AlertCamera=Pick<Camera,'id'|'name'|'alert'|'lastRecording'>;

/** Short line beside the warning sign; names only while they stay readable. */
export function alertSummary(cameras:AlertCamera[],disks:StorageDisk[]=[]):string{
 const storage=disks.length?'Aufnahmespeicher fast voll':'';
 if(!cameras.length)return storage;
 if(storage)return (cameras.length===1?'1 Kamera':cameras.length+' Kameras')+' prüfen · '+storage;
 return cameras.length===1?'1 Kamera prüfen: '+cameras[0].name:cameras.length+' Kameras prüfen';
}
const percent=new Intl.NumberFormat('de-DE',{maximumFractionDigits:1});
/** Free space of a disk that runs full; the cameras name it where there are several. */
export function diskDetail(disk:StorageDisk,cameras:AlertCamera[]):string{
 // Rounded down, so the value never reaches the limit it is below.
 const free=percent.format(Math.floor(disk.free/disk.total*1000)/10);
 const names=cameras.filter(c=>disk.cameras.includes(c.id)).map(c=>c.name);
 return `Aufnahmespeicher${names.length<cameras.length?' von '+names.join(', '):''}: noch ${formatBytes(disk.free)} von ${formatBytes(disk.total)} frei (${free} %). Die Grenze steht unter Einstellungen → Warnungen.`;
}
export function alertDetail(camera:AlertCamera):string{
 if(camera.alert==='offline')return camera.name+': Aufnahmeordner nicht erreichbar';
 const last=new Date((camera.lastRecording||0)*1000).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'});
 return camera.name+': keine neue Aufnahme seit '+last+' Uhr';
}
/** Identifies a set of problems, so a dismissed warning returns when something changes. */
export function alertKey(cameras:AlertCamera[],disks:StorageDisk[]=[]):string{return JSON.stringify([...cameras.map(c=>[c.id,c.alert]),...disks.map(d=>['',...d.cameras].sort())].sort())}

/** Warning above the recordings for cameras that are gone or stopped recording and for full disks. */
export function initCameraAlerts(){
 const $=(id:string)=>document.getElementById(id)!;
 const box=$('camera-alerts'),stored='cctv-alerts-dismissed';
 let shown='',dismissed='';
 try{dismissed=sessionStorage.getItem(stored)||''}catch{}
 $('camera-alerts-close').addEventListener('click',()=>{
  dismissed=shown;box.hidden=true;
  try{sessionStorage.setItem(stored,dismissed)}catch{}
 });
 return (cameras:AlertCamera[],disks:StorageDisk[]=[])=>{
  const affected=cameras.filter(c=>c.alert),key=affected.length||disks.length?alertKey(affected,disks):'';
  // A solved problem may be reported again later.
  if(!key&&dismissed){dismissed='';try{sessionStorage.removeItem(stored)}catch{}}
  box.hidden=!key||key===dismissed;
  if(key!==shown)($('camera-alerts-details') as HTMLDetailsElement).open=false;
  shown=key;
  if(box.hidden)return;
  // Unchanged text is not written again; screen readers would repeat it.
  const summary=alertSummary(affected,disks),details=[...affected.map(alertDetail),...disks.map(disk=>diskDetail(disk,cameras))];
  if($('camera-alerts-summary').textContent!==summary)$('camera-alerts-summary').textContent=summary;
  const list=$('camera-alerts-list');
  if([...list.children].map(item=>item.textContent).join('\n')!==details.join('\n'))list.replaceChildren(...details.map(text=>Object.assign(document.createElement('li'),{textContent:text})));
 };
}
