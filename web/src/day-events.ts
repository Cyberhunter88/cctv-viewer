import {coverage,type Recording} from './timeline.ts';

/** Recordings of one camera that follow each other without a pause, as the timeline draws them. */
export interface DayEvent {
 cameraId:string;start:number;end:number;
 /** First recording, whose preview stands for the event, and the number of recordings in it. */
 recordingId:string;count:number;
}
interface EventCamera {id:string;viewMode?:string}
export type EventOrder='desc'|'asc';

/** Events of the given cameras within a day. Paired cameras count their wide view only. */
export function dayEvents(records:Recording[],cameras:EventCamera[],from:number,to:number,order:EventOrder):DayEvent[]{
 const own=new Map<string,Recording[]>();
 for(const camera of cameras)own.set(camera.id,[]);
 const dual=new Set(cameras.filter(c=>c.viewMode==='dual').map(c=>c.id));
 for(const r of records)if(r.kind!=='image'&&r.start<to&&r.start+r.duration>from&&(!dual.has(r.cameraId)||r.view==='wide'))own.get(r.cameraId)?.push(r);
 const events:DayEvent[]=[];
 for(const [cameraId,list] of own){
  const ranges=coverage(records,cameraId,from,to,dual.has(cameraId)?'wide':undefined).map(range=>({...range,cameraId,recordingId:'',count:0}));
  let at=0;
  for(const r of list.sort((a,b)=>a.start-b.start)){
   while(at<ranges.length-1&&r.start>=ranges[at+1].start)at++;
   const event=ranges[at];
   if(!event)break;
   event.recordingId||=r.id;event.count++
  }
  events.push(...ranges)
 }
 const position=new Map(cameras.map((c,i)=>[c.id,i])),sign=order==='asc'?1:-1;
 return events.sort((a,b)=>sign*(a.start-b.start)||position.get(a.cameraId)!-position.get(b.cameraId)!);
}
