import {createLatestRequest} from './latest-request.ts';

export type DayState='recorded'|'empty'|'unknown';
export interface MonthDays {month:string;days:{date:string;state:DayState}[]}

const at=(date:string)=>new Date(date+'T12:00:00Z');
const iso=(date:Date)=>date.toISOString().slice(0,10);
const text=(date:string,options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('de-DE',{...options,timeZone:'UTC'}).format(at(date));

/** A day in full, e.g. "Mittwoch, 14. Oktober 2026". */
export const longDay=(date:string)=>text(date,{weekday:'long',day:'numeric',month:'long',year:'numeric'});

/** Calendar arithmetic on plain dates; noon UTC keeps it clear of clock changes. */
export function shiftDate(date:string,days:number):string{const d=at(date);d.setUTCDate(d.getUTCDate()+days);return iso(d)}

/** Same day in another month, or that month's last day if it is shorter. */
export function shiftMonth(date:string,months:number):string{
 const d=at(date),day=d.getUTCDate();
 d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 d.setUTCDate(Math.min(day,last));return iso(d);
}

/** Weeks of a month from Monday to Sunday; days of the neighbouring months stay empty. */
export function monthWeeks(month:string):(string|undefined)[][]{
 const first=month+'-01',lead=(at(first).getUTCDay()+6)%7,weeks:(string|undefined)[][]=[];
 let week:(string|undefined)[]=Array(lead).fill(undefined);
 for(let date=first;date.startsWith(month);date=shiftDate(date,1)){week.push(date);if(week.length===7){weeks.push(week);week=[]}}
 if(week.length)weeks.push([...week,...Array(7-week.length).fill(undefined)]);
 return weeks;
}

/** The date a navigation key leads to, or undefined for other keys. */
export function calendarKey(key:string,date:string):string|undefined{
 const weekday=(at(date).getUTCDay()+6)%7;
 switch(key){
  case 'ArrowLeft':return shiftDate(date,-1);
  case 'ArrowRight':return shiftDate(date,1);
  case 'ArrowUp':return shiftDate(date,-7);
  case 'ArrowDown':return shiftDate(date,7);
  case 'Home':return shiftDate(date,-weekday);
  case 'End':return shiftDate(date,6-weekday);
  case 'PageUp':return shiftMonth(date,-1);
  case 'PageDown':return shiftMonth(date,1);
 }
}

const stateText:Record<DayState,string>={recorded:'Aufnahmen vorhanden',empty:'keine Aufnahmen',unknown:'noch nicht eingelesen'};

interface CalendarOptions {
 input:HTMLInputElement;button:HTMLElement;today:()=>string;
 request:(month:string,signal:AbortSignal)=>Promise<MonthDays>;
 select:(date:string)=>void;
}

/** Month view that marks the days with recordings; the date field beside it stays for typing. */
export function initCalendar(o:CalendarOptions){
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
 const dialog=$<HTMLDialogElement>('calendar-dialog'),body=$('calendar-days'),status=$('calendar-status');
 const requests=createLatestRequest();
 let focused='',month='',states=new Map<string,DayState>();
 function render(focus=false){
  $('calendar-title').textContent=text(month+'-01',{month:'long',year:'numeric'});
  const today=o.today(),selected=o.input.value;
  body.replaceChildren(...monthWeeks(month).map(week=>{
   const row=document.createElement('tr');
   for(const date of week){
    const cell=row.insertCell();
    if(!date)continue;
    const button=document.createElement('button'),state=states.get(date);
    // Days to come have no state worth mentioning.
    const shown=state==='recorded'||date<=today?state:undefined;
    button.type='button';button.className='calendar-day';button.dataset.date=date;button.textContent=String(Number(date.slice(8)));
    if(shown)button.dataset.state=shown;
    button.tabIndex=date===focused?0:-1;
    button.setAttribute('aria-label',longDay(date)+(shown?', '+stateText[shown]:''));
    if(date===selected)button.setAttribute('aria-pressed','true');
    if(date===today)button.setAttribute('aria-current','date');
    button.onclick=()=>{dialog.close();o.select(date)};
    cell.append(button);
   }
   return row;
  }));
  if(focus)body.querySelector<HTMLElement>(`[data-date="${focused}"]`)?.focus();
 }
 async function load(){
  const request=requests.begin(),wanted=month;
  status.textContent='';
  try{
   const data=await o.request(wanted,request.signal);
   if(!request.current()||wanted!==month)return;
   states=new Map(data.days.map(day=>[day.date,day.state]));
   render(body.contains(document.activeElement));
  }catch(error){if(request.current())status.textContent='Aufnahmetage nicht verfügbar: '+(error as Error).message}
 }
 function show(date:string,focus:boolean){
  focused=date;
  const next=date.slice(0,7);
  if(next===month){render(focus);return}
  month=next;states=new Map();render(focus);void load();
 }
 function open(){
  if(dialog.open)return;
  month='';dialog.showModal();show(o.input.value||o.today(),true);
 }
 body.addEventListener('keydown',event=>{
  const next=calendarKey(event.key,focused);
  if(!next||event.ctrlKey||event.metaKey||event.altKey)return;
  event.preventDefault();show(next,true);
 });
 $('calendar-previous').addEventListener('click',()=>show(shiftMonth(focused,-1),false));
 $('calendar-next').addEventListener('click',()=>show(shiftMonth(focused,1),false));
 $('calendar-today').addEventListener('click',()=>{dialog.close();o.select(o.today())});
 $('calendar-close').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});
 dialog.addEventListener('close',()=>requests.cancel());
 o.button.addEventListener('click',open);
 // A tap would open the picker of the system, which cannot mark recordings.
 let touch=false;
 o.input.addEventListener('pointerdown',event=>{touch=event.pointerType==='touch'});
 o.input.addEventListener('click',event=>{if(touch){event.preventDefault();o.input.blur();open()}});
}
