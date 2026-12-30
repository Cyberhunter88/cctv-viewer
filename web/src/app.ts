import {$,api,app,dateInput,layout,on,onSessionExpired,state,tiles} from './app-state';
import {startApp} from './app-boot';
import {initCalendar,shiftDate,type MonthDays} from './calendar';
import {initCameraAlerts} from './camera-alerts';
import {initCameraBatch} from './camera-batch';
import {initCameraEditor} from './camera-editor';
import {renderCameraFilters,type FilterActions} from './camera-filters';
import {initCameraForm} from './camera-form';
import {initCameraList} from './camera-list';
import {initCameraSettings} from './camera-settings';
import {createReorderToggle} from './chip-order';
import {confirmAction} from './confirm-dialog';
import {setControlIcon} from './control-icon';
import {allowPolling,followVisibility,initDayLoader,loadDay,refreshCameras,setScan,stopBackground} from './day-loader';
import {initEventList} from './event-list';
import {enableTileSwipe} from './expanded-tile';
import {initFollow} from './follow-camera';
import {refitGrid,visible} from './grid-layout';
import {initLiveAdmin} from './live-admin';
import {initLivePage} from './live-page';
import {initLogin} from './login';
import {continueReplay,replayLastMinute,showMoment} from './moment';
import {currentPage,goBack,registerPage} from './navigation';
import {placeSpeed,timelineJump,viewOptionsToggle,watchKeyboard} from './phone-layout';
import {onPosition,pause,seek,seekBoundary,seekBy,tileContext,togglePlay,update} from './playback-control';
import {initPlaybackShortcuts} from './playback-shortcuts';
import {popoverMenu} from './popover-menu';
import {initPreferencesDialog} from './preferences-dialog';
import {initSearchPage,type SearchPage,type SearchResult} from './search-page';
import {initShortcutHelp} from './shortcuts';
import {networkSwitched} from './playback-state';
import {connection,currentNetworkQuality} from './tile-source';
import {berlinDate,playbackRecordings} from './timeline';
import {
 bounds,draw,overview,redrawTimeline,scheduleResize,showRange,sinceVisitStart,watchTimelineSize,zoom
} from './timeline-page';
import {initOverview,initTimelineHeight} from './timeline-panel';
import {initToast,notify,notifyError} from './toast';
import {initVideoGrid,renderGrid,toggleFullscreen} from './video-grid';
import {saveView} from './view-preferences';
import type {ViewState} from './view-state';
import type {Scan} from './types';
// Entry point: connects the pages, dialogs and controls. State lives in app-state.ts.

// Keep this order: pages, tiles and dialogs register their document listeners as they are set up.
initVideoGrid({context:tileContext,update});
watchKeyboard();
initFollow();
viewOptionsToggle($('view-options-toggle'));
placeSpeed($('speed'),document.querySelector<HTMLElement>('.timeline-tools')!);
enableTileSwipe(()=>[...document.querySelectorAll<HTMLElement>('#video-grid .camera-tile')]);
const accountMenu=$<HTMLDetailsElement>('account-menu');
accountMenu.querySelector('summary')!.addEventListener('click',e=>{if($('password-button').hidden)e.preventDefault()});
popoverMenu(accountMenu);
popoverMenu($<HTMLDetailsElement>('selection-menu'));
$('logout').addEventListener('click',()=>{accountMenu.open=false});

const livePage=initLivePage({
 api,cameras:()=>app.cameras,preferences:()=>state,save:saveView,admin:()=>app.session?.role==='admin',notify,
 replay:id=>replayLastMinute(id,()=>renderCameras())
});
onSessionExpired(()=>{livePage.stop();pause()});
function cameraViewMode(id:string){
 const edited=(cameraForm.elements.namedItem('id') as HTMLInputElement).value;
 if(edited===id)return (cameraForm.elements.namedItem('viewMode') as HTMLSelectElement).value;
 return app.cameras.find(camera=>camera.id===id)?.viewMode||'single';
}
const liveAdmin=initLiveAdmin({
 api,cameras:()=>app.cameras,viewMode:cameraViewMode,notify,
 changed:()=>{livePage.refresh();void loadCameraLiveStatus()}
});
on('preferences-retry',async()=>{try{await app.preferenceWriter?.flush()}catch{}});

initToast();
// Skip link: moves focus past the navigation to the heading of the visible page.
$('skip-link').addEventListener('click',()=>{
 const pages=[...document.querySelectorAll<HTMLElement>('main,[role=main]')];
 const main=pages.find(node=>!node.hidden&&node.offsetParent!==null);if(!main)return;
 const target=main.querySelector<HTMLElement>('h1,h2')||main;target.tabIndex=-1;target.focus();target.scrollIntoView({block:'start'});
});
initDayLoader({
 camerasChanged:()=>{renderCameras();renderCameraList();livePage.refresh()},
 renderCameraList:()=>renderCameraList(),
 indexChanged:async()=>{await loadScanHistory();void loadStorage()},
 showAlerts:initCameraAlerts(),
 dayLoaded:()=>{eventList.refresh();continueReplay()}
});
const eventList=initEventList(()=>renderCameras());
onPosition(eventList.markPosition);
const cameraFilterActions:FilterActions={
 reorder:(next,focus)=>{app.order=next;renderCameras();focus?.();void saveView()},
 toggle:id=>{if(app.selected.has(id))app.selected.delete(id);else app.selected.add(id);app.page=0;renderCameras();void saveView()}
};
function renderCameras(){
 app.lastHotspotCursor=undefined;
 app.playableRecords=playbackRecordings(app.records,app.cameras);
 const {cameras,order,selected,reorderMode}=app;
 renderCameraFilters($('camera-filters'),{cameras,order,selected,reorderMode},cameraFilterActions);
 $('empty').hidden=app.cameras.length!==0;
 $('timeline-section').hidden=app.cameras.length===0;
 $('playback-controls').hidden=app.cameras.length===0;
 // The grid measures the room beside the timeline and the bars, so they are shown first.
 renderGrid();
 $('add-first').hidden=app.session.role!=='admin';
 eventList.refresh();
 update();
}
watchTimelineSize(renderGrid);
const dialog=$('camera-dialog'),cameraForm=$<HTMLFormElement>('camera-form');
let cameraSaving=false;
const cameraEditor=initCameraEditor(cameraForm);
const {cameraInput}=cameraEditor;
const cameraSettings=initCameraSettings({
 form:cameraForm,dialog,live:liveAdmin,cameras:()=>app.cameras,saving:()=>cameraSaving,
 dirty:cameraEditor.cameraDirty,discard:cameraEditor.discardCamera,markSaved:cameraEditor.markCameraSaved,reset:cameraEditor.resetCamera,
 edit:cameraEditor.editCamera,opened:camera=>cameraFormView.opened(camera),
 enterList:()=>{renderCameraList();void loadScanHistory();void loadCameraLiveStatus();void loadStorage()}
});
const {renderCameraList,loadScanHistory,loadCameraLiveStatus,loadStorage}=initCameraList({
 api,notify,cameras:()=>app.cameras,order:()=>app.order,setOrder:next=>{app.order=next},date:()=>dateInput.value,setScan,
 open:cameraSettings.open,toList:cameraSettings.toList,editing:()=>app.cameras.find(camera=>camera.id===cameraInput().id),
 renderCameras:()=>renderCameras(),saveView:()=>saveView(),refreshCameras:()=>refreshCameras(),loadDay:()=>loadDay()
});
const cameraFormView=initCameraForm({
 form:cameraForm,api,notify:(message,action)=>notify(message,'info',action),
 saving:()=>cameraSaving,setSaving:value=>{cameraSaving=value},input:cameraInput,showLive:cameraSettings.showLive,
 saved:async camera=>{
  cameraEditor.markCameraSaved();
  await refreshCameras();
  cameraEditor.editCamera(app.cameras.find(c=>c.id===camera.id)||camera);
  cameraSettings.saved();
  await loadDay()
 }
});
on('new-camera',()=>cameraSettings.create());
on('close-dialog',goBack);
registerPage('recordings',{element:$('recordings'),title:'Aufnahmen',enter:()=>scheduleResize()});
on('add-first',()=>cameraSettings.create());
document.addEventListener('pageerror',e=>notify((e as CustomEvent<string>).detail));
on('play',togglePlay);
on('skip-back',()=>seekBoundary(-1));
on('skip-forward',()=>seekBoundary(1));
for(const [id,icon,seconds] of [['seek-back','back',-10],['seek-forward','forward',10]] as const){
 setControlIcon($(id),icon);
 on(id,()=>seekBy(seconds))
}
on('zoom-in',()=>zoom(.5));
on('zoom-out',()=>zoom(2));
on('reset-zoom',()=>showRange(app.from,app.to));
$('since-visit').addEventListener('click',()=>{const start=sinceVisitStart();if(start!==undefined)seek(start)});
function changeDate(delta:number){dateInput.value=shiftDate(dateInput.value,delta);return loadDay()}
on('prev-day',()=>changeDate(-1));
on('next-day',()=>changeDate(1));
on('today',()=>{
 dateInput.value=berlinDate(new Date());
 return loadDay(true,undefined,'newest')
});
initCalendar({
 input:dateInput,button:$('calendar-open'),today:()=>berlinDate(new Date()),
 request:(month,signal)=>api<MonthDays>('/api/recording-days?month='+month,{signal}),
 select:date=>{dateInput.value=date;void loadDay().catch(e=>notifyError(e.message))}
});
dateInput.addEventListener('change',()=>void loadDay().catch(e=>notifyError(e.message)));
$<HTMLSelectElement>('layout').addEventListener('change',()=>{
 app.page=0;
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
// "Automatisch" follows the connection: switching between WLAN and mobile data reloads the pictures.
// A new bandwidth estimate on the same network must not interrupt them; it applies from the next clip.
const networkState=()=>({type:connection()?.type,saveData:connection()?.saveData});
let network=networkState();
connection()?.addEventListener('change',()=>{
 const current=networkState();
 if(!networkSwitched(network,current))return;
 network=current;
 if($<HTMLSelectElement>('quality').value!=='adaptive')return;
 const next=currentNetworkQuality();
 tiles.forEach(t=>{
  if(t.record&&t.networkProfile!==next)t.release()
 });
 update()
});
$<HTMLSelectElement>('speed').addEventListener('change',()=>{
 update();
 saveView()
});
const requestScan=async(all=false)=>{
 const wanted=all?{date:dateInput.value,all}:{date:dateInput.value};
 setScan(await api<Scan>('/api/scan',{method:'POST',body:JSON.stringify(wanted)}))
};
on('rescan',()=>requestScan());
on('logout',async()=>{
 if(document.querySelector('[data-dirty="true"]')&&!confirm('Ungespeicherte Änderungen verwerfen und abmelden?'))return;
 for(const draft of document.querySelectorAll<HTMLElement>('[data-dirty]'))draft.dataset.dirty='false';
 stopBackground();
 await api('/api/logout',{method:'POST'});
 location.reload()
});
window.addEventListener('pagehide',stopBackground);
window.addEventListener('pageshow',event=>{
 if(event.persisted&&app.session)allowPolling()
});
document.addEventListener('visibilitychange',followVisibility);
const loginForm=initLogin();
const {applyPreferences}=initPreferencesDialog({
 state,notify,scheduleResize:()=>scheduleResize(),setTimelineHeight:height=>setTimelineHeight(height),
 resetSelection:()=>{
  app.selected=new Set(app.cameras.map(c=>c.id));app.order=app.cameras.map(c=>c.id);
  app.hotspot=undefined;app.page=0
 },
 releaseTiles:()=>tiles.forEach(t=>t.release()),renderCameras:()=>renderCameras(),saveView:()=>saveView(),
 snapshot:()=>({state:structuredClone(state),selected:[...app.selected],order:[...app.order],hotspot:app.hotspot}),
 restore:value=>{
  const previous=value as {state:ViewState;selected:string[];order:string[];hotspot?:string};
  for(const key of Object.keys(state))delete (state as unknown as Record<string,unknown>)[key];
  Object.assign(state,structuredClone(previous.state));
  app.selected=new Set(previous.selected);app.order=[...previous.order];app.hotspot=previous.hotspot;
  for(const id of ['layout','quality','speed'] as const)$<HTMLSelectElement>(id).value=state[id];
  window.dispatchEvent(new CustomEvent('themecommit',{detail:state.theme||'system'}));
  setTimelineHeight(state.timelineHeight);applyPreferences();tiles.forEach(t=>t.release());renderCameras();void saveView();
 },
 notifyAction:(message,label,run)=>notify(message,'info',{label,run})
});
$('select-none').after(createReorderToggle('reorder-cameras',()=>app.reorderMode,()=>{
 app.reorderMode=!app.reorderMode;
 $('reorder-hint').hidden=!app.reorderMode;
 renderCameras()
}));
on('select-all',()=>{app.selected=new Set(app.cameras.map(c=>c.id));app.page=0;renderCameras();saveView()});
on('select-none',()=>{app.selected.clear();app.page=0;renderCameras();saveView()});
on('page-prev',()=>{app.page--;renderCameras()});
on('page-next',()=>{app.page++;renderCameras()});
on('scan-all',()=>requestScan(true));
on('scan-all-quick',()=>requestScan(true));
on('rebuild-index',async()=>{
 if(!await confirmAction({
  title:'Index neu aufbauen',confirm:'Index neu aufbauen',danger:true,
  message:'Der abgeleitete Index und alle Vorschaubilder werden gelöscht und neu eingelesen. '+
   'Kameras und Originalvideos bleiben erhalten.'
 }))return;
 pause();
 tiles.forEach(t=>t.release());
 await api('/api/index/rebuild',{method:'POST'});
 app.records=[];
 await loadDay();
 notify('Index geleert. Der geöffnete Tag wird erneut eingelesen.')
});
initOverview(overview,{
 bounds,seek,seekStep:()=>state.seekStep,
 show:(start,end)=>{app.viewStart=start;app.viewEnd=end;draw()}
});
const setTimelineHeight=initTimelineHeight({
 get:()=>state.timelineHeight,set:height=>{state.timelineHeight=height},draw,save:saveView
});
let observedGridWidth=-1;
new ResizeObserver(([entry])=>{
 const width=entry.contentRect.width;
 if(width===observedGridWidth)return;
 observedGridWidth=width;
 scheduleResize(true)
}).observe($('video-grid'));
// A window that only changes its height can change the fitted grid: a different column count
// rebuilds it, a different width cap only adjusts the columns without touching the pictures.
const refit=()=>{if(app.session&&layout()==='auto'&&refitGrid())scheduleResize(true)};
addEventListener('resize',refit);
// After the listener above, so the button measures the grid that already fits the new window.
timelineJump($<HTMLButtonElement>('timeline-jump'),$('timeline-section'),$('timeline-viewport'),document.querySelector<HTMLElement>('.transport')!);
// A warning or a second row of cameras above the pictures takes room as well; unfolded details do not.
// Measured in the next frame: changing the grid inside the observer would be a resize loop.
let refitFrame=0;
const aboveGrid=new ResizeObserver(()=>{
 cancelAnimationFrame(refitFrame);
 refitFrame=requestAnimationFrame(()=>{if(!$<HTMLDetailsElement>('camera-alerts-details').open)refit()})
});
for(const node of [$('camera-alerts'),document.querySelector('#recordings .archive-controls')!])aboveGrid.observe(node);
const openRecording=async(r:SearchResult)=>{await showMoment(r.cameraId,r.start,renderCameras)};
initSearchPage({cameras:()=>app.cameras,request:(url,signal)=>api<SearchPage>(url,{signal}),notify,open:openRecording});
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
 blocked:()=>shortcutHelp.isOpen,enabled:()=>currentPage()==='recordings'&&state.shortcuts&&!!app.session,
 togglePlay,pause:()=>{if(app.playing)pause()},
 seekBy:seconds=>void seekBy(seconds),seekDay:end=>seek(end?app.to-.001:app.from),seekStep:()=>state.seekStep,
 boundary:direction=>void seekBoundary(direction),tiles:()=>[...tiles.values()],toggleFullscreen,openHelp:()=>shortcutHelp.open(),notify
});

initCameraBatch({
 api,notify,cameras:()=>app.cameras,date:()=>dateInput.value,cameraInput,fromForm:cameraSettings.keepsDraft,
 discardCamera:cameraEditor.discardCamera,closeForm:cameraSettings.dropDraft,refreshCameras,loadDay:()=>loadDay()
});

window.addEventListener('themechange',redrawTimeline);

document.addEventListener('keydown',e=>{
 if(e.key!=='Escape'||e.defaultPrevented||currentPage()==='recordings'||document.querySelector('dialog[open]'))return;
 e.preventDefault();
 goBack()
});
startApp({loginForm,accountMenu,applyPreferences,setTimelineHeight,renderCameras});
