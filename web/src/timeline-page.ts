import {$,app,state} from './app-state';
import {chosenCamera} from './follow-camera';
import {visible} from './grid-layout';
import {createTimelineView} from './timeline-view';
import {clamp,clock,recordingAt,sinceVisit,timelineRowAt} from './timeline';
export const canvas=$<HTMLCanvasElement>('timeline'),overview=$<HTMLCanvasElement>('overview');
const timelineView=createTimelineView(canvas,overview);
// Preview frames are cached in ten-second steps; the start of a recording reuses its regular preview.
export function timelinePreview(time:number,y:number){
 if(!state.showThumbnails)return undefined;
 const camera=visible()[timelineRowAt(y,visible().length)],record=camera&&recordingAt(app.displayedRecords,camera.id,time);
 if(!record||record.kind==='image')return undefined;
 const offset=Math.floor(clamp(time-record.start,0,Math.max(0,record.duration-.001))/10)*10;
 return '/api/recordings/'+encodeURIComponent(record.id)+'/thumbnail'+(offset?'?t='+offset:'');
}
export const timelineTrack=timelineView.track;
/** Day, position and visible part, as the timeline controls expect them. */
export const bounds=()=>({from:app.from,to:app.to,cursor:app.cursor,viewStart:app.viewStart,viewEnd:app.viewEnd});
export function draw(){
 timelineView.draw({
  ...bounds(),cameras:visible(),overviewCamera:chosenCamera()?.id,records:app.displayedRecords,height:state.timelineHeight,since:newSinceVisit?app.lastVisit:undefined
 })
}
/** Redraws with the colours of a changed theme. */
export function redrawTimeline(){timelineView.invalidate();draw()}
// Recordings that arrived since the last visit: a hint below the timeline and a mark in it.
let newSinceVisit:{count:number;first:number}|undefined;
export function renderSinceVisit(){
 newSinceVisit=sinceVisit(app.playableRecords,app.lastVisit,app.from,app.to);
 const button=$<HTMLButtonElement>('since-visit');button.hidden=!newSinceVisit;
 if(newSinceVisit)button.textContent=`${newSinceVisit.count} neu seit ${clock(app.lastVisit).slice(0,5)} Uhr`;
}
export const sinceVisitStart=()=>newSinceVisit?.first;
/** Shows another part of the day. */
export function showRange(start:number,end:number){app.viewStart=start;app.viewEnd=end;draw();app.refreshRange()}
export function zoom(factor:number,anchor=app.cursor){
 const span=clamp((app.viewEnd-app.viewStart)*factor,300,app.to-app.from),start=clamp(anchor-span/2,app.from,app.to-span);
 showRange(start,start+span)
}
// The timeline canvases are sliders. Their value is not updated while playing,
// otherwise screen readers would announce every second of a focused slider.
let sliderText='';
export function updateSliders(force=false){
 if(!app.from||app.playing&&!force)return;
 const text=clock(app.cursor)+' Uhr';
 if(text===sliderText&&!force)return;
 sliderText=text;
 for(const slider of [canvas,overview]){
  slider.setAttribute('aria-valuemin',String(Math.floor(app.from)));
  slider.setAttribute('aria-valuemax',String(Math.ceil(app.to)));
  slider.setAttribute('aria-valuenow',String(Math.round(app.cursor)));
  slider.setAttribute('aria-valuetext',text)
 }
}
// Resize callbacks only schedule work: changing an observed layout inside the
// callback causes undelivered notifications in WebKit, especially for paired tiles.
let resizeFrame=0,gridResizePending=false,rebuildGrid=()=>{};
/** Redraws the timelines whenever their width changes; the grid is rebuilt through the callback. */
export function watchTimelineSize(rebuild:()=>void){
 rebuildGrid=rebuild;
 for(const element of [canvas.parentElement!,overview])new ResizeObserver(()=>scheduleResize()).observe(element)
}
export function scheduleResize(gridChanged=false){
 gridResizePending ||= gridChanged;if(resizeFrame)return;
 resizeFrame=requestAnimationFrame(()=>{
  resizeFrame=0;const rebuild=gridResizePending;gridResizePending=false;
  if(!app.session||!app.from)return;
  if(rebuild)rebuildGrid();
  draw();app.refreshRange()
 });
}
