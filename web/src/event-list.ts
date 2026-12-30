import {$,app} from './app-state';
import {dayEvents,type DayEvent,type EventOrder} from './day-events';
import {element} from './dom';
import {followAllFor} from './follow-camera';
import {ordered,visiblePageCapacity} from './grid-layout';
import {dayBeingRead,seek} from './playback-control';
import {createPreviewQueue} from './preview-queue';
import {durationLabel} from './search-range';
import {clock} from './timeline';

const STEP=50;
const stored=(key:string)=>{try{return localStorage.getItem(key)}catch{return null}};
const store=(key:string,value:string)=>{try{localStorage.setItem(key,value)}catch{}};

/**
 * Folded list of what the selected cameras recorded on the shown day. Rows and previews exist only
 * while it is open. Opening state and order stay in this browser.
 */
export function initEventList(renderCameras:()=>void){
 const box=$<HTMLDetailsElement>('day-events'),list=$('day-events-list'),more=$<HTMLButtonElement>('day-events-more');
 const order=$<HTMLSelectElement>('day-events-order'),empty=$('day-events-empty');
 const previews=createPreviewQueue();
 const rows=new Map<string,{item:HTMLElement;preview:HTMLImageElement;button:HTMLButtonElement;time:HTMLElement;name:HTMLElement;event:DayEvent}>();
 let events:DayEvent[]=[],shown=STEP,day=0;
 box.open=stored('cctv-events-open')==='1';
 order.value=stored('cctv-events-order')==='asc'?'asc':'desc';

 function open(event:DayEvent){
  const page=Math.floor(ordered().findIndex(c=>c.id===event.cameraId)/visiblePageCapacity());
  if(page>=0&&page!==app.page){app.page=page;renderCameras()}
  followAllFor(event.cameraId);
  seek(event.start);
  // The pictures lie above the list; from the play button the event starts with one more key press.
  scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});
  $('play').focus({preventScroll:true})
 }
 function createRow(event:DayEvent){
  const item=element('li'),button=element('button','search-result'),text=element('span','search-text');
  const preview=element('img','search-preview'),name=element('strong'),time=element('span');
  button.type='button';preview.alt='';
  previews.add(preview,'/api/recordings/'+encodeURIComponent(event.recordingId)+'/thumbnail');
  text.append(name,time);button.append(preview,text);item.append(button);
  const row={item,preview,button,time,name,event};
  button.onclick=()=>open(row.event);
  return row
 }
 /** Marks the events that contain the playback position. */
 function markPosition(){
  if(!box.open)return;
  for(const {button,event} of rows.values()){
   const current=event.start<=app.cursor&&app.cursor<event.end;
   if(current===button.hasAttribute('aria-current'))continue;
   if(current)button.setAttribute('aria-current','true');else button.removeAttribute('aria-current')
  }
 }
 function renderRows(){
  if(!box.open){for(const row of rows.values())previews.remove(row.preview);rows.clear();list.replaceChildren();return}
  const names=new Map(app.cameras.map(c=>[c.id,c.name])),keys=new Set<string>();
  const items=events.slice(0,shown).map(event=>{
   const key=event.recordingId+'/'+event.cameraId;keys.add(key);
   let row=rows.get(key);
   if(!row)rows.set(key,row=createRow(event));
   row.event=event;
   const name=names.get(event.cameraId)||'',until=event.end>=app.to?'24:00:00':clock(event.end);
   const time=`${clock(event.start)}–${until} Uhr · ${durationLabel(event.end-event.start)}`+(event.count>1?` · ${event.count}\u00a0Aufnahmen`:'');
   if(row.name.textContent!==name)row.name.textContent=name;
   if(row.time.textContent!==time)row.time.textContent=time;
   return row.item
  });
  for(const [key,row] of rows)if(!keys.has(key)){previews.remove(row.preview);rows.delete(key)}
  // A growing day only adds rows; moving the others would take the focus from them.
  if(items.length!==list.children.length||items.some((item,i)=>item!==list.children[i])){
   const focused=document.activeElement;
   list.replaceChildren(...items);
   if(focused instanceof HTMLElement&&focused!==document.activeElement&&list.contains(focused))focused.focus({preventScroll:true})
  }
  more.hidden=events.length<=shown;
  more.textContent=`Weitere ${Math.min(STEP,events.length-shown)} anzeigen`;
  empty.hidden=events.length>0;
  empty.textContent=dayBeingRead()?'Der Tag wird noch eingelesen …':app.selected.size?'Für die ausgewählten Kameras gibt es an diesem Tag keine Aufnahmen.':'Keine Kameras ausgewählt.';
  markPosition()
 }
 /** Takes over the loaded day and the selected cameras. */
 function refresh(){
  box.hidden=!app.cameras.length;
  if(!app.from)return;
  if(day!==app.from){day=app.from;shown=STEP}
  events=dayEvents(app.playableRecords,ordered(),app.from,app.to,order.value as EventOrder);
  $('day-events-count').textContent=events.length?` · ${events.length.toLocaleString('de-DE')}`:'';
  renderRows()
 }
 box.addEventListener('toggle',()=>{store('cctv-events-open',box.open?'1':'0');renderRows()});
 order.addEventListener('change',()=>{store('cctv-events-order',order.value);shown=STEP;refresh()});
 more.addEventListener('click',()=>{
  const first=shown;shown+=STEP;renderRows();
  // The button moves or disappears, so the focus goes on with the first new row.
  list.children[first]?.querySelector('button')?.focus()
 });
 return {refresh,markPosition}
}
