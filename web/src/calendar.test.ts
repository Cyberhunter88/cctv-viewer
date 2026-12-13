import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarKey,monthWeeks,shiftDate,shiftMonth} from './calendar.ts';

test('dates move across month ends, leap days and clock changes',()=>{
 assert.equal(shiftDate('2026-12-31',1),'2027-01-01');
 assert.equal(shiftDate('2026-03-28',1),'2026-03-29');
 assert.equal(shiftDate('2026-03-29',1),'2026-03-30');
 assert.equal(shiftDate('2026-10-25',1),'2026-10-26');
 assert.equal(shiftMonth('2026-01-31',1),'2026-02-28');
 assert.equal(shiftMonth('2028-03-31',-1),'2028-02-29');
 assert.equal(shiftMonth('2026-01-15',-1),'2025-12-15');
});
test('weeks start on Monday and contain every day once',()=>{
 const october=monthWeeks('2026-10');
 assert.deepEqual(october[0],[undefined,undefined,undefined,'2026-10-01','2026-10-02','2026-10-03','2026-10-04']);
 assert.equal(october.flat().filter(Boolean).length,31);
 assert.ok(october.every(week=>week.length===7));
 assert.equal(monthWeeks('2027-02').length,4);
 assert.equal(monthWeeks('2026-08').length,6);
});
test('navigation keys follow the week and month',()=>{
 assert.equal(calendarKey('ArrowDown','2026-10-28'),'2026-11-04');
 assert.equal(calendarKey('Home','2026-10-14'),'2026-10-12');
 assert.equal(calendarKey('End','2026-10-18'),'2026-10-18');
 assert.equal(calendarKey('PageUp','2026-03-31'),'2026-02-28');
 assert.equal(calendarKey('Enter','2026-10-14'),undefined);
});
