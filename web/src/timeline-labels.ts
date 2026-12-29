// Layout rules of the timeline drawing that do not need a canvas.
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
 * Width of the label column. Phones keep the narrow column so the track stays usable; wider
 * timelines grow it up to 200 px, so camera names are only shortened when they are really long.
 */
export function labelColumn(names:string[],width:number,measure:(text:string)=>number):number{
 if(width<700)return 85;
 return Math.min(200,Math.max(85,...names.map(name=>Math.ceil(measure(name))+LABEL_GAP)));
}
/** Height of the scrollable timeline: the default follows the number of cameras, a chosen height stays. */
export function timelineViewportHeight(preferred:number,cameras:number):number{
 return preferred===240?Math.min(240,Math.max(100,60+Math.max(1,cameras)*34)):preferred;
}
/** Hour labels of the day overview; they match the two-hour steps of the full-day timeline where room allows. */
export function overviewParts(width:number):number{return width>=600?12:width>=360?6:4}
