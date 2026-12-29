import {test} from 'node:test';
import assert from 'node:assert/strict';
import {berlinLocal,sameTimeOn} from './berlin-time.ts';
const day=(date:string,offset:string,hours=24)=>{const from=Date.parse(date+'T00:00:00'+offset)/1000;return [from,from+hours*3600] as const};
test('the time of day is kept across the clock changes',()=>{
 for(const [date,offset,hours] of [['2026-03-28','+01:00',24],['2026-03-29','+01:00',23],['2026-10-25','+02:00',25]] as const)
  assert.equal(berlinLocal(sameTimeOn(date,'14:56:37',...day(date,offset,hours))),date+'T14:56:37');
});
test('a skipped or repeated hour still gives a position within the day',()=>{
 const spring=day('2026-03-29','+01:00',23),autumn=day('2026-10-25','+02:00',25);
 assert.equal(berlinLocal(sameTimeOn('2026-03-29','02:30:00',...spring)),'2026-03-29T03:30:00');
 assert.equal(berlinLocal(sameTimeOn('2026-10-25','02:30:00',...autumn)),'2026-10-25T02:30:00');
});
