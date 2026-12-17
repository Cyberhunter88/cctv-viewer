import {placeSpeed,timelineJump,viewOptionsToggle,watchKeyboard} from './phone-layout';
import {initCameraSettings} from './camera-settings';
import {initLivePage} from './live-page';
import {initLiveAdmin} from './live-admin';
import {confirmAction} from './confirm-dialog';
import {notify,notifyError,initToast} from './toast';
import {requestJSON} from './api-client';
import {registerPage,navigate,goBack,startNavigation,currentPage} from './navigation';
import {PreferenceWriter} from './preferences';
import {Tile,type TileContext} from './playback-tile';
import {setControlIcon} from './control-icon';
import {createPlaybackClock} from './playback-clock';
import {createPoller} from './poller';
import {validView,gridSize,fittedColumns,pageCapacity,hotspotCandidate,recordingBoundary,defaultView,type ViewState} from './view-state';
import {attachTimelineControls} from './timeline-controls';
import {recordingAt,nextRecording,playbackRecordings,displayedRecordings,firstRecordingStart,clamp,berlinDate,clock,dayLabel,sinceVisit,timelineRowAt,type Recording} from './timeline';
import {initSearchPage,type SearchPage,type SearchResult} from './search-page';
import {initCameraEditor} from './camera-editor';
import {createTimelineView} from './timeline-view';
import {initCameraList} from './camera-list';
import {initCameraBatch} from './camera-batch';
import {initPreferencesDialog} from './preferences-dialog';
import {enableTileSwipe,expandedTile,toggleEnlarged} from './expanded-tile';
import {createReorderToggle} from './chip-order';
import {initShortcutHelp} from './shortcuts';
import {initPlaybackShortcuts} from './playback-shortcuts';
import {initOverview,initTimelineHeight} from './timeline-panel';
import {renderCameraFilters,type FilterActions} from './camera-filters';
import {renderScanStatus} from './scan-status';
import {initCameraForm} from './camera-form';
import {initLogin} from './login';
import {initCalendar,shiftDate,type MonthDays} from './calendar';
import {initCameraAlerts} from './camera-alerts';
import {popoverMenu} from './popover-menu';
import {createBootRetry} from './boot-retry';
import type {Camera,Scan,Day} from './types';
interface Session {preferenceKey:string;name:string;role:'admin'|'viewer';csrf:string;kind:'local'|'oidc'}
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
let session:Session, cameras:Camera[]=[],records:Recording[]=[],playableRecords:Recording[]=[],displayedRecords:Recording[]=[],selected=new Set<string>(),from=0,to=0,cursor=0,viewStart=0,viewEnd=0,playing=false,scanRunning=false,loadGeneration=0,dayLoadPending=false;
const tiles=new Map<string,Tile>();
const openZoom=new Set<string>();
let audioTile:Tile|undefined;
const dateInput=$<HTMLInputElement>('date'),canvas=$<HTMLCanvasElement>('timeline'),overview=$<HTMLCanvasElement>('overview');
const timelineView=createTimelineView(canvas,overview);
const speed=()=>Number($<HTMLSelectElement>('speed').value);
let refreshRange=()=>{};
let reorderMode=false,page=0,order:string[]=[],hotspot:string|undefined,lastHotspotCursor:number|undefined;
// A completion observed during a day request may be newer than its recording snapshot.
let scanCompletion=0,loadedScanCompletion=0;
 const state:ViewState=defaultView();

let fullscreenGridPending=false;
async function toggleFullscreen(tile:HTMLElement){
 try{await toggleEnlarged(tile,tile.querySelector<HTMLElement>('.tile-expand')||undefined)}
 catch{notify('Vollbild konnte nicht geschlossen werden. Bitte erneut versuchen.')}
}
// Keeps the expand buttons of the overlay fallback in sync with the expanded tile.
document.addEventListener('tileexpandchange',()=>{
 for(const tile of tiles.values())tile.wake();
 for(const button of document.querySelectorAll<HTMLElement>('#video-grid .tile-expand')){
  const open=button.closest('.camera-tile')===expandedTile();
  button.setAttribute('aria-label',open?'Vergrößerte Ansicht schließen':'Ansicht vergrößern');
  setControlIcon(button,open?'collapse':'expand')
 }
});
document.addEventListener('fullscreenchange',()=>{
 if(!document.fullscreenElement&&fullscreenGridPending){fullscreenGridPending=false;renderGrid();update()}
 for(const tile of tiles.values()){
  const active=document.fullscreenElement===tile.container;
  const button=tile.container.querySelector('.tile-expand');
  if(button){
   button.setAttribute('aria-label',active?'Vollbild schließen':document.fullscreenEnabled?'Vollbild öffnen':'Ansicht vergrößern');
   setControlIcon(button,active?'collapse':'expand')
  }
  tile.applyAspect();
  tile.wake()
 }
});
watchKeyboard();
viewOptionsToggle($('view-options-toggle'));
placeSpeed($('speed'),document.querySelector<HTMLElement>('.timeline-tools')!);
timelineJump($<HTMLButtonElement>('timeline-jump'),$('timeline-section'));
enableTileSwipe(()=>[...document.querySelectorAll<HTMLElement>('#video-grid .camera-tile')]);
const accountMenu=$<HTMLDetailsElement>('account-menu');
accountMenu.querySelector('summary')!.addEventListener('click',e=>{if($('password-button').hidden)e.preventDefault()});
popoverMenu(accountMenu);
popoverMenu($<HTMLDetailsElement>('selection-menu'));
$('logout').addEventListener('click',()=>{accountMenu.open=false});

let preferenceWriter:PreferenceWriter|undefined;
function preferenceSnapshot():Record<string,unknown>{
 state.cameras=[...selected];state.order=order;state.hotspot=hotspot;
 for(const id of ['layout','quality','speed'] as const)state[id]=$<HTMLSelectElement>(id).value;
 // An empty hotspot clears the stored selection without JSON null semantics.
 return {...state,hotspot:hotspot||'',theme:state.theme||'system'};
}
function preferenceStatus(saving:boolean,error?:unknown){
 $('preference-status').textContent=saving?'Einstellungen werden gespeichert …':error?'Einstellungen nicht gespeichert. Bitte erneut versuchen.':'';
 $('preferences-retry').hidden=!error;
 if(error)notify('Persönliche Einstellungen nicht gespeichert. Erneut versuchen unter Persönliche Einstellungen.');
}
function saveView():Promise<void>{
 if(!session||!preferenceWriter)return Promise.resolve();
 const snapshot=preferenceSnapshot();
 try{localStorage.setItem('cctv-view:'+session.preferenceKey,JSON.stringify(snapshot))}catch{}
 const pending=preferenceWriter.save(snapshot);
 // Automatic changes report failures through the persistent status and retry UI.
 void pending.catch(()=>{});return pending;
}
const livePage=initLivePage({api,cameras:()=>cameras,preferences:()=>state,save:saveView,admin:()=>session?.role==='admin',notify});
function cameraViewMode(id:string){
 const selected=(cameraForm.elements.namedItem('id') as HTMLInputElement).value;
 if(selected===id)return (cameraForm.elements.namedItem('viewMode') as HTMLSelectElement).value;
 return cameras.find(camera=>camera.id===id)?.viewMode||'single';
}
const liveAdmin=initLiveAdmin({api,cameras:()=>cameras,viewMode:cameraViewMode,notify,changed:()=>{livePage.refresh();void loadCameraLiveStatus()}});
on('preferences-retry',async()=>{try{await preferenceWriter?.flush()}catch{}});

initToast();
// Skip link: moves focus past the navigation to the heading of the visible page.
$('skip-link').addEventListener('click',()=>{
 const main=[...document.querySelectorAll<HTMLElement>('main,[role=main]')].find(node=>!node.hidden&&node.offsetParent!==null);if(!main)return;
 const target=main.querySelector<HTMLElement>('h1,h2')||main;target.tabIndex=-1;target.focus();target.scrollIntoView({block:'start'});
});
// Every request carries the session's CSRF token; an expired sign-in reloads to the login.
function api<T>(url:string,options:RequestInit={}):Promise<T>{
 return requestJSON<T>(url,options,{csrf:session?.csrf,onUnauthorized:()=>{livePage.stop();pause();location.reload()}});
}
function on(id:string,fn:()=>void|Promise<void>){$(id).addEventListener('click',()=>{Promise.resolve(fn()).catch(e=>notifyError(e.message))})}
function element<K extends keyof HTMLElementTagNameMap>(tag:K,className='',text=''):HTMLElementTagNameMap[K]{const e=document.createElement(tag);e.className=className;e.textContent=text;return e}
function ordered(){return order.map(id=>cameras.find(c=>c.id===id)).filter((c):c is Camera=>!!c&&selected.has(c.id))}
function baseGrid(){
 return gridSize($<HTMLSelectElement>('layout').value,state.columns,state.rows,selected.size,$('video-grid').clientWidth||innerWidth,ordered().some(c=>c.viewMode==='dual'&&openZoom.has(c.id)))
}
// Measured when the grid is built; playback asks for the grid every frame and must not force a layout.
let gridFit:{columns:number;maxWidth?:number;base:number;count:number}|undefined;
function grid():[number,number]{
 const [columns,rows]=baseGrid();
 if(!gridFit||gridFit.base!==columns||gridFit.count!==selected.size||$<HTMLSelectElement>('layout').value!=='auto')return [columns,rows];
 return [gridFit.columns,Math.min(4,Math.ceil(selected.size/gridFit.columns))];
}
/** Free height for the pictures between the controls above them and the timeline and bars below. */
function pictureHeight(){
 const gridElement=$('video-grid'),transport=document.querySelector<HTMLElement>('.transport');
 if(!transport||gridElement.offsetParent===null)return 0;
 return transport.getBoundingClientRect().top-(gridElement.getBoundingClientRect().top+scrollY)-$('timeline-section').offsetHeight-16;
}
// Only the automatic grid of tablets and wider adapts; chosen grids, paired cameras and phones keep their columns.
function autoFit(columns:number){
 if($<HTMLSelectElement>('layout').value!=='auto'||innerWidth<701||ordered().some(c=>c.viewMode==='dual'))return undefined;
 const fit=fittedColumns(selected.size,$('video-grid').clientWidth||innerWidth,pictureHeight(),columns,parseFloat(getComputedStyle($('video-grid')).columnGap)||12);
 return fit.maxWidth?fit:undefined;
}
function visiblePageCapacity(){const [cols,rows]=grid();return pageCapacity($<HTMLSelectElement>('layout').value,cols,rows)}
function visible():Camera[]{const all=ordered(),capacity=visiblePageCapacity();page=clamp(page,0,Math.max(0,Math.ceil(all.length/capacity)-1));return all.slice(page*capacity,(page+1)*capacity)}
// Set while playback waits for the index to learn the rest of the shown day.
let awaitingIndex=false,scannedDates:string[]=[];
function pause(){playing=awaitingIndex=false;playbackClock.stop();$('play').textContent='▶';$('play').setAttribute('aria-label','Abspielen');tiles.forEach(t=>{t.paused();t.setPlaying(false)});renderPosition()}
function play(){
 if(!playableRecords.length||!visible().length){
  notify('Für diese Auswahl sind keine Aufnahmen vorhanden.');
  return
 }
 if(!visible().some(c=>recordingAt(displayedRecords,c.id,cursor))){
  const next=nextRecording(displayedRecords,visible().map(c=>c.id),cursor);
  if(next===undefined){
   notify('Keine weiteren Aufnahmen an diesem Tag.');
   return
  }
  cursor=next
 }
 playing=true;awaitingIndex=false;
 $('play').textContent='Ⅱ';
 $('play').setAttribute('aria-label','Pause');
 tiles.forEach(t=>{
  t.retry();
  t.setPlaying(true)
 });
 update();
 if(!document.hidden&&currentPage()==='recordings')playbackClock.start()
}
// Jumping to the end of the day stops there; only playback runs on into the next day.
function seek(time:number){if(playing&&to&&time>=to-.001)pause();awaitingIndex=false;playbackClock.reset();lastHotspotCursor=undefined;cursor=clamp(time,from,to-.001);update();updateSliders(true)}
const dayBeingRead=()=>scannedDates.includes(dateInput.value);
/** Playback found no further recording on the shown day. */
function dayFinished(){
 if(dateInput.value>=berlinDate(new Date()))return;
 if(dayBeingRead()){
  awaitingIndex=true;
  notify('Der Tag wird noch eingelesen. Die Wiedergabe geht danach weiter.')
 }else if(cursor<=from)notify('An diesem Tag gibt es keine weiteren Aufnahmen. Die Wiedergabe ist angehalten.');
 else void continueNextDay()
}
function resumePlayback(){
 const ids=visible().map(c=>c.id);
 if(ids.some(id=>recordingAt(displayedRecords,id,cursor))||nextRecording(displayedRecords,ids,cursor)!==undefined)play();
 else dayFinished()
}
/** Continues at the start of the following day. Only one day is tried, so a long gap stops playback. */
async function continueNextDay(){
 const next=shiftDate(dateInput.value,1);
 if(next>berlinDate(new Date()))return;
 dateInput.value=next;
 const generation=loadGeneration+1;
 try{await loadDay(true,undefined,true)}catch(error){notifyError((error as Error).message);return}
 // Another date, a jump or another page meanwhile wins over the continuation.
 if(generation===loadGeneration&&currentPage()==='recordings'&&!document.hidden&&!playing&&cursor===from)resumePlayback()
}
const tileContext:TileContext={
 state,cursor:()=>cursor,playing:()=>playing,speed,quality:()=>$<HTMLSelectElement>('quality').value,
 recordings:()=>records,playableRecordings:()=>playableRecords,audioTile:()=>audioTile,setAudioTile:tile=>{audioTile=tile},
 selectHotspot:id=>{hotspot=id;state.autoHotspot=false;$<HTMLInputElement>('auto-hotspot').checked=false;renderGrid();saveView()},
 toggleFullscreen,notify,request:api,
 togglePlay:()=>{if(playing)pause();else play()},seekBy:seconds=>seek(cursor+seconds),seekTo:time=>seek(time)
};
function synchronizeTiles(){
 if(!from)return;
 if(state.autoHotspot&&$<HTMLSelectElement>('layout').value==='hotspot'){
  const candidate=hotspotCandidate(displayedRecords,visible().map(c=>c.id),cursor,playing&&lastHotspotCursor!==undefined&&cursor>=lastHotspotCursor?lastHotspotCursor:undefined);
  if(candidate&&candidate!==hotspot){hotspot=candidate;renderGrid()}
 }
 lastHotspotCursor=cursor;const timestamp=clock(cursor);tiles.forEach(t=>t.update(timestamp));
}
// The timeline canvases are sliders. Their value is not updated while playing,
// otherwise screen readers would announce every second of a focused slider.
let sliderText='';
function updateSliders(force=false){
 if(!from||playing&&!force)return;
 const text=clock(cursor)+' Uhr';
 if(text===sliderText&&!force)return;
 sliderText=text;
 for(const slider of [canvas,overview]){
  slider.setAttribute('aria-valuemin',String(Math.floor(from)));
  slider.setAttribute('aria-valuemax',String(Math.ceil(to)));
  slider.setAttribute('aria-valuenow',String(Math.round(cursor)));
  slider.setAttribute('aria-valuetext',text)
 }
}
let clockDaySecond:number|undefined;
function renderPosition(){if(!from)return;const timestamp=clock(cursor),second=Math.floor(cursor);if($('clock').textContent!==timestamp)$('clock').textContent=timestamp;if(second!==clockDaySecond){clockDaySecond=second;const day=dayLabel(second);if($('clock-date').textContent!==day)$('clock-date').textContent=day}draw();refreshRange();updateSliders()}
function update(){synchronizeTiles();renderPosition()}
const playbackClock=createPlaybackClock({
 advance:seconds=>{
  const matching=[...tiles.values()].filter(t=>t.current());
  if(matching.length&&!matching.some(t=>t.failed||!t.loading&&t.video.readyState>=2))return;
  cursor+=seconds*speed();
  if(cursor>=to){cursor=to-.001;pause();void continueNextDay();return}
  if(!visible().some(c=>recordingAt(displayedRecords,c.id,cursor))){
   const next=nextRecording(displayedRecords,visible().map(c=>c.id),cursor);
   if(next===undefined){pause();dayFinished();return}cursor=next;
  }
  if(cursor>viewEnd&&viewEnd-viewStart<to-from){const width=viewEnd-viewStart;viewStart=clamp(cursor-width/4,from,to-width);viewEnd=viewStart+width}
 },
 synchronize:synchronizeTiles,render:renderPosition
});
const scanPoller=createPoller({
 request:async signal=>{
  const scan=await api<Scan>('/api/scan',{signal});if(signal.aborted)return;
  const wasRunning=scanRunning;setScan(scan);
  if((wasRunning&&!scan.running)||scanCompletion>loadedScanCompletion){
   await loadDay(false,signal);if(signal.aborted)return;
   // Video counts and latest recordings changed with the index; show them without the slow alert interval.
   await refreshCameraStatus(signal);if(signal.aborted)return;
   if(currentPage()==='admin/cameras'){await loadScanHistory();void loadStorage()}
  }
 },onError:error=>notifyError((error as Error).message)
});
// Camera warnings change slowly; only the status fields are taken over, so the grid stays untouched.
const showCameraAlerts=initCameraAlerts();
let camerasRefreshed=0;
async function refreshCameraStatus(signal:AbortSignal){
 const current=await api<Camera[]>('/api/cameras',{signal});if(signal.aborted)return;
 camerasRefreshed=Date.now();
 for(const camera of cameras){
  const update=current.find(c=>c.id===camera.id);
  if(update)Object.assign(camera,{alert:update.alert,sourceStatus:update.sourceStatus,lastRecording:update.lastRecording,indexedVideos:update.indexedVideos})
 }
 showCameraAlerts(cameras);
 if(currentPage()==='admin/cameras')renderCameraList()
}
const alertPoller=createPoller({
 interval:5*60*1000,
 request:async signal=>{
  if(Date.now()-camerasRefreshed<60*1000)return;
  await refreshCameraStatus(signal)
 },onError:()=>{/* The scan poller already reports a lost connection. */}
});
function startPolling(){scanPoller.start();alertPoller.start()}
function stopPolling(){scanPoller.stop();alertPoller.stop()}
let pollingReady=false;
function stopBackground(){pollingReady=false;stopPolling();pause();tiles.forEach(t=>t.release())}
function refreshDisplayedRecords(){displayedRecords=displayedRecordings(playableRecords,cameras,openZoom)}
function renderGrid(){
 // Detaching the native fullscreen element ends fullscreen, including during viewport changes.
 if(document.fullscreenElement&&$('video-grid').contains(document.fullscreenElement)){fullscreenGridPending=true;return}
 const focused=document.activeElement instanceof HTMLElement&&$('video-grid').contains(document.activeElement)?document.activeElement:undefined;
 refreshDisplayedRecords();
 const active=visible();
 for(const[id,t]of tiles)if(!active.some(c=>c.id===t.camera.id&& (c.viewMode==='dual'?(t.view==='wide'||t.view==='zoom'&&openZoom.has(c.id)):!t.view))){
  t.destroy();
  tiles.delete(id)
 }
 const base=baseGrid()[0],fit=autoFit(base);
 gridFit=fit&&{...fit,base,count:selected.size};
 const gridElement=$('video-grid'),[cols]=grid(),cap=fit?.maxWidth;
 gridElement.className='video-grid';
 gridElement.style.gridTemplateColumns=cap?`repeat(${cols},minmax(0,${cap}px))`:`repeat(${cols},minmax(0,1fr))`;
 gridElement.style.justifyContent=cap?'center':'';
 gridElement.replaceChildren();
 const isHotspot=$<HTMLSelectElement>('layout').value==='hotspot';
 $('video-grid').classList.toggle('hotspot-layout',isHotspot);
 if(!active.some(c=>c.id===hotspot))hotspot=active[0]?.id;
 for(const c of active){
  const group=element('div','camera-group');
  group.id='camera-group-'+c.id;
  group.classList.toggle('dual',c.viewMode==='dual');
  group.classList.toggle('zoom-open',openZoom.has(c.id));
  group.classList.toggle('hotspot-primary',isHotspot&&c.id===hotspot&&cols>1&&grid()[1]>1);
  let zoomToggle:HTMLButtonElement|undefined;
  if(c.viewMode==='dual' && c.supportsZoom !== false){
   const toggle=element('button','zoom-toggle',openZoom.has(c.id)?'Zoom schließen':'Zoom anzeigen');
   toggle.type='button';
   toggle.id='zoom-toggle-'+c.id;
   toggle.setAttribute('aria-label',`${c.name}: ${toggle.textContent}`);
   toggle.setAttribute('aria-expanded',String(openZoom.has(c.id)));
   toggle.setAttribute('aria-controls',group.id);
   toggle.onclick=async()=>{
    if(document.fullscreenElement)await document.exitFullscreen();
    if(openZoom.has(c.id))openZoom.delete(c.id);else openZoom.add(c.id);
    page=Math.floor(ordered().findIndex(camera=>camera.id===c.id)/visiblePageCapacity());
    renderGrid();
    update();
    $(toggle.id).focus()
   };
   toggle.ondblclick=e=>e.stopPropagation();
   zoomToggle=toggle;
  }
  for(const view of c.viewMode==='dual'?(c.supportsZoom===false?['wide']:(openZoom.has(c.id)?['wide','zoom']:['wide'])):[undefined]){
   const key=c.id+':'+(view||'single');
   if(!tiles.has(key))tiles.set(key,new Tile(c,view,tileContext));
   const tile=tiles.get(key)!;
   tile.camera=c;
   tile.container.querySelector('.zoom-toggle')?.remove();
   if(view==='wide'&&zoomToggle)tile.audioButton.before(zoomToggle);
   group.append(tile.container);
   tile.applyAspect();
   tile.video.preload=state.preload as 'metadata'|'auto';
  }
  gridElement.append(group);
  if(isHotspot&&c.id===hotspot)gridElement.prepend(group);
 }
 if(cameras.length>0&&selected.size===0)gridElement.append(element('div','empty-filter-hint','Keine Kameras ausgewählt. Wähle oben mindestens eine Kamera aus, um die Aufnahmen anzuzeigen.'));
 const capacity=visiblePageCapacity();
 document.querySelector('.camera-page-controls')!.classList.toggle('single-page',selected.size<=capacity);
 $('camera-range').textContent=selected.size?`Kameras ${page*capacity+1}–${Math.min((page+1)*capacity,selected.size)} von ${selected.size}`:'Keine Kamera ausgewählt';
 const layout=$<HTMLSelectElement>('layout').value,requested=layout==='custom'?state.columns:Number(layout.split('x')[0]);
 $('grid-hint').textContent=Number.isFinite(requested)&&requested>cols?`Raster an Bildschirm angepasst: ${cols} Spalte${cols===1?'':'n'}`:'';
 $('page-display').textContent=`Seite ${page+1} von ${Math.max(1,Math.ceil(selected.size/capacity))}`;
 $<HTMLButtonElement>('page-prev').disabled=page===0;
 $<HTMLButtonElement>('page-next').disabled=(page+1)*capacity>=selected.size;
 $('custom-grid').hidden=$<HTMLSelectElement>('layout').value!=='custom';
 $('hotspot-control').hidden=!isHotspot;
 // Reattaching a tile blurs its controls even when the same node is reused.
 const restored=focused?.isConnected?focused:focused?.id?document.getElementById(focused.id):null;
 restored?.focus({preventScroll:true});
}
const cameraFilterActions:FilterActions={
 reorder:(next,focus)=>{order=next;renderCameras();focus?.();void saveView()},
 toggle:id=>{if(selected.has(id))selected.delete(id);else selected.add(id);page=0;renderCameras();void saveView()}
};
function renderCameras(){
 lastHotspotCursor=undefined;
 playableRecords=playbackRecordings(records,cameras);
 renderCameraFilters($('camera-filters'),{cameras,order,selected,reorderMode},cameraFilterActions);
 renderGrid();
 $('empty').hidden=cameras.length!==0;
 $('timeline-section').hidden=cameras.length===0;
 $('playback-controls').hidden=cameras.length===0;
 $('add-first').hidden=session.role!=='admin';
 update();
}
function setScan(scan:Scan){
 scanRunning=scan.running;
 scannedDates=[...(scan.running?[scan.date]:[]),...(scan.queue||[]).map(job=>job.date)];
 scanCompletion=scan.completion??scanCompletion;
 renderScanStatus(scan,id=>cameras.find(c=>c.id===id)?.name);
}
async function loadDay(reset=true,signal?:AbortSignal,fromStart=false){
 // A scan refresh must not supersede an explicit date change or its reset.
 if(!reset&&dayLoadPending)return;
 const generation=reset?++loadGeneration:loadGeneration,date=dateInput.value,completionAtStart=scanCompletion;
 if(reset){dayLoadPending=true;pause();tiles.forEach(t=>t.release())}
 try{
  const data=await api<Day>('/api/day?date='+encodeURIComponent(date)+(reset?'':'&refresh=1'),{signal});
  if(signal?.aborted||generation!==loadGeneration||date!==dateInput.value)return;
  // A day opened while it was still being read starts at midnight; once its first recordings
  // arrive, an untouched position moves to them like a fresh load of the day would.
  const ids=new Set(visible().map(c=>c.id)),untouchedEmptyDay=!reset&&!playing&&cursor===from&&!displayedRecords.some(r=>ids.has(r.cameraId));
  loadedScanCompletion=completionAtStart;records=data.recordings;playableRecords=playbackRecordings(records,cameras);from=data.from;to=data.to;setScan(data.scan);refreshDisplayedRecords();
  if(reset){cursor=fromStart?from:firstRecordingStart(displayedRecords.filter(r=>ids.has(r.cameraId)),from);viewStart=from;viewEnd=to}
  else if(untouchedEmptyDay&&!awaitingIndex)cursor=firstRecordingStart(displayedRecords.filter(r=>ids.has(r.cameraId)),from);
  $('recording-count').textContent=`${records.length} Aufnahmen · ${cameras.length} Kameras`;$('latest-recording').hidden=records.length>0||!cameras.length;renderSinceVisit();update();refreshRange();
  if(!reset&&awaitingIndex&&!dayBeingRead()){awaitingIndex=false;if(currentPage()==='recordings'&&!document.hidden)resumePlayback()}
 }finally{if(reset&&generation===loadGeneration)dayLoadPending=false}
}
async function refreshCameras(request=api<Camera[]>('/api/cameras')){
 const previous=new Set(cameras.map(c=>c.id));
 cameras=await request;
 camerasRefreshed=Date.now();showCameraAlerts(cameras);
 for(const id of openZoom)if(!cameras.some(c=>c.id===id&&c.viewMode==='dual'))openZoom.delete(id);
 order=[...order.filter(id=>cameras.some(c=>c.id===id)),...cameras.filter(c=>!order.includes(c.id)).map(c=>c.id)];
 for(const c of cameras)if(!previous.has(c.id))selected.add(c.id);
 for(const id of selected)if(!cameras.some(c=>c.id===id))selected.delete(id);
 renderCameras();
 renderCameraList();
 livePage.refresh()
}
// Preview frames are cached in ten-second steps; the start of a recording reuses its regular preview.
function timelinePreview(time:number,y:number){
 if(!state.showThumbnails)return undefined;
 const camera=visible()[timelineRowAt(y,visible().length)],record=camera&&recordingAt(displayedRecords,camera.id,time);
 if(!record||record.kind==='image')return undefined;
 const offset=Math.floor(clamp(time-record.start,0,Math.max(0,record.duration-.001))/10)*10;
 return '/api/recordings/'+encodeURIComponent(record.id)+'/thumbnail'+(offset?'?t='+offset:'');
}
function draw(){timelineView.draw({from,to,cursor,viewStart,viewEnd,cameras:visible(),records:displayedRecords,height:state.timelineHeight,since:newSinceVisit?lastVisit:undefined})}
// Recordings that arrived since the last visit: a hint below the timeline and a mark in it.
let lastVisit=0,newSinceVisit:{count:number;first:number}|undefined;
function renderSinceVisit(){
 newSinceVisit=sinceVisit(playableRecords,lastVisit,from,to);
 const button=$<HTMLButtonElement>('since-visit');button.hidden=!newSinceVisit;
 if(newSinceVisit)button.textContent=`${newSinceVisit.count} neu seit ${clock(lastVisit).slice(0,5)} Uhr`;
}
$('since-visit').addEventListener('click',()=>{if(newSinceVisit)seek(newSinceVisit.first)});
function zoom(factor:number,anchor=cursor){const span=clamp((viewEnd-viewStart)*factor,300,to-from);viewStart=clamp(anchor-span/2,from,to-span);viewEnd=viewStart+span;draw();refreshRange()}
// Resize callbacks only schedule work: changing an observed layout inside the
// callback causes undelivered notifications in WebKit, especially for paired tiles.
let resizeFrame=0,gridResizePending=false;
function scheduleResize(gridChanged=false){
 gridResizePending ||= gridChanged;if(resizeFrame)return;
 resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;const rebuild=gridResizePending;gridResizePending=false;if(!session||!from)return;if(rebuild)renderGrid();draw();refreshRange()});
}
new ResizeObserver(()=>scheduleResize()).observe(canvas.parentElement!);
new ResizeObserver(()=>scheduleResize()).observe(overview);
const dialog=$('camera-dialog'),cameraForm=$<HTMLFormElement>('camera-form');
let cameraSaving=false;
const cameraEditor=initCameraEditor(cameraForm);
const {cameraInput}=cameraEditor;
const cameraSettings=initCameraSettings({
 form:cameraForm,dialog,live:liveAdmin,cameras:()=>cameras,saving:()=>cameraSaving,
 dirty:cameraEditor.cameraDirty,discard:cameraEditor.discardCamera,markSaved:cameraEditor.markCameraSaved,reset:cameraEditor.resetCamera,
 edit:cameraEditor.editCamera,opened:camera=>cameraFormView.opened(camera),
 enterList:()=>{renderCameraList();void loadScanHistory();void loadCameraLiveStatus();void loadStorage()}
});
const {renderCameraList,loadScanHistory,loadCameraLiveStatus,loadStorage}=initCameraList({
 api,notify,cameras:()=>cameras,order:()=>order,setOrder:next=>{order=next},date:()=>dateInput.value,setScan,
 open:cameraSettings.open,toList:cameraSettings.toList,editing:()=>cameras.find(camera=>camera.id===cameraInput().id),
 renderCameras:()=>renderCameras(),saveView:()=>saveView(),refreshCameras:()=>refreshCameras(),loadDay:()=>loadDay()
});
const cameraFormView=initCameraForm({
 form:cameraForm,api,notify:(message,action)=>notify(message,'info',action),saving:()=>cameraSaving,setSaving:value=>{cameraSaving=value},input:cameraInput,showLive:cameraSettings.showLive,
 saved:async camera=>{
  cameraEditor.markCameraSaved();
  await refreshCameras();
  cameraEditor.editCamera(cameras.find(c=>c.id===camera.id)||camera);
  cameraSettings.saved();
  await loadDay()
 }
});
on('new-camera',()=>cameraSettings.create());
on('close-dialog',goBack);
registerPage('recordings',{element:$('recordings'),title:'Aufnahmen',enter:()=>scheduleResize()});
on('add-first',()=>cameraSettings.create());
document.addEventListener('pageerror',e=>notify((e as CustomEvent<string>).detail));
on('play',()=>playing?pause():play());
function seekBoundary(direction:1|-1){const t=recordingBoundary(displayedRecords,visible().map(c=>c.id),cursor,direction);if(t!==undefined)seek(t)}
on('skip-back',()=>seekBoundary(-1));
on('skip-forward',()=>seekBoundary(1));
for(const [id,icon,seconds] of [['seek-back','back',-10],['seek-forward','forward',10]] as const){
 setControlIcon($(id),icon);
 on(id,()=>seek(cursor+seconds))
}
on('zoom-in',()=>zoom(.5));
on('zoom-out',()=>zoom(2));
on('reset-zoom',()=>{
 viewStart=from;
 viewEnd=to;
 draw();
 refreshRange()
});
function changeDate(delta:number){dateInput.value=shiftDate(dateInput.value,delta);return loadDay()}
on('prev-day',()=>changeDate(-1));
on('next-day',()=>changeDate(1));
on('today',()=>{
 dateInput.value=berlinDate(new Date());
 return loadDay()
});
initCalendar({
 input:dateInput,button:$('calendar-open'),today:()=>berlinDate(new Date()),
 request:(month,signal)=>api<MonthDays>('/api/recording-days?month='+month,{signal}),
 select:date=>{dateInput.value=date;void loadDay().catch(e=>notifyError(e.message))}
});
dateInput.addEventListener('change',()=>void loadDay().catch(e=>notifyError(e.message)));
$<HTMLSelectElement>('layout').addEventListener('change',()=>{
 page=0;
 renderCameras();
 saveView()
});
$<HTMLSelectElement>('quality').addEventListener('change',()=>{
 tiles.forEach(t=>{
  t.release()
 });
 update();
 saveView()
});
$<HTMLSelectElement>('speed').addEventListener('change',()=>{
 update();
 saveView()
});
on('rescan',async()=>{setScan(await api<Scan>('/api/scan',{method:'POST',body:JSON.stringify({date:dateInput.value})}))});
on('logout',async()=>{
 if(document.querySelector('[data-dirty="true"]')&&!confirm('Ungespeicherte Änderungen verwerfen und abmelden?'))return;
 for(const draft of document.querySelectorAll<HTMLElement>('[data-dirty]'))draft.dataset.dirty='false';
 stopBackground();
 await api('/api/logout',{method:'POST'});
 location.reload()
});
window.addEventListener('pagehide',stopBackground);
window.addEventListener('pageshow',event=>{
 if(event.persisted&&session){
  pollingReady=true;
  if(!document.hidden)startPolling()
 }
});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){
  stopPolling();
  pause();
  tiles.forEach(t=>t.release())
 }else if(pollingReady)startPolling()
});
const loginForm=initLogin();
let managementInitialized=false;
async function boot(){
 pollingReady=false;
 stopPolling();
 playbackClock.stop();
 $('app').hidden=true;
 $('login').hidden=true;
 const response=await fetch('/api/session');
 if(response.status===401){
  const methods=await api<{local:boolean;oidc:boolean}>('/auth/methods');
  // The server answers again: no further automatic attempt is needed.
  bootRetry.stop();bootRetry.succeeded();
  rememberReturnPage();
  loginForm.hidden=!methods.local;$('oidc-login').hidden=!methods.oidc;$('login-divider').hidden=!(methods.local&&methods.oidc);$('boot-error').hidden=true;$('login').hidden=false;
  // Focus synchronously after revealing the form. Native autofocus on a hidden
  // input can run later in WebKit and steal focus from password entry.
  if(methods.local)loginForm.querySelector<HTMLInputElement>('[name=username]')!.focus();
  return;
 }
 if(!response.ok)throw new Error(`Sitzung konnte nicht geladen werden (${response.status})`);
 session=await response.json();
 $('password-button').hidden=false;
 $('password-button').textContent='Mein Konto';
 accountMenu.open=false;
 // Account, session and administration pages load as a separate chunk after sign-in;
 // it registers its pages before navigation starts. Nothing here depends on the other
 // answers, so all three are fetched at once.
 const [{initManagement},cameraRequest,preferences]=await Promise.all([import('./management'),api<Camera[]>('/api/cameras'),api<unknown>('/api/preferences')]);
 if(!managementInitialized){
  initManagement({api,getSession:()=>session,getCameras:()=>cameras,getCursor:()=>cursor,notify});
  managementInitialized=true
 }
 $('user-name').textContent=session.name;
 $('avatar').dataset.initials=session.name.slice(0,2).toUpperCase();
 document.querySelector('#account-menu summary')!.setAttribute('aria-label','Konto: '+session.name);
 document.querySelector('#account-menu summary')!.setAttribute('title',session.name);
 $('settings-button').hidden=session.role!=='admin';
 $('rescan').hidden=session.role!=='admin';
 dateInput.value=berlinDate(new Date());
 await refreshCameras(Promise.resolve(cameraRequest));
 let stored:unknown;
 try{stored=JSON.parse(localStorage.getItem('cctv-view:'+session.preferenceKey)||'null')}catch{}
 // The previous visit stays the reference for this whole visit; leaving the page records the new one.
 const visitKey='cctv-last-visit:'+session.preferenceKey;
 try{lastVisit=Number(localStorage.getItem(visitKey))||0}catch{}
 const noteVisit=()=>{try{localStorage.setItem(visitKey,String(Math.floor(Date.now()/1000)))}catch{}};
 addEventListener('pagehide',noteVisit);document.addEventListener('visibilitychange',()=>{if(document.hidden)noteVisit()});
 let remote=preferences;
 if(remote===null){
  const legacy=validView(stored,cameras.map(c=>c.id));
  if(legacy.originalQualityVersion!==1){legacy.quality='native';legacy.originalQualityVersion=1}
  let theme='system';try{theme=localStorage.getItem('cctv-theme')||'system'}catch{}
  const initial={...defaultView(),cameras:[...selected],order:[...order],...legacy,theme:legacy.theme||(['system','light','dark'].includes(theme)?theme:'system')};
  try{await api('/api/preferences',{method:'PATCH',headers:{'If-None-Match':'*'},body:JSON.stringify(initial)});remote=initial}
  catch(error){if((error as {status?:number}).status!==412)throw error;remote=await api('/api/preferences')}
 }
 const saved=validView(remote,cameras.map(c=>c.id));
 for(const id of ['layout','quality','speed'] as const)$<HTMLSelectElement>(id).value=saved[id]||defaultView()[id];

 delete state.hotspot;
 Object.assign(state,defaultView(),saved);
 state.theme=saved.theme||'system';
 window.dispatchEvent(new CustomEvent('themecommit',{detail:state.theme}));
 hotspot=saved.hotspot;
 if(saved.cameras)selected=new Set([...saved.cameras,...(saved.order?cameras.filter(c=>!saved.order!.includes(c.id)).map(c=>c.id):[])]);
 if(saved.order)order=[...saved.order,...order.filter(id=>!saved.order!.includes(id))];
 for(const id of ['preload','aspect'] as const)$<HTMLSelectElement>(id).value=state[id];
 $<HTMLInputElement>('grid-columns').value=String(state.columns);
 $<HTMLInputElement>('grid-rows').value=String(state.rows);
 $<HTMLInputElement>('auto-hotspot').checked=state.autoHotspot;
 applyPreferences();
 setTimelineHeight(state.timelineHeight);
 renderCameras();
 await loadDay();
 const initialSnapshot=preferenceSnapshot();
 // Remember the server's known cameras so the next edit also saves newly
 // discovered cameras and their order. Otherwise a deselected new camera
 // would be mistaken for a new addition again after every reload.
 preferenceWriter=new PreferenceWriter({...initialSnapshot,cameras:saved.cameras??initialSnapshot.cameras,order:saved.order??initialSnapshot.order},changes=>api('/api/preferences',{method:'PATCH',body:JSON.stringify(changes),keepalive:true}),preferenceStatus);
 try{localStorage.setItem('cctv-view:'+session.preferenceKey,JSON.stringify(preferenceSnapshot()))}catch{}
 // The pointer hint below the timeline is shown until it has been used once; later visits omit it.
 const hintKey='cctv-timeline-hint';
 try{if(localStorage.getItem(hintKey)==='known')document.documentElement.classList.add('timeline-hint-known')}catch{}
 const noteTimelineUse=()=>{try{localStorage.setItem(hintKey,'known')}catch{}};
 refreshRange=attachTimelineControls(canvas,{bounds:()=>({from,to,cursor,viewStart,viewEnd}),preview:timelinePreview,seek:time=>{noteTimelineUse();seek(time)},zoom:(factor,anchor)=>{noteTimelineUse();zoom(factor,anchor)},seekStep:()=>state.seekStep,pan:(start,end)=>{
  viewStart=start;
  viewEnd=end;
  draw();
  refreshRange()
 }});
 $('boot-error').hidden=true;
 bootRetry.stop();bootRetry.succeeded();
 restoreReturnPage();
 $('app').hidden=false;
 startNavigation(()=>session.role==='admin',pause);
 pollingReady=true;
 if(!document.hidden)startPolling();
}
function showBootError(error:unknown){$('boot-error-message').textContent=(error as Error).message||'Unbekannter Fehler';$('boot-error').hidden=false;bootRetry.start()}
// A shortcut such as /#live must survive the sign-in. Local sign-in reloads the same address;
// single sign-on returns to "/", so the page remembers its target for this tab.
const returnPageKey='cctv-return-page';
function rememberReturnPage(){
 const target=location.hash.slice(1);
 try{if(target)sessionStorage.setItem(returnPageKey,target)}catch{}
}
function restoreReturnPage(){
 let target:string|null=null;
 try{target=sessionStorage.getItem(returnPageKey);sessionStorage.removeItem(returnPageKey)}catch{}
 // Navigation accepts only registered pages; the pattern keeps anything else out of the address.
 if(target&&!location.hash.slice(1)&&/^[a-z0-9/-]{1,64}$/.test(target))history.replaceState(history.state,'','#'+target);
}
async function runBoot(){
 const button=$<HTMLButtonElement>('boot-retry');
 button.disabled=true;
 if(!$('boot-error').hidden)$('boot-error-message').textContent='Verbindung wird hergestellt …';
 try{
  await boot()
 }catch(error){
  showBootError(error)
 }finally{
  button.disabled=false
 }
}
const bootAttemptsKey='cctv-boot-attempts';
const bootRetry=createBootRetry({
 check:async()=>(await fetch('/auth/methods',{cache:'no-store',credentials:'same-origin'})).ok,
 reload:()=>location.reload(),
 status:text=>{const status=$('boot-retry-status');if(status.textContent!==text)status.textContent=text},
 hidden:()=>document.hidden,
 attempts:{
  read:()=>{try{return Number(sessionStorage.getItem(bootAttemptsKey))||0}catch{return 0}},
  write:value=>{try{if(value)sessionStorage.setItem(bootAttemptsKey,String(value));else sessionStorage.removeItem(bootAttemptsKey)}catch{}}
 }
});
addEventListener('online',()=>bootRetry.now());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)bootRetry.now()});
$('boot-retry').addEventListener('click',()=>void runBoot());
void runBoot();

const {applyPreferences}=initPreferencesDialog({
 state,notify,scheduleResize:()=>scheduleResize(),setTimelineHeight:height=>setTimelineHeight(height),
 resetSelection:()=>{selected=new Set(cameras.map(c=>c.id));order=cameras.map(c=>c.id);hotspot=undefined;page=0},
 releaseTiles:()=>tiles.forEach(t=>t.release()),renderCameras:()=>renderCameras(),saveView:()=>saveView(),
 snapshot:()=>({state:structuredClone(state),selected:[...selected],order:[...order],hotspot}),
 restore:value=>{
  const previous=value as {state:ViewState;selected:string[];order:string[];hotspot?:string};
  for(const key of Object.keys(state))delete (state as unknown as Record<string,unknown>)[key];
  Object.assign(state,structuredClone(previous.state));selected=new Set(previous.selected);order=[...previous.order];hotspot=previous.hotspot;
  for(const id of ['layout','quality','speed'] as const)$<HTMLSelectElement>(id).value=state[id];
  window.dispatchEvent(new CustomEvent('themecommit',{detail:state.theme||'system'}));
  setTimelineHeight(state.timelineHeight);applyPreferences();tiles.forEach(t=>t.release());renderCameras();void saveView();
 },
 notifyAction:(message,label,run)=>notify(message,'info',{label,run})
});
$('select-none').after(createReorderToggle('reorder-cameras',()=>reorderMode,()=>{reorderMode=!reorderMode;$('reorder-hint').hidden=!reorderMode;renderCameras()}));
on('select-all',()=>{selected=new Set(cameras.map(c=>c.id));page=0;renderCameras();saveView()});
on('select-none',()=>{selected.clear();page=0;renderCameras();saveView()});
on('page-prev',()=>{page--;renderCameras()});
on('page-next',()=>{page++;renderCameras()});
const scanAll=async()=>{setScan(await api<Scan>('/api/scan',{method:'POST',body:JSON.stringify({date:dateInput.value,all:true})}))};
on('scan-all',scanAll);
on('scan-all-quick',scanAll);
on('rebuild-index',async()=>{
 if(!await confirmAction({title:'Index neu aufbauen',message:'Der abgeleitete Index und alle Vorschaubilder werden gelöscht und neu eingelesen. Kameras und Originalvideos bleiben erhalten.',confirm:'Index neu aufbauen',danger:true}))return;
 pause();
 tiles.forEach(t=>t.release());
 await api('/api/index/rebuild',{method:'POST'});
 records=[];
 await loadDay();
 notify('Index geleert. Der geöffnete Tag wird erneut eingelesen.')
});
initOverview(overview,{bounds:()=>({from,to,cursor,viewStart,viewEnd}),seek,seekStep:()=>state.seekStep,show:(start,end)=>{viewStart=start;viewEnd=end;draw()}});
const setTimelineHeight=initTimelineHeight({get:()=>state.timelineHeight,set:height=>{state.timelineHeight=height},draw,save:saveView});
let observedGridWidth=-1;
new ResizeObserver(([entry])=>{const width=entry.contentRect.width;if(width===observedGridWidth)return;observedGridWidth=width;scheduleResize(true)}).observe($('video-grid'));
// A window that only changes its height can change the fitted grid: a different column count
// rebuilds it, a different width cap only adjusts the columns without touching the pictures.
addEventListener('resize',()=>{
 if(!session||$<HTMLSelectElement>('layout').value!=='auto')return;
 const base=baseGrid()[0],fit=autoFit(base),grid=$('video-grid');
 if((fit?.columns??base)!==(gridFit?.columns??base)){scheduleResize(true);return}
 if(fit?.maxWidth&&fit.maxWidth!==gridFit?.maxWidth){gridFit={...fit,base,count:selected.size};grid.style.gridTemplateColumns=`repeat(${fit.columns},minmax(0,${fit.maxWidth}px))`}
});
async function openRecording(r:SearchResult){
 navigate('recordings');selected.add(r.cameraId);dateInput.value=berlinDate(new Date(r.start*1000));page=0;renderCameras();await loadDay();seek(r.start);
 const cameraIndex=ordered().findIndex(c=>c.id===r.cameraId);if(cameraIndex>=0)page=Math.floor(cameraIndex/visiblePageCapacity());renderCameras();saveView();
}
initSearchPage({cameras:()=>cameras,request:(url,signal)=>api<SearchPage>(url,{signal}),notify,open:openRecording});
// An empty day offers a direct jump to the newest indexed recording instead of a dead end.
on('latest-recording',async()=>{
 const button=$<HTMLButtonElement>('latest-recording');button.disabled=true;
 try{
  const data=await api<SearchPage>('/api/search?order=desc&count=0');
  if(data.results[0])await openRecording(data.results[0]);else notify('Im Index ist noch keine Aufnahme vorhanden.');
 }catch(e){notify((e as Error).message)}finally{button.disabled=false}
});

const shortcutHelp=initShortcutHelp();
on('shortcut-help-open',()=>shortcutHelp.open());
on('shortcut-help-button',()=>shortcutHelp.open());
initPlaybackShortcuts({
 blocked:()=>shortcutHelp.isOpen,enabled:()=>currentPage()==='recordings'&&state.shortcuts&&!!session,
 togglePlay:()=>{if(playing)pause();else play()},pause:()=>{if(playing)pause()},seekBy:seconds=>seek(cursor+seconds),seekDay:end=>seek(end?to-.001:from),seekStep:()=>state.seekStep,
 boundary:seekBoundary,tiles:()=>[...tiles.values()],toggleFullscreen,openHelp:()=>shortcutHelp.open(),notify
});

initCameraBatch({api,notify,cameras:()=>cameras,date:()=>dateInput.value,cameraInput,fromForm:cameraSettings.keepsDraft,discardCamera:cameraEditor.discardCamera,closeForm:cameraSettings.dropDraft,refreshCameras,loadDay:()=>loadDay()});

window.addEventListener('themechange',()=>{timelineView.invalidate();draw()});

document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.defaultPrevented&&currentPage()!=='recordings'&&!document.querySelector('dialog[open]')){e.preventDefault();goBack()}});

