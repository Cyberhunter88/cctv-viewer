import {clamp,coverage,recordingAt,latestStartBetween,type Recording} from './timeline.ts';
export const layouts=['auto','1x1','2x1','2x2','3x2','3x3','4x3','4x4','hotspot','custom'];
/** Where name and time sit on a camera picture: away from the camera's own overlay, or only on demand. */
export type TileLabels='top-left'|'top-right'|'hover';
export const tileLabelChoices:TileLabels[]=['top-left','top-right','hover'];
export interface ViewState {liveCameras?:string[];liveOrder?:string[];liveLayout?:string;theme?:'system'|'light'|'dark';cameras:string[];order:string[];layout:string;quality:string;speed:string;preload:string;aspect:string;columns:number;rows:number;autoHotspot:boolean;collapsed:boolean;originalQualityVersion?:number;adaptiveQualityVersion?:number;timelineHeight:number;hotspot?:string;showTimestamps:boolean;showOverview:boolean;showThumbnails:boolean;shortcuts:boolean;seekStep:number;tileLabels:TileLabels}
export function validView(value:unknown,ids:string[]):Partial<ViewState>{
 if(!value||typeof value!=='object')return {};
 const v=value as Partial<ViewState>,out:Partial<ViewState>={};
 for(const key of ['cameras','order','liveCameras','liveOrder'] as const)if(Array.isArray(v[key])&&v[key]!.every(id=>typeof id==='string'))out[key]=[...new Set(v[key]!.filter(id=>ids.includes(id)))];
 if(['system','light','dark'].includes(v.theme||''))out.theme=v.theme;
 const legacy:Record<string,string>={'1':'1x1','4':'2x2','9':'3x3'};
 const layout=legacy[v.layout||'']||v.layout;if(layouts.includes(layout||''))out.layout=layout;
 if(['auto','1x1','2x2','3x3','4x4'].includes(v.liveLayout||''))out.liveLayout=v.liveLayout;
 const quality=v.quality==='compatible'?'balanced':v.quality==='auto'?'native':v.quality;
 // "Automatisch" replaced "Original" as the default; a later choice of "Original" is kept.
 if(['adaptive','native','balanced','fast'].includes(quality||''))out.quality=quality==='native'&&v.adaptiveQualityVersion!==1?'adaptive':quality;
 if(['0.25','0.5','1','2','4','8','16'].includes(v.speed||''))out.speed=v.speed;
 if(['metadata','auto'].includes(v.preload||''))out.preload=v.preload;
 if(['4/3','16/9','auto','fill'].includes(v.aspect||''))out.aspect=v.aspect;
 for(const key of ['columns','rows'] as const)if(Number.isInteger(v[key])&&v[key]!>=1&&v[key]!<=8)out[key]=v[key];
 for(const key of ['autoHotspot','collapsed','showTimestamps','showOverview','showThumbnails','shortcuts'] as const)if(typeof v[key]==='boolean')out[key]=v[key];
 if(v.originalQualityVersion===1)out.originalQualityVersion=1;
 if(v.adaptiveQualityVersion===1)out.adaptiveQualityVersion=1;
 if(typeof v.hotspot==='string'&&ids.includes(v.hotspot))out.hotspot=v.hotspot;
 if([5,10,30].includes(v.seekStep!))out.seekStep=v.seekStep;
 if(tileLabelChoices.includes(v.tileLabels!))out.tileLabels=v.tileLabels;
 if(Number.isFinite(v.timelineHeight))out.timelineHeight=clamp(v.timelineHeight!,100,650);
 return out;
}
/** Narrowest readable picture. Where the timeline would need smaller ones, it stays below the fold. */
const MIN_PICTURE=260;
export function gridSize(layout:string,columns:number,rows:number,count:number,width:number,dual=false):[number,number]{
 const narrow=width<600,minimum=dual?488:MIN_PICTURE;
 const maxColumns=Math.max(1,Math.floor((width+12)/(minimum+12)));
 let c:number,r:number;
 if(layout==='custom'){c=clamp(Math.floor(columns)||2,1,8);r=clamp(Math.floor(rows)||2,1,8)}
 else if(layout==='hotspot'){c=3;r=2}
 else if(layout!=='auto'&&/^\d+x\d+$/.test(layout)){[c,r]=layout.split('x').map(Number)}
 else{c=Math.min(4,Math.max(1,Math.ceil(Math.sqrt(count))),maxColumns);r=Math.min(4,Math.max(1,Math.ceil(count/c)))}
 return [Math.min(c!,maxColumns),narrow?Math.min(r!,2):r!];
}
/**
 * Automatic grid that leaves room for the timeline: the column count with the largest pictures that
 * still fit the free height. The usual count wins unless another one is clearly better. The column
 * width is capped so the pictures keep their aspect ratio. One camera keeps its large picture, the
 * day overview in the playback bar already is its timeline.
 */
export function fittedColumns(count:number,width:number,height:number,columns:number,gap=12,aspect=16/9):{columns:number;maxWidth?:number}{
 if(count<2||width<=0||height<=0)return {columns};
 const rows=(c:number)=>Math.ceil(count/c),natural=(c:number)=>(width-(c-1)*gap)/c;
 const size=(c:number)=>{const r=Math.min(4,rows(c));return Math.min(natural(c),(height-(r-1)*gap)/r*aspect)};
 let best=columns,bestSize=size(columns);
 for(let c=1;c<=Math.min(4,count);c++){if(c===columns||rows(c)>4)continue;const s=size(c);if(s>Math.max(bestSize,size(columns)*1.1)){best=c;bestSize=s}}
 if(bestSize<MIN_PICTURE||best===columns&&bestSize>=natural(columns))return {columns};
 return {columns:best,maxWidth:Math.floor(bestSize)};
}
export function pageCapacity(layout:string,columns:number,rows:number):number{
 return Math.max(1,columns*rows-(layout==='hotspot'&&columns>1&&rows>1?3:0));
}
export function hotspotCandidate(records:Recording[],ids:string[],time:number,fromExclusive?:number):string|undefined{
 let result:string|undefined,start=-Infinity;
 for(const id of ids){const r=fromExclusive===undefined?recordingAt(records,id,time):latestStartBetween(records,id,fromExclusive,time);if(r&&r.start>start){start=r.start;result=id}}
 return result;
}
/** Events of this average length come from a camera that records all the time. */
const CONTINUOUS=1800;
/**
 * Sorted starts of the events within a day. A camera that records all the time has hardly any, so
 * among such cameras alone every recording counts.
 */
export function eventStarts(records:Recording[],ids:string[],from:number,to:number):number[]{
 const tracks=ids.map(id=>coverage(records,id,from,to)).filter(track=>track.length);
 const continuous=tracks.every(track=>track.reduce((sum,range)=>sum+range.end-range.start,0)/track.length>CONTINUOUS);
 const points=new Set(tracks.flatMap(track=>track.map(range=>range.start)));
 if(continuous)for(const r of records)if(r.kind!=='image'&&ids.includes(r.cameraId)&&r.start>=from&&r.start<to)points.add(r.start);
 return [...points].sort((a,b)=>a-b)
}
/** The start before or after a position; one less than `slack` seconds away does not count. */
export function eventBoundary(starts:number[],time:number,direction:number,slack=.01):number|undefined{
 return direction<0?starts.filter(t=>t<time-slack).at(-1):starts.find(t=>t>time+.01)
}
export function moveCamera(order:string[],source:string,target:string):string[]{
 const sourceIndex=order.indexOf(source),targetIndex=order.indexOf(target);
 if(sourceIndex<0||targetIndex<0||source===target)return [...order];
 const result=order.filter(id=>id!==source);
 result.splice(targetIndex,0,source);
 return result
}

export function defaultView():ViewState{
 return {cameras:[],order:[],layout:'auto',quality:'adaptive',speed:'1',preload:'metadata',aspect:'auto',columns:2,rows:2,autoHotspot:false,collapsed:true,originalQualityVersion:1,adaptiveQualityVersion:1,timelineHeight:240,showTimestamps:true,showOverview:true,showThumbnails:true,shortcuts:true,seekStep:5,tileLabels:'top-left'}
}
