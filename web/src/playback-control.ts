import {$,api,app,dateInput,layout,speed,state,tiles} from './app-state';
import {shiftDate} from './calendar';
import {enlargedCamera,followAllFor,followedCamera,leadingCameras} from './follow-camera';
import {visible} from './grid-layout';
import {currentPage} from './navigation';
import {createPlaybackClock} from './playback-clock';
import type {TileContext} from './playback-tile';
import {berlinDate,clamp,clock,dayLabel,playbackPosition} from './timeline';
import {draw,updateSliders} from './timeline-page';
import {notify,notifyError} from './toast';
import {renderGrid,toggleFullscreen} from './video-grid';
import {saveView} from './view-preferences';
import {eventBoundary,eventStarts,hotspotCandidate} from './view-state';
type LoadDate=(at:'midnight'|'newest')=>Promise<void>;
let loadDate:LoadDate;
/** The day loader depends on playback, so it hands in how to load the date field's day. */
export function connectDayLoader(load:LoadDate){loadDate=load}
// Beside an enlarged picture no other camera is seen, so even its short pauses are skipped.
const nextPosition=()=>{
 const shown=enlargedCamera()?leadingCameras():visible().map(c=>c.id);
 return playbackPosition(app.displayedRecords,shown,app.cursor,followedCamera()?.id)
};
/** Start of a message about missing recordings; names the camera that playback follows. */
const thisDayHas=()=>{const camera=followedCamera();return camera?`Von „${camera.name}“ gibt es an diesem Tag`:'An diesem Tag gibt es'};
export function pause(){
 app.playing=app.awaitingIndex=false;
 playbackClock.stop();
 $('play').textContent='▶';
 $('play').setAttribute('aria-label','Abspielen');
 tiles.forEach(t=>{t.paused();t.setPlaying(false)});
 renderPosition()
}
export function play(){
 if(!app.playableRecords.length||!visible().length){
  notify('Für diese Auswahl sind keine Aufnahmen vorhanden.');
  return
 }
 const position=nextPosition();
 if(position===undefined){
  notify(thisDayHas()+' keine weiteren Aufnahmen.');
  return
 }
 app.cursor=position;
 app.playing=true;app.awaitingIndex=false;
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
export function seek(time:number){
 if(app.playing&&app.to&&time>=app.to-.001)pause();
 app.awaitingIndex=false;
 playbackClock.reset();
 app.lastHotspotCursor=undefined;
 app.cursor=clamp(time,app.from,app.to-.001);
 // A chosen position counts as such even where the day was opened.
 app.arrival.cursor=NaN;
 update();
 updateSliders(true)
}
let crossing=false;
/** Opens the neighbouring day; false without one or when something else was chosen meanwhile. */
async function openNeighbour(direction:1|-1):Promise<boolean>{
 const previous=dateInput.value,date=shiftDate(previous,direction);
 if(crossing)return false;
 if(date>berlinDate(new Date())){notify('Neuere Aufnahmen gibt es noch nicht.');return false}
 crossing=true;dateInput.value=date;
 const generation=app.loadGeneration+1;
 try{await loadDate(direction>0?'midnight':'newest')}
 catch(error){
  if(generation===app.loadGeneration)dateInput.value=previous;
  notifyError((error as Error).message);
  return false
 }finally{crossing=false}
 return generation===app.loadGeneration&&currentPage()==='recordings'
}
/** Jumps by seconds and continues on the neighbouring day beyond midnight. */
export async function seekBy(seconds:number){
 const target=app.cursor+seconds,direction=target<app.from?-1:target>=app.to?1:0;
 if(!direction||!app.from){seek(target);return}
 // While the neighbouring day loads, further presses would still count from the old one.
 if(crossing)return;
 const wasPlaying=app.playing;
 if(direction>0&&dateInput.value>=berlinDate(new Date())){seek(target);return}
 if(!await openNeighbour(direction))return;
 seek(target);
 if(wasPlaying)resumePlayback()
}
/** Jumps to the start of the previous or next event, if necessary on the neighbouring day. */
export async function seekEvent(direction:1|-1){
 const starts=()=>eventStarts(app.displayedRecords,leadingCameras(),app.from,app.to);
 // While playing, the start of the current event slips away, so a second press goes on to the one before.
 const time=eventBoundary(starts(),app.cursor,direction,app.playing?2:.01);
 if(time!==undefined){seek(time);return}
 if(!app.from||!leadingCameras().length||!await openNeighbour(direction))return;
 const points=starts();
 // The untouched position still follows the index, so a day that is being read needs no jump.
 if(!points.length){notify(dayBeingRead()?'Der Tag wird noch eingelesen.':thisDayHas()+' keine Aufnahmen.');return}
 const target=direction>0?points[0]:points.at(-1)!;
 // The day before already opens at its newest recording, which often is the start of its last event.
 if(target!==app.cursor&&(direction>0||!dayBeingRead()))seek(target)
}
export const togglePlay=()=>{if(app.playing)pause();else play()};
export const dayBeingRead=()=>app.scannedDates.includes(dateInput.value);
/** Playback found no further recording on the shown day. */
function dayFinished(){
 if(dateInput.value>=berlinDate(new Date()))return;
 if(dayBeingRead()){
  app.awaitingIndex=true;
  notify('Der Tag wird noch eingelesen. Die Wiedergabe geht danach weiter.')
 }else if(app.cursor<=app.from)notify(thisDayHas()+' keine weiteren Aufnahmen. Die Wiedergabe ist angehalten.');
 else void continueNextDay()
}
export function resumePlayback(){
 if(nextPosition()!==undefined)play();
 else dayFinished()
}
/** Continues at the start of the following day. Only one day is tried, so a long gap stops playback. */
async function continueNextDay(){
 const next=shiftDate(dateInput.value,1);
 if(next>berlinDate(new Date()))return;
 dateInput.value=next;
 const generation=app.loadGeneration+1;
 try{await loadDate('midnight')}catch(error){notifyError((error as Error).message);return}
 // Another date, a jump or another page meanwhile wins over the continuation.
 if(generation===app.loadGeneration&&currentPage()==='recordings'&&!document.hidden&&!app.playing&&app.cursor===app.from)resumePlayback()
}
function synchronizeTiles(){
 if(!app.from)return;
 if(state.autoHotspot&&layout()==='hotspot'){
  const last=app.lastHotspotCursor,advanced=app.playing&&last!==undefined&&app.cursor>=last;
  const candidate=hotspotCandidate(app.displayedRecords,visible().map(c=>c.id),app.cursor,advanced?last:undefined);
  if(candidate&&candidate!==app.hotspot){app.hotspot=candidate;renderGrid()}
 }
 app.lastHotspotCursor=app.cursor;const timestamp=clock(app.cursor);tiles.forEach(t=>t.update(timestamp));
}
let clockDaySecond:number|undefined,positionChanged=()=>{};
/** Calls back whenever the position reaches another second. */
export function onPosition(callback:()=>void){positionChanged=callback}
function renderPosition(){
 if(!app.from)return;
 const timestamp=clock(app.cursor),second=Math.floor(app.cursor);
 if($('clock').textContent!==timestamp)$('clock').textContent=timestamp;
 if(second!==clockDaySecond){
  clockDaySecond=second;
  const day=dayLabel(second);
  if($('clock-date').textContent!==day)$('clock-date').textContent=day;
  positionChanged()
 }
 draw();
 app.refreshRange();
 updateSliders()
}
export function update(){synchronizeTiles();renderPosition()}
export const playbackClock=createPlaybackClock({
 advance:seconds=>{
  const matching=[...tiles.values()].filter(t=>t.current());
  if(matching.length&&!matching.some(t=>t.failed||!t.loading&&t.video.readyState>=2))return;
  app.cursor+=seconds*speed();
  if(app.cursor>=app.to){app.cursor=app.to-.001;pause();void continueNextDay();return}
  const position=nextPosition();
  if(position===undefined){pause();dayFinished();return}
  app.cursor=position;
  // A zoomed timeline follows the position once it leaves the visible part.
  const width=app.viewEnd-app.viewStart;
  if(app.cursor>app.viewEnd&&width<app.to-app.from){
   app.viewStart=clamp(app.cursor-width/4,app.from,app.to-width);
   app.viewEnd=app.viewStart+width
  }
 },
 synchronize:synchronizeTiles,render:renderPosition
});
export const tileContext:TileContext={
 state,cursor:()=>app.cursor,playing:()=>app.playing,speed,quality:()=>$<HTMLSelectElement>('quality').value,
 recordings:()=>app.records,playableRecordings:()=>app.playableRecords,
 audioTile:()=>app.audioTile,setAudioTile:tile=>{app.audioTile=tile},
 selectHotspot:id=>{
  app.hotspot=id;state.autoHotspot=false;$<HTMLInputElement>('auto-hotspot').checked=false;
  renderGrid();void saveView()
 },
 toggleFullscreen,notify,request:api,
 togglePlay,seekBy:seconds=>void seekBy(seconds),seekTo:(time,cameraId)=>{followAllFor(cameraId);seek(time)}
};
