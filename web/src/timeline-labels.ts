// Layout rules of the timeline drawing that do not need a canvas.
import {clamp} from './timeline.ts';
/** Narrowest drawn recording: a 30-second clip in a whole day stays visible and hittable. */
export const MIN_RECORD_WIDTH=4;
/**
 * Shortens a camera name to fit the label column. The ellipsis sits in the middle, so names
 * that differ only at the end ("Einfahrt links", "Einfahrt rechts") stay distinguishable.
 */
export function fitLabel(name:string,maxWidth:number,measure:(text:string)=>number):string{
 if(measure(name)<=maxWidth)return name;
 const chars=[...name];
 for(let keep=chars.length-1;keep>1;keep--){
  const tail=Math.ceil(keep/2),head=keep-tail,text=chars.slice(0,head).join('')+'…'+chars.slice(chars.length-tail).join('');
  if(measure(text)<=maxWidth)return text;
 }
 return chars[0]+'…';
}
/** Room between a camera name and its track, and at the right end of the track. */
const LABEL_GAP=18;
export const TIMELINE_RIGHT=15;
/**
 * Width of the label column. It grows with the names up to 200 px, on phones up to 30 % of the
 * width and 120 px, so the track stays usable and only really long names are shortened.
 */
export function labelColumn(names:string[],width:number,measure:(text:string)=>number):number{
 return Math.min(width<700?clamp(width*.3,85,120):200,Math.max(85,...names.map(name=>Math.ceil(measure(name))+LABEL_GAP)));
}
/** Height of the scrollable timeline: the default follows the number of cameras, a chosen height stays. */
export function timelineViewportHeight(preferred:number,cameras:number):number{
 return preferred===240?Math.min(240,Math.max(100,60+Math.max(1,cameras)*34)):preferred;
}
/** Hour labels of the day overview; they match the two-hour steps of the full-day timeline where room allows. */
export function overviewParts(width:number):number{return width>=600?12:width>=360?6:4}
