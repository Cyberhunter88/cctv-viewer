import {berlinDate,clock} from './timeline.ts';

export type SearchRange='today'|'24h'|'7d'|'all';

/** Length of a recording as people say it, e.g. "45 Sek.", "5 Min. 3 Sek." or "1 Std. 20 Min.". */
export function durationLabel(seconds:number):string{
 const total=Math.max(0,Math.round(seconds)),hours=Math.floor(total/3600),minutes=Math.floor(total%3600/60),rest=total%60;
 if(hours)return `${hours} Std.`+(minutes?` ${minutes} Min.`:'');
 if(minutes)return `${minutes} Min.`+(rest?` ${rest} Sek.`:'');
 return `${rest} Sek.`;
}

/** A search text such as "8:30" or "08:30 Uhr" as a time window of one minute; undefined for any other text. */
export function searchMinute(text:string):{timeFrom:string;timeTo:string}|undefined{
 const match=/^([01]?\d|2[0-3]):([0-5]\d)(?:\s*uhr)?$/i.exec(text.trim());
 if(!match)return;
 const minute=Number(match[1])*60+Number(match[2]),label=(value:number)=>[Math.floor(value/60)%24,value%60].map(part=>String(part).padStart(2,'0')).join(':');
 return {timeFrom:label(minute),timeTo:label(minute+1)}
}

/** Values for the search's datetime-local fields (Europe/Berlin) of a quick time range. */
export function searchRange(range:SearchRange,now:number):{from:string;to:string}{
 const current=Math.floor(now),local=(time:number)=>berlinDate(new Date(time*1000))+'T'+clock(time);
 if(range==='all')return {from:'',to:''};
 if(range==='today')return {from:berlinDate(new Date(current*1000))+'T00:00:00',to:''};
 return {from:local(current-(range==='24h'?86400:7*86400)),to:''};
}
