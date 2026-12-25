import {berlinDate,clock} from './timeline.ts';

export type SearchRange='today'|'24h'|'7d'|'all';

/** Length of a recording as people say it, e.g. "45 Sek.", "5 Min. 3 Sek." or "1 Std. 20 Min.". */
export function durationLabel(seconds:number):string{
 const total=Math.max(0,Math.round(seconds)),hours=Math.floor(total/3600),minutes=Math.floor(total%3600/60),rest=total%60;
 if(hours)return `${hours} Std.`+(minutes?` ${minutes} Min.`:'');
 if(minutes)return `${minutes} Min.`+(rest?` ${rest} Sek.`:'');
 return `${rest} Sek.`;
}

/** Values for the search's datetime-local fields (Europe/Berlin) of a quick time range. */
export function searchRange(range:SearchRange,now:number):{from:string;to:string}{
 const current=Math.floor(now),local=(time:number)=>berlinDate(new Date(time*1000))+'T'+clock(time);
 if(range==='all')return {from:'',to:''};
 if(range==='today')return {from:berlinDate(new Date(current*1000))+'T00:00:00',to:''};
 return {from:local(current-(range==='24h'?86400:7*86400)),to:''};
}
