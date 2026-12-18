import {$,api,app,dateInput,layout,speed,state,tiles} from './app-state';
import {shiftDate} from './calendar';
import {visible} from './grid-layout';
import {currentPage} from './navigation';
import {createPlaybackClock} from './playback-clock';
import type {TileContext} from './playback-tile';
import {berlinDate,clamp,clock,dayLabel,nextRecording,recordingAt} from './timeline';
import {draw,updateSliders} from './timeline-page';
import {notify,notifyError} from './toast';
import {renderGrid,toggleFullscreen} from './video-grid';
import {saveView} from './view-preferences';
import {hotspotCandidate} from './view-state';
let loadFromStart:()=>Promise<void>;
/** The day loader depends on playback, so it hands in how to load the date field's day from its start. */
export function connectDayLoader(load:()=>Promise<void>){loadFromStart=load}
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
 if(!visible().some(c=>recordingAt(app.displayedRecords,c.id,app.cursor))){
  const next=nextRecording(app.displayedRecords,visible().map(c=>c.id),app.cursor);
  if(next===undefined){
   notify('Keine weiteren Aufnahmen an diesem Tag.');
   return
  }
  app.cursor=next
 }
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
 update();
 updateSliders(true)
}
export const togglePlay=()=>{if(app.playing)pause();else play()};
export const dayBeingRead=()=>app.scannedDates.includes(dateInput.value);
/** Playback found no further recording on the shown day. */
function dayFinished(){
 if(dateInput.value>=berlinDate(new Date()))return;
 if(dayBeingRead()){
  app.awaitingIndex=true;
  notify('Der Tag wird noch eingelesen. Die Wiedergabe geht danach weiter.')
 }else if(app.cursor<=app.from)notify('An diesem Tag gibt es keine weiteren Aufnahmen. Die Wiedergabe ist angehalten.');
 else void continueNextDay()
}
export function resumePlayback(){
 const ids=visible().map(c=>c.id);
 if(ids.some(id=>recordingAt(app.displayedRecords,id,app.cursor))||nextRecording(app.displayedRecords,ids,app.cursor)!==undefined)play();
 else dayFinished()
}
/** Continues at the start of the following day. Only one day is tried, so a long gap stops playback. */
async function continueNextDay(){
 const next=shiftDate(dateInput.value,1);
 if(next>berlinDate(new Date()))return;
 dateInput.value=next;
 const generation=app.loadGeneration+1;
 try{await loadFromStart()}catch(error){notifyError((error as Error).message);return}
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
let clockDaySecond:number|undefined;
function renderPosition(){
 if(!app.from)return;
 const timestamp=clock(app.cursor),second=Math.floor(app.cursor);
 if($('clock').textContent!==timestamp)$('clock').textContent=timestamp;
 if(second!==clockDaySecond){
  clockDaySecond=second;
  const day=dayLabel(second);
  if($('clock-date').textContent!==day)$('clock-date').textContent=day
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
  if(!visible().some(c=>recordingAt(app.displayedRecords,c.id,app.cursor))){
   const next=nextRecording(app.displayedRecords,visible().map(c=>c.id),app.cursor);
   if(next===undefined){pause();dayFinished();return}app.cursor=next;
  }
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
 togglePlay,seekBy:seconds=>seek(app.cursor+seconds),seekTo:time=>seek(time)
};
