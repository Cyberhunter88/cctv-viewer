import type {Camera} from './types.ts';

type AlertCamera=Pick<Camera,'id'|'name'|'alert'|'lastRecording'>;

/** Short line beside the warning sign; names only while they stay readable. */
export function alertSummary(cameras:AlertCamera[]):string{
 return cameras.length===1?'1 Kamera prüfen: '+cameras[0].name:cameras.length+' Kameras prüfen';
}
export function alertDetail(camera:AlertCamera):string{
 if(camera.alert==='offline')return camera.name+': Aufnahmeordner nicht erreichbar';
 const last=new Date((camera.lastRecording||0)*1000).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'});
 return camera.name+': keine neue Aufnahme seit '+last+' Uhr';
}
/** Identifies a set of problems, so a dismissed warning returns when something changes. */
export function alertKey(cameras:AlertCamera[]):string{return JSON.stringify(cameras.map(c=>[c.id,c.alert]).sort())}

/** Warning above the recordings for cameras that are gone or stopped recording. */
export function initCameraAlerts(){
 const $=(id:string)=>document.getElementById(id)!;
 const box=$('camera-alerts'),stored='cctv-alerts-dismissed';
 let shown='',dismissed='';
 try{dismissed=sessionStorage.getItem(stored)||''}catch{}
 $('camera-alerts-close').addEventListener('click',()=>{
  dismissed=shown;box.hidden=true;
  try{sessionStorage.setItem(stored,dismissed)}catch{}
 });
 return (cameras:AlertCamera[])=>{
  const affected=cameras.filter(c=>c.alert),key=affected.length?alertKey(affected):'';
  // A solved problem may be reported again later.
  if(!key&&dismissed){dismissed='';try{sessionStorage.removeItem(stored)}catch{}}
  box.hidden=!key||key===dismissed;
  if(key!==shown)($('camera-alerts-details') as HTMLDetailsElement).open=false;
  shown=key;
  if(box.hidden)return;
  // Unchanged text is not written again; screen readers would repeat it.
  const summary=alertSummary(affected),details=affected.map(alertDetail);
  if($('camera-alerts-summary').textContent!==summary)$('camera-alerts-summary').textContent=summary;
  const list=$('camera-alerts-list');
  if([...list.children].map(item=>item.textContent).join('\n')!==details.join('\n'))list.replaceChildren(...details.map(text=>Object.assign(document.createElement('li'),{textContent:text})));
 };
}
