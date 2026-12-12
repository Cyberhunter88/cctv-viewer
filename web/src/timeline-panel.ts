import {clamp,keyboardSeekTarget} from './timeline';
const $=(id:string)=>document.getElementById(id) as HTMLElement;
interface Bounds {from:number;to:number;cursor:number;viewStart:number;viewEnd:number}
interface OverviewOptions {bounds:()=>Bounds;seek:(time:number)=>void;seekStep:()=>number;show:(start:number,end:number)=>void}

/** Day overview: a click seeks, a mouse drag moves the visible window, a finger scrubs, arrow keys seek. */
export function initOverview(overview:HTMLCanvasElement,o:OverviewOptions){
 const timeAt=(e:PointerEvent)=>{
  const {from,to}=o.bounds(),box=overview.getBoundingClientRect();
  return from+clamp((e.clientX-box.left)/overview.clientWidth,0,1)*(to-from)
 };
 const centre=(time:number)=>{
  const {from,to,viewStart,viewEnd}=o.bounds(),span=viewEnd-viewStart,start=clamp(time-span/2,from,to-span);
  o.show(start,start+span)
 };
 const jump=(e:PointerEvent)=>{o.seek(timeAt(e));centre(o.bounds().cursor)};
 // A touch may turn out to scroll the page, so it only seeks once it ends as a tap.
 let tapX:number|undefined;
 overview.onpointerdown=e=>{
  overview.setPointerCapture(e.pointerId);
  if(e.pointerType==='touch')tapX=e.clientX;else jump(e)
 };
 overview.onpointermove=e=>{
  if(e.buttons!==1||tapX!==undefined&&Math.abs(e.clientX-tapX)<=5)return;
  tapX=undefined;
  if(e.pointerType==='touch')jump(e);else centre(timeAt(e))
 };
 overview.onpointerup=e=>{if(tapX!==undefined)jump(e);tapX=undefined};
 overview.onpointercancel=()=>{tapX=undefined};
 overview.onkeydown=e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  const {from,to,cursor}=o.bounds(),target=keyboardSeekTarget(e.key,e.shiftKey,cursor,from,to,o.seekStep());
  if(target!==undefined){
   e.preventDefault();
   o.seek(target)
  }
 };
}

/** Drag handle for the timeline height; returns the setter used for stored heights. */
export function initTimelineHeight(o:{get:()=>number;set:(height:number)=>void;draw:()=>void;save:()=>unknown}){
 const resize=$('timeline-resize'),viewport=$('timeline-viewport');
 let startY=0,startHeight=0;
 function setHeight(value:number){
  const height=Math.round(clamp(value,100,650));
  o.set(height);
  viewport.style.height=height+'px';
  resize.setAttribute('aria-valuenow',String(height));
  resize.setAttribute('aria-valuetext',`${height} Pixel`);
  o.draw()
 }
 resize.onpointerdown=e=>{
  resize.setPointerCapture(e.pointerId);
  startY=e.clientY;
  startHeight=o.get()
 };
 resize.onpointermove=e=>{if(resize.hasPointerCapture(e.pointerId))setHeight(startHeight+e.clientY-startY)};
 resize.onpointerup=()=>o.save();
 resize.onkeydown=e=>{
  if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
  e.preventDefault();
  setHeight(o.get()+(e.key==='ArrowDown'?20:-20));
  o.save()
 };
 return setHeight;
}
