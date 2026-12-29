import {goBack,registerPage} from './navigation';
import {createLatestRequest} from './latest-request';
import {berlinEpoch} from './berlin-time';
import {berlinDate,clock} from './timeline';
import {longDay} from './calendar';
import {durationLabel,searchMinute,searchRange,type SearchRange} from './search-range';

export interface SearchResult {id:string;cameraId:string;cameraName:string;filename:string;start:number;duration:number}
export interface SearchPage {results:SearchResult[];total:number;offset:number;limit:number;hasMore:boolean;nextCursor?:string}
interface SearchOptions {
 cameras:()=>{id:string;name:string}[];
 request:(url:string,signal:AbortSignal)=>Promise<SearchPage>;
 open:(result:SearchResult)=>Promise<void>;
 notify:(message:string)=>void;
}

export function initSearchPage(options:SearchOptions){
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
 const search=$('search-dialog'),form=$<HTMLFormElement>('search-form'),more=$<HTMLButtonElement>('search-more');
 const requests=createLatestRequest();
 let hasMore=false,retryInitial=false;
 let generation=0,params:URLSearchParams|undefined,offset=0,cursor='',total=0,lastDay='',minute='';
 const sortLabel=document.createElement('label');sortLabel.textContent='Sortierung';
 const sort=document.createElement('select');sort.name='order';sort.add(new Option('Neueste zuerst','desc'));sort.add(new Option('Älteste zuerst','asc'));sortLabel.append(sort);
 form.querySelector('#search-filters .form-row')?.append(sortLabel);
 // A closed filter section cannot show why its value blocks the search.
 form.addEventListener('invalid',()=>{$<HTMLDetailsElement>('search-filters').open=true},true);
 const presets=form.querySelectorAll<HTMLButtonElement>('[data-search-range]');
 const markPreset=(active?:HTMLButtonElement)=>presets.forEach(button=>button.setAttribute('aria-pressed',String(button===active)));
 markPreset();
 // A folded filter section says that it narrows the search.
 const countFilters=()=>{
  const active=[...form.querySelectorAll<HTMLInputElement>('#search-filters input')].filter(input=>input.value).length;
  $('search-filter-count').textContent=active?`${active} aktiv`:''
 };
 form.addEventListener('input',countFilters);
 form.addEventListener('reset',()=>{markPreset();queueMicrotask(countFilters)});
 for(const name of ['from','to'])(form.elements.namedItem(name) as HTMLInputElement).addEventListener('input',()=>markPreset());
 // Before the first search the result area explains where to start instead of staying empty.
 function introduction(){
  const box=document.createElement('div');box.className='search-intro';
  const text=document.createElement('p');text.textContent='Wähle oben einen Zeitraum oder suche nach Kamera, Dateiname oder Uhrzeit, zum Beispiel „08:30“ für Aufnahmen um 8:30 Uhr. Ein Treffer öffnet die Aufnahme in der Wiedergabe.';
  box.append(text);return box;
 }
 $('search-results').replaceChildren(introduction());
 form.addEventListener('reset',()=>{if(!params)$('search-results').replaceChildren(introduction())});
 const searchStatus=document.createElement('p');searchStatus.id='search-status';searchStatus.className='muted';searchStatus.setAttribute('role','status');form.after(searchStatus);
 const retry=document.createElement('button');retry.type='button';retry.className='button secondary';retry.textContent='Suche erneut versuchen';retry.hidden=true;$('search-error').after(retry);
 let retryAppend=false;
 function cancelSearch(){generation++;requests.cancel();more.disabled=false;$<HTMLButtonElement>('search-submit').disabled=false;search.removeAttribute('aria-busy');searchStatus.textContent=''}
 registerPage('search',{element:search,title:'Suche',leave:()=>{cancelSearch();return true},enter:()=>{
  const select=$<HTMLSelectElement>('search-camera'),previous=select.value;
  select.replaceChildren(new Option('Alle Kameras',''));
  for(const camera of options.cameras())select.add(new Option(camera.name,camera.id));
  select.value=previous;
  if(retryInitial)void load();
 }});
 $('search-close').addEventListener('click',goBack);
 async function load(append=false){
  if(!params)return;
  if(!append)retryInitial=true;
  const request=requests.begin();
  const own=++generation,query=new URLSearchParams(params);
  query.set('offset',String(offset));if(cursor){query.set('cursor',cursor);query.set('count','0')}more.disabled=true;
  $('search-error').textContent='';retry.hidden=true;searchStatus.textContent=append?'Weitere Treffer werden geladen …':'Suche läuft …';search.setAttribute('aria-busy','true');
  try{
   const data=await options.request('/api/search?'+query,request.signal);
   if(own!==generation||!request.current())return;
   retryInitial=false;
   const root=$('search-results');if(!append){root.replaceChildren();total=data.total;lastDay=''}
   for(const result of data.results){
    const day=berlinDate(new Date(result.start*1000));
    if(day!==lastDay){const heading=document.createElement('h3');heading.className='search-day';heading.textContent=longDay(day);root.append(heading);lastDay=day}
    const button=document.createElement('button');
    button.className='search-result';
    const thumb=document.createElement('img');
    thumb.className='search-preview';
    thumb.loading='lazy';
    thumb.alt='';
    thumb.src='/api/recordings/'+encodeURIComponent(result.id)+'/thumbnail';
    thumb.onerror=()=>{
     thumb.hidden=true
    };
    const label=document.createElement('span');
    label.className='search-text';
    const camera=document.createElement('strong'),time=document.createElement('span'),file=document.createElement('small');
    camera.textContent=result.cameraName;
    time.textContent=`${clock(result.start)} Uhr · ${durationLabel(result.duration)}`;
    file.textContent=result.filename;
    label.append(camera,time,file);
    button.append(thumb,label);
    button.onclick=()=>void options.open(result).catch(e=>options.notify((e as Error).message));
    root.append(button);
   }
   offset+=data.results.length;cursor=data.nextCursor||'';
   $('search-count').hidden=total===0;
   $('search-count').textContent=total?`${offset} von ${total} Treffern angezeigt`+(minute?` · Aufnahmen um ${minute} Uhr`:''):'';
   if(!total)root.replaceChildren(emptyResult());
   hasMore=data.hasMore;more.hidden=!hasMore;
   more.textContent=`Weitere ${Math.min(data.limit,total-offset)} laden`;
  }catch(e){if(own===generation&&request.current()&&(e as Error).name!=='AbortError'){retryInitial=false;retryAppend=append;$('search-error').textContent=(e as Error).message;retry.hidden=false}}
  finally{if(own===generation&&request.current()){more.disabled=false;$<HTMLButtonElement>('search-submit').disabled=false;search.removeAttribute('aria-busy');searchStatus.textContent=''}}
 }
 form.onsubmit=e=>{
  e.preventDefault();cancelSearch();retryInitial=false;retry.hidden=true;params=undefined;offset=0;cursor='';total=0;lastDay='';hasMore=false;
  try{
   const data=new FormData(form);params=new URLSearchParams();
   for(const [key,value] of data){if(!value)continue;params.set(key,(key==='from'||key==='to')?String(berlinEpoch(String(value).length===16?String(value)+':00':String(value))):String(value))}
   // File names write the time in different ways, so a time in the text searches by time instead.
   const time=searchMinute(params.get('q')||'');minute=time?.timeFrom||'';
   if(time){
    if(params.has('timeFrom')||params.has('timeTo'))throw new Error('Die Uhrzeit entweder im Suchfeld oder unter „Weitere Filter“ angeben.');
    params.delete('q');for(const [key,value] of Object.entries(time))params.set(key,value)
   }
   $('search-results').replaceChildren();$('search-count').hidden=true;more.hidden=true;
   void load();
  }catch(error){params=undefined;$<HTMLDetailsElement>('search-filters').open=true;$('search-error').textContent=(error as Error).message}
 };
 // Without matches the page offers the next step instead of a dead end.
 function emptyResult(){
  const box=document.createElement('div');box.className='search-empty';
  const text=document.createElement('p');text.textContent='Keine Treffer. Der Index enthält nur bereits eingelesene Tage.';
  const reset=document.createElement('button');reset.type='button';reset.className='button secondary';reset.textContent='Filter zurücksetzen und erneut suchen';
  reset.onclick=()=>{form.reset();form.requestSubmit()};
  box.append(text,reset);return box;
 }
 for(const button of presets)button.addEventListener('click',()=>{
  const range=searchRange(button.dataset.searchRange as SearchRange,Date.now()/1000);
  (form.elements.namedItem('from') as HTMLInputElement).value=range.from;(form.elements.namedItem('to') as HTMLInputElement).value=range.to;
  markPreset(button);countFilters();
  form.requestSubmit();
 });
 more.addEventListener('click',()=>{if(hasMore&&!more.disabled)void load(true)});
 retry.addEventListener('click',()=>void load(retryAppend));
 window.addEventListener('pagehide',cancelSearch);
 window.addEventListener('pageshow',event=>{if(event.persisted&&!search.hidden&&retryInitial)void load()});
}
