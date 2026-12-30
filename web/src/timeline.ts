export interface Recording {id:string;cameraId:string;view?:string;start:number;duration:number;codec:string;container?:string;kind?:'video'|'image'}
// Unclassified dual recordings remain available for diagnostics, but cannot play
// in either tile and must not fill gaps or become navigation targets.
export function playbackRecordings(records:Recording[],cameras:{id:string;viewMode?:string}[]):Recording[]{
 const modes=new Map(cameras.map(c=>[c.id,c.viewMode]));
 return records.filter(r=>r.kind!=='image'&&modes.has(r.cameraId)&&(modes.get(r.cameraId)!=='dual'||r.view==='wide'||r.view==='zoom'));
}
// Hidden zoom clips must not become timeline or navigation targets.
export function displayedRecordings(records:Recording[],cameras:{id:string;viewMode?:string;supportsZoom?:boolean}[],openZoom:ReadonlySet<string>):Recording[]{
 const modes=new Map(cameras.map(c=>[c.id,c]));
 return records.filter(r=>{const c=modes.get(r.cameraId);return c&&(c.viewMode!=='dual'||r.view==='wide'||r.view==='zoom'&&c.supportsZoom!==false&&openZoom.has(c.id))});
}
export function firstRecordingStart(records:Recording[],fallback:number):number{
 let start=Infinity;for(const r of records)start=Math.min(start,r.start);return start===Infinity?fallback:Math.max(fallback,start);
}
/** Where a day opens: at its first or newest recording, or at a point in time. */
export type DayPosition='first'|'newest'|number;
/**
 * Position on a loaded day. A point in time stays when a camera recorded then; otherwise it
 * moves to the next recording or, late in the day, to the start of the last one before it.
 */
export function dayPosition(records:Recording[],cameras:string[],from:number,wanted:DayPosition):number{
 const own=records.filter(r=>r.kind!=='image'&&cameras.includes(r.cameraId));
 if(wanted==='first')return firstRecordingStart(own,from);
 const time=wanted==='newest'?Infinity:wanted;
 let next=Infinity,last=-Infinity;
 for(const r of own){
  if(wanted!=='newest'&&r.start<=time&&r.start+r.duration>time)return time;
  if(r.start>time)next=Math.min(next,r.start);else last=Math.max(last,r.start)
 }
 if(next<Infinity)return next;
 if(last>-Infinity)return Math.max(from,last);
 return wanted==='newest'?from:time
}
type CameraIndex={records:Recording[];maxEnd:number[]};
const indexes=new WeakMap<Recording[],Map<string,CameraIndex>>();
// Day arrays are immutable after loading. Cache sorted intervals once per response.
function index(records:Recording[]):Map<string,CameraIndex>{
 let cached=indexes.get(records);
 if(cached)return cached;
 cached=new Map();
 for(const r of records){
  if(r.kind==='image')continue;
  for(const key of [r.cameraId,...(r.view?[r.cameraId+"\0"+r.view]:[])]){
   let camera=cached.get(key);
   if(!camera){
    camera={records:[],maxEnd:[]};
    cached.set(key,camera)
   }
   camera.records.push(r)
  }
 }
 for(const camera of cached.values()){
  camera.records.sort((a,b)=>a.start-b.start||b.id.localeCompare(a.id));
  let end=-Infinity;
  for(const r of camera.records){
   end=Math.max(end,r.start+r.duration);
   camera.maxEnd.push(end)
  }
 }
 indexes.set(records,cached);
 return cached;
}
function upperBound(records:Recording[],time:number):number{let lo=0,hi=records.length;while(lo<hi){const mid=(lo+hi)>>>1;if(records[mid].start<=time)lo=mid+1;else hi=mid}return lo}
export function recordingAt(records:Recording[],camera:string,time:number,view?:string):Recording|undefined {
 const data=index(records).get(view?camera+"\0"+view:camera);
 if(!data)return;
 for(let i=upperBound(data.records,time)-1;i>=0&&data.maxEnd[i]>time;i--){
  const r=data.records[i];
  if(r.start+r.duration>time)return r
 }
}
export function nextRecording(records:Recording[],cameras:string[],time:number):number|undefined {
 let next=Infinity;
 const data=index(records);
 for(const id of cameras){
  const sorted=data.get(id)?.records;
  if(sorted){
   const r=sorted[upperBound(sorted,time)];
   if(r)next=Math.min(next,r.start)
  }
 }
 return next===Infinity?undefined:next;
}
/**
 * Where playback goes on from a position: the position itself while something is recorded there,
 * otherwise the next recording, or undefined without one. With a leading camera only its
 * recordings count. Its pauses under a minute still play while another camera records, because
 * they belong to one interval in the timeline and every jump makes the other pictures reload.
 */
export function playbackPosition(records:Recording[],cameras:string[],time:number,lead?:string):number|undefined{
 const recorded=(id:string)=>recordingAt(records,id,time)!==undefined;
 if(lead===undefined)return cameras.some(recorded)?time:nextRecording(records,cameras,time);
 if(recorded(lead))return time;
 const next=nextRecording(records,[lead],time);
 return next!==undefined&&next-time<60&&cameras.some(recorded)?time:next
}
/**
 * Where an empty tile can jump: the next recording of its camera (and view) after the
 * cursor, otherwise the start of the last one before it. Undefined without any recording.
 */
export function tileJumpTarget(records:Recording[],camera:string,time:number,view?:string):{time:number;next:boolean}|undefined{
 const sorted=index(records).get(view?camera+"\0"+view:camera)?.records;
 if(!sorted?.length)return;
 const position=upperBound(sorted,time);
 if(position<sorted.length)return{time:sorted[position].start,next:true};
 return{time:sorted[position-1].start,next:false};
}
/**
 * Recordings that began after the last visit on the shown day. Only a visit within the day
 * counts: when it lies before the day, every recording would be "new" and the hint says nothing.
 */
export function sinceVisit(records:Recording[],visit:number,from:number,to:number):{count:number;first:number}|undefined{
 if(!visit||visit<from||visit>=to)return;
 let count=0,first=Infinity;
 for(const r of records)if(r.kind!=='image'&&r.start>=visit){count++;first=Math.min(first,r.start)}
 return count?{count,first}:undefined;
}
export interface Gap{start:number;end:number}
// Uncovered intervals between two recordings of one camera, clipped to the window.
// Time before the first and after the last recording is not a gap: the camera may simply not have run.
export function gaps(records:Recording[],camera:string,from:number,to:number,minSeconds=60):Gap[]{
 const data=index(records).get(camera);if(!data)return[];
 const out:Gap[]=[];let covered=-Infinity;
 for(const r of data.records){
  if(covered!==-Infinity&&r.start-covered>=minSeconds){const start=Math.max(covered,from),end=Math.min(r.start,to);if(end>start)out.push({start,end})}
  covered=Math.max(covered,r.start+r.duration);
 }
 return out;
}
/**
 * Recorded intervals of one camera (and view), clipped to the window. Clips that follow each other
 * with less than minSeconds between them form one interval, so every pause is either part of an
 * interval or reported by gaps().
 */
export function coverage(records:Recording[],camera:string,from:number,to:number,view?:string,minSeconds=60):Gap[]{
 const data=index(records).get(view?camera+"\0"+view:camera);if(!data)return[];
 const out:Gap[]=[];let current:Gap|undefined;
 for(const r of data.records){
  const end=r.start+r.duration;
  if(current&&r.start-current.end<minSeconds)current.end=Math.max(current.end,end);
  else out.push(current={start:r.start,end});
 }
 return out.filter(range=>range.start<to&&range.end>from).map(range=>({start:Math.max(range.start,from),end:Math.min(range.end,to)}));
}
export function latestStartBetween(records:Recording[],camera:string,from:number,to:number):Recording|undefined{
 const data=index(records).get(camera);
 if(!data)return;
 const r=data.records[upperBound(data.records,to)-1];
 return r&&r.start>from?r:undefined
}
export function clamp(value:number,min:number,max:number):number{return Math.max(min,Math.min(max,value))}
const dateFormatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
const clockFormatter=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',second:'2-digit'});
export function berlinDate(date:Date):string{return dateFormatter.format(date)}
export function clock(time:number):string{return clockFormatter.format(new Date(time*1000))}
const dayFormatter=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',weekday:'short',day:'2-digit',month:'2-digit'});
/** Short weekday and date beside a clock, e.g. "Mi., 14.10.". */
export function dayLabel(time:number):string{return dayFormatter.format(new Date(time*1000))}
/** Index of the camera row at a vertical timeline position, or -1 outside the recording bars. Matches the layout drawn by the timeline view. */
export function timelineRowAt(y:number,count:number):number{const index=Math.floor((y-39)/34);return index>=0&&index<count&&y-39-index*34<23?index:-1}
// Keyboard targets of the timeline sliders. They work regardless of the global
// single-key shortcuts setting, because the slider is the keyboard alternative to the pointer.
export function keyboardSeekTarget(key:string,shift:boolean,cursor:number,from:number,to:number,step:number):number|undefined{
 const end=Math.max(from,to-.001);
 switch(key){
  case 'ArrowLeft':case 'ArrowDown':return clamp(cursor-(shift?60:step),from,end);
  case 'ArrowRight':case 'ArrowUp':return clamp(cursor+(shift?60:step),from,end);
  case 'PageDown':return clamp(cursor-60,from,end);
  case 'PageUp':return clamp(cursor+60,from,end);
  case 'Home':return from;
  case 'End':return end;
 }
 return undefined;
}
