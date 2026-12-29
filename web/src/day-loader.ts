import {$,api,app,dateInput,openZoom,tiles} from './app-state';
import {visible} from './grid-layout';
import {currentPage} from './navigation';
import {connectDayLoader,dayBeingRead,pause,resumePlayback,update} from './playback-control';
import {createPoller} from './poller';
import {renderScanStatus} from './scan-status';
import {berlinDate,clock,dayPosition,playbackRecordings} from './timeline';
import {sameTimeOn} from './berlin-time';
import {renderSinceVisit} from './timeline-page';
import {notifyError} from './toast';
import {refreshDisplayedRecords} from './video-grid';
import type {StorageDisk,StorageLow} from './storage';
import type {Camera,Day,Scan} from './types';
interface DayLoaderOptions{
 /** Draws the camera chips, the grid and the settings list after the cameras were loaded. */
 camerasChanged:()=>void;
 renderCameraList:()=>void;
 /** Updates scan history and storage on the open camera settings. */
 indexChanged:()=>Promise<void>;
 showAlerts:(cameras:Camera[],lowDisks:StorageDisk[])=>void;
 /** Runs after the recordings of the shown day were taken over. */
 dayLoaded:()=>void;
}
let o:DayLoaderOptions;
export function initDayLoader(options:DayLoaderOptions){
 o=options;
 connectDayLoader(at=>loadDay(true,undefined,at));
}
let scanRunning=false,dayLoadPending=false,pollingReady=false;
// A completion observed during a day request may be newer than its recording snapshot.
let scanCompletion=0,loadedScanCompletion=0;
const scanPoller=createPoller({
 request:async signal=>{
  const scan=await api<Scan>('/api/scan',{signal});if(signal.aborted)return;
  const wasRunning=scanRunning;setScan(scan);
  if((wasRunning&&!scan.running)||scanCompletion>loadedScanCompletion){
   await loadDay(false,signal);if(signal.aborted)return;
   // Video counts and latest recordings changed with the index; show them without the slow alert interval.
   await refreshCameraStatus(signal);if(signal.aborted)return;
   if(currentPage()==='admin/cameras')await o.indexChanged()
  }
 },onError:error=>notifyError((error as Error).message)
});
let lowDisks:StorageDisk[]|undefined;
/** Waits for the first answer about the disks; without it a dismissed warning would count as solved. */
function showAlerts(){
 if(app.session.role!=='admin')lowDisks=[];
 if(lowDisks)o.showAlerts(app.cameras,lowDisks)
}
/** Administrators also learn about disks that run full; without an answer the last state stays. */
export async function refreshStorageAlert(signal?:AbortSignal){
 if(app.session.role!=='admin')return;
 try{lowDisks=(await api<StorageLow>('/api/admin/storage/low',{signal})).disks}
 catch{if(signal?.aborted)return;lowDisks??=[]}
 showAlerts()
}
// Camera warnings change slowly; only the status fields are taken over, so the grid stays untouched.
let camerasRefreshed=0;
async function refreshCameraStatus(signal:AbortSignal){
 const current=await api<Camera[]>('/api/cameras',{signal});if(signal.aborted)return;
 camerasRefreshed=Date.now();
 for(const camera of app.cameras){
  const update=current.find(c=>c.id===camera.id);
  if(!update)continue;
  const {alert,sourceStatus,lastRecording,indexedVideos}=update;
  Object.assign(camera,{alert,sourceStatus,lastRecording,indexedVideos})
 }
 showAlerts();
 void refreshStorageAlert(signal);
 if(currentPage()==='admin/cameras')o.renderCameraList()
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
/** Polls while the page is visible, beginning now. */
export function allowPolling(){pollingReady=true;if(!document.hidden)startPolling()}
/** No polling until allowPolling(), for example while signing in. */
export function forbidPolling(){pollingReady=false;stopPolling()}
export function stopBackground(){forbidPolling();pause();tiles.forEach(t=>t.release())}
/** Pauses everything in a hidden page and resumes polling when it is shown again. */
export function followVisibility(){
 if(document.hidden){
  stopPolling();
  pause();
  tiles.forEach(t=>t.release())
 }else if(pollingReady)startPolling()
}
export function setScan(scan:Scan){
 scanRunning=scan.running;
 app.scannedDates=[...(scan.running?[scan.date]:[]),...(scan.queue||[]).map(job=>job.date)];
 scanCompletion=scan.completion??scanCompletion;
 renderScanStatus(scan,id=>app.cameras.find(c=>c.id===id)?.name);
}
/** Moves the untouched position to the place the day was opened for. */
function arrive(date:string,place:string){
 const wanted=place==='first'||place==='newest'?place:sameTimeOn(date,place,app.from,app.to);
 app.cursor=dayPosition(app.displayedRecords,visible().map(c=>c.id),app.from,wanted);
 app.arrival={cursor:app.cursor,place,reading:dayBeingRead()}
}
/** A chosen time of day is kept on other days; otherwise today opens at its newest recording. */
function nextPlace(date:string,moved:boolean){
 if(moved)return clock(app.cursor);
 const {place}=app.arrival;
 return place!=='first'&&place!=='newest'?place:date===berlinDate(new Date())?'newest':'first'
}
/**
 * Loads the day of the date field. Without "at" the position follows nextPlace(); "midnight" is
 * used by playback that runs on into the next day.
 */
export async function loadDay(reset=true,signal?:AbortSignal,at?:'midnight'|'newest'){
 // A scan refresh must not supersede an explicit date change or its reset.
 if(!reset&&dayLoadPending)return;
 const generation=reset?++app.loadGeneration:app.loadGeneration,date=dateInput.value,completionAtStart=scanCompletion;
 if(reset){dayLoadPending=true;pause();tiles.forEach(t=>t.release())}
 try{
  const data=await api<Day>('/api/day?date='+encodeURIComponent(date)+(reset?'':'&refresh=1'),{signal});
  if(signal?.aborted||generation!==app.loadGeneration||date!==dateInput.value)return;
  // A day opened while it was still being read starts at midnight; once its first recordings
  // arrive, an untouched position moves to them like a fresh load of the day would.
  const ids=new Set(visible().map(c=>c.id)),moved=app.from>0&&app.cursor!==app.arrival.cursor;
  const sameDay=app.from===data.from,untouched=!reset&&!app.playing&&!app.awaitingIndex&&!moved;
  const untouchedEmptyDay=untouched&&!app.displayedRecords.some(r=>ids.has(r.cameraId));
  loadedScanCompletion=completionAtStart;
  app.records=data.recordings;app.playableRecords=playbackRecordings(app.records,app.cameras);
  app.from=data.from;app.to=data.to;
  setScan(data.scan);refreshDisplayedRecords();
  if(reset){
   app.viewStart=app.from;app.viewEnd=app.to;
   if(at==='midnight'){app.cursor=app.from;app.arrival={cursor:app.from,place:'first',reading:dayBeingRead()}}
   else if(at)arrive(date,at);
   // Reloading the shown day, for example after a camera was saved, does not move a chosen position.
   else if(!sameDay||!moved)arrive(date,nextPlace(date,moved))
  }else if(untouchedEmptyDay||untouched&&app.arrival.reading&&app.arrival.place!=='first')arrive(date,app.arrival.place);
  $('recording-count').textContent=`${app.records.length} Aufnahmen · ${app.cameras.length} Kameras`;
  $('latest-recording').hidden=app.records.length>0||!app.cameras.length;
  renderSinceVisit();update();app.refreshRange();
  if(!reset&&app.awaitingIndex&&!dayBeingRead()){
   app.awaitingIndex=false;
   if(currentPage()==='recordings'&&!document.hidden)resumePlayback()
  }
  o.dayLoaded()
 }finally{if(reset&&generation===app.loadGeneration)dayLoadPending=false}
}
export async function refreshCameras(request=api<Camera[]>('/api/cameras')){
 const previous=new Set(app.cameras.map(c=>c.id));
 app.cameras=await request;
 camerasRefreshed=Date.now();showAlerts();void refreshStorageAlert();
 for(const id of openZoom)if(!app.cameras.some(c=>c.id===id&&c.viewMode==='dual'))openZoom.delete(id);
 const added=app.cameras.filter(c=>!app.order.includes(c.id)).map(c=>c.id);
 app.order=[...app.order.filter(id=>app.cameras.some(c=>c.id===id)),...added];
 for(const c of app.cameras)if(!previous.has(c.id))app.selected.add(c.id);
 for(const id of app.selected)if(!app.cameras.some(c=>c.id===id))app.selected.delete(id);
 o.camerasChanged()
}
