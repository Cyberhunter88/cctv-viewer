import {berlinDate,clock} from './timeline.ts';
// Local Berlin date-time strings for search and audit fields, independent of the browser timezone.
// Kept apart from the administration pages so the search page does not load them.
export function berlinLocal(epoch:number):string{return berlinDate(new Date(epoch*1000))+'T'+clock(epoch)}
/** The same time of day on another date, within the day. Times skipped or repeated by the clock change count from midnight. */
export function sameTimeOn(date:string,time:string,from:number,to:number):number{
 let target:number;
 try{target=berlinEpoch(date+'T'+time)}catch{
  const [hours,minutes,seconds]=time.split(':').map(Number);target=from+hours*3600+minutes*60+seconds
 }
 return Math.max(from,Math.min(to-.001,target))
}
export function berlinEpoch(value:string):number{
 const base=Date.parse(value+'Z')/1000;if(!Number.isFinite(base))throw new Error('Datum und Uhrzeit fehlen');
 const matches=[base,base-3600,base-7200].filter(t=>berlinLocal(t)===value);
 if(matches.length!==1)throw new Error('Uhrzeit ist wegen Zeitumstellung mehrdeutig oder existiert nicht. Einen anderen Zeitpunkt wählen.');return matches[0];
}
