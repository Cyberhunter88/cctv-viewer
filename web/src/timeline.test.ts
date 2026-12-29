import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playbackPosition,timelineRowAt,gaps,coverage,recordingAt,nextRecording,playbackRecordings,displayedRecordings,firstRecordingStart,dayPosition,clamp,berlinDate,clock,keyboardSeekTarget,tileJumpTarget,dayLabel,sinceVisit,type Recording} from './timeline.ts';
const records:Recording[]=[{id:'a',cameraId:'1',start:100,duration:60,codec:'h264'},{id:'b',cameraId:'1',start:150,duration:30,codec:'h264'},{id:'c',cameraId:'2',start:200,duration:50,codec:'hevc'}];
test('intervals are half-open and overlaps use latest clip',()=>{assert.equal(recordingAt(records,'1',99),undefined);assert.equal(recordingAt(records,'1',100)?.id,'a');assert.equal(recordingAt(records,'1',150)?.id,'b');assert.equal(recordingAt(records,'1',180),undefined)});
test('gap skipping respects visible cameras',()=>{assert.equal(nextRecording(records,['1'],160),undefined);assert.equal(nextRecording(records,['2'],160),200);assert.equal(nextRecording(records,['1'],99),100)});
test('Berlin formatting does not use browser timezone',()=>{assert.equal(berlinDate(new Date('2026-10-14T23:30:00Z')),'2026-10-15');assert.equal(clock(Date.parse('2026-10-14T06:30:00Z')/1000),'08:30:00');assert.equal(clamp(-5,0,10),0)});
test('nested overlaps remain correct with interval lookup cache',()=>{const items:Recording[]=[{id:'long',cameraId:'a',start:0,duration:100,codec:'h264'},{id:'short',cameraId:'a',start:50,duration:1,codec:'h264'}];assert.equal(recordingAt(items,'a',50.5)?.id,'short');assert.equal(recordingAt(items,'a',52)?.id,'long');assert.equal(recordingAt(items,'a',100),undefined)});

test('dual views use independent overlapping intervals and missing zoom stays empty',()=>{
 const items:Recording[]=[{id:'wide',cameraId:'a',view:'wide',start:100,duration:60,codec:'h264'},{id:'zoom',cameraId:'a',view:'zoom',start:102,duration:20,codec:'h264'},{id:'unclear',cameraId:'a',view:'unknown',start:103,duration:60,codec:'h264'}];
 assert.equal(recordingAt(items,'a',101,'wide')?.id,'wide');assert.equal(recordingAt(items,'a',101,'zoom'),undefined);
 assert.equal(recordingAt(items,'a',104,'wide')?.id,'wide');assert.equal(recordingAt(items,'a',104,'zoom')?.id,'zoom');
 assert.equal(recordingAt(items,'a',122,'zoom'),undefined);assert.equal(recordingAt(items,'a',122,'wide')?.id,'wide');
});

test('dual navigation skips unclassified clips and keeps a zoom-only interval playable',()=>{
 const items:Recording[]=[
  {id:'wide',cameraId:'pair',view:'wide',start:100,duration:5,codec:'h264'},
  {id:'unknown',cameraId:'pair',view:'unknown',start:105,duration:100,codec:'h264'},
  {id:'zoom',cameraId:'pair',view:'zoom',start:120,duration:10,codec:'h264'},
  {id:'single',cameraId:'single',start:140,duration:10,codec:'h264'},
 ];
 const playable=playbackRecordings(items,[{id:'pair',viewMode:'dual'},{id:'single'}]);
 assert.deepEqual(playable.map(r=>r.id),['wide','zoom','single']);
 assert.equal(recordingAt(playable,'pair',110),undefined);
 assert.equal(nextRecording(playable,['pair'],105),120);
 assert.equal(recordingAt(playable,'pair',121,'wide'),undefined);
 assert.equal(recordingAt(playable,'pair',121,'zoom')?.id,'zoom');
 assert.equal(recordingAt(items,'pair',110,'unknown')?.id,'unknown');
 assert.equal(firstRecordingStart(playable,0),100);
 assert.deepEqual(playbackRecordings(items,[{id:'pair',viewMode:'single'}]).map(r=>r.id),['wide','unknown','zoom']);
});

test('large paired archives select their first start without argument expansion',()=>{
 const items=Array.from({length:200000},(_,i)=>({id:String(i),cameraId:'pair',view:i%2?'zoom':'wide',start:300000-i,duration:1,codec:'h264'}));
 assert.equal(firstRecordingStart(items,0),100001);
 assert.equal(firstRecordingStart(items,200000),200000);
 assert.equal(firstRecordingStart([],42),42);
});


test('Reolink Testkamera-B perspectives share the clock despite unequal and changing clip boundaries',()=>{
 const items:Recording[]=[
  {id:'Reolink Testkamera-B_00_20261015061313.mp4',cameraId:'camera-b',view:'wide',start:100,duration:10,codec:'h264'},
  {id:'Reolink Testkamera-B_01_20261015061312.mp4',cameraId:'camera-b',view:'zoom',start:99,duration:8,codec:'h264'},
  {id:'next-wide',cameraId:'camera-b',view:'wide',start:110,duration:10,codec:'h264'},
  {id:'next-zoom',cameraId:'camera-b',view:'zoom',start:107,duration:9,codec:'h264'},
 ];
 assert.equal(recordingAt(items,'camera-b',99,'wide'),undefined);
 const wide=recordingAt(items,'camera-b',100,'wide')!,zoom=recordingAt(items,'camera-b',100,'zoom')!;
 assert.equal(100-wide.start,0);assert.equal(100-zoom.start,1);
 assert.equal(recordingAt(items,'camera-b',108,'wide')?.id,wide.id);
 assert.equal(recordingAt(items,'camera-b',108,'zoom')?.id,'next-zoom');
 assert.equal(recordingAt(items,'camera-b',110,'wide')?.id,'next-wide');
 assert.equal(recordingAt(items,'camera-b',110,'zoom')?.id,'next-zoom');
 assert.equal(recordingAt(items,'camera-b',117,'zoom'),undefined);
 assert.equal(recordingAt(items,'camera-b',117,'wide')?.id,'next-wide');
});

test('closed zoom never supplies initial position, gap jumps or previews',()=>{
 const items:Recording[]=[{id:'zoom',cameraId:'dual',view:'zoom',start:95,duration:60,codec:'h264'},{id:'wide',cameraId:'dual',view:'wide',start:100,duration:30,codec:'h264'},{id:'next-zoom',cameraId:'dual',view:'zoom',start:140,duration:20,codec:'h264'},{id:'next-wide',cameraId:'dual',view:'wide',start:150,duration:30,codec:'h264'}];
 const cameras=[{id:'dual',viewMode:'dual',supportsZoom:true}];
 const closed=displayedRecordings(items,cameras,new Set());
 assert.equal(firstRecordingStart(closed,0),100);assert.equal(nextRecording(closed,['dual'],131),150);assert.equal(recordingAt(closed,'dual',96),undefined);assert.deepEqual(closed.map(r=>r.id),['wide','next-wide']);
 assert.equal(firstRecordingStart(displayedRecordings(items,cameras,new Set(['dual'])),0),95);
 assert.deepEqual(displayedRecordings(items,[{...cameras[0],supportsZoom:false}],new Set(['dual'])),closed);
});

test('gaps are only reported between recordings, clipped to the window and above the minimum',()=>{
 const items:Recording[]=[{id:'a',cameraId:'1',start:100,duration:50,codec:'h264'},{id:'b',cameraId:'1',start:200,duration:50,codec:'h264'},{id:'c',cameraId:'1',start:255,duration:10,codec:'h264'},{id:'d',cameraId:'1',start:400,duration:10,codec:'h264'}];
 assert.deepEqual(gaps(items,'1',0,1000,30),[{start:150,end:200},{start:265,end:400}]);
 assert.deepEqual(gaps(items,'1',170,300,30),[{start:170,end:200},{start:265,end:300}]);
 assert.deepEqual(gaps(items,'1',0,1000,60),[{start:265,end:400}]);
 assert.deepEqual(gaps(items,'2',0,1000),[]);
 assert.deepEqual(gaps([{id:'x',cameraId:'1',start:0,duration:500,codec:'h264'},{id:'y',cameraId:'1',start:100,duration:10,codec:'h264'}],'1',0,1000),[]);
});
test('timeline rows map pointer positions to cameras and ignore the gaps between rows',()=>{assert.equal(timelineRowAt(38,3),-1);assert.equal(timelineRowAt(39,3),0);assert.equal(timelineRowAt(61.9,3),0);assert.equal(timelineRowAt(62,3),-1);assert.equal(timelineRowAt(73,3),1);assert.equal(timelineRowAt(107,3),2);assert.equal(timelineRowAt(141,3),-1);assert.equal(timelineRowAt(50,0),-1);assert.equal(timelineRowAt(-5,3),-1)});
test('timeline keyboard targets cover arrows, pages and day limits',()=>{
 assert.equal(keyboardSeekTarget('ArrowRight',false,100,0,1000,10),110);
 assert.equal(keyboardSeekTarget('ArrowLeft',true,100,0,1000,10),40);
 assert.equal(keyboardSeekTarget('ArrowLeft',false,5,0,1000,10),0);
 assert.equal(keyboardSeekTarget('PageUp',false,100,0,1000,10),160);
 assert.equal(keyboardSeekTarget('PageDown',false,100,0,1000,10),40);
 assert.equal(keyboardSeekTarget('Home',false,500,0,1000,10),0);
 assert.equal(keyboardSeekTarget('End',false,500,0,1000,10),999.999);
 assert.equal(keyboardSeekTarget('ArrowRight',false,999.5,0,1000,10),999.999);
 assert.equal(keyboardSeekTarget('Enter',false,500,0,1000,10),undefined);
});

test('empty tiles jump to the next recording of their camera, otherwise to the last one',()=>{
 assert.deepEqual(tileJumpTarget(records,'1',50),{time:100,next:true});
 assert.deepEqual(tileJumpTarget(records,'1',190),{time:150,next:false});
 assert.deepEqual(tileJumpTarget(records,'2',150),{time:200,next:true});
 assert.equal(tileJumpTarget(records,'3',150),undefined);
 const dual:Recording[]=[{id:'w',cameraId:'p',view:'wide',start:10,duration:5,codec:'h264'},{id:'z',cameraId:'p',view:'zoom',start:40,duration:5,codec:'h264'}];
 assert.deepEqual(tileJumpTarget(dual,'p',20,'zoom'),{time:40,next:true});
 assert.deepEqual(tileJumpTarget(dual,'p',20,'wide'),{time:10,next:false});
});
test('the day label names weekday and date in Berlin',()=>{
 assert.equal(dayLabel(Date.parse('2026-10-14T06:30:00Z')/1000),'Mi., 14.10.');
 assert.equal(dayLabel(Date.parse('2026-10-14T22:30:00Z')/1000),'Do., 15.10.');
});
test('new recordings since the last visit only count within the shown day',()=>{
 assert.deepEqual(sinceVisit(records,140,0,1000),{count:2,first:150});
 assert.equal(sinceVisit(records,300,0,1000),undefined);
 assert.equal(sinceVisit(records,50,100,1000),undefined);
 assert.equal(sinceVisit(records,0,0,1000),undefined);
});

test('coverage joins consecutive clips and complements the gaps',()=>{
 const clip=(id:string,start:number,duration:number,view?:string):Recording=>({id,cameraId:'a',view,start,duration,codec:'h264'});
 const items=[clip('1',100,60),clip('2',160,60),clip('3',222,60),clip('4',342,60),clip('inside',350,5)];
 assert.deepEqual(coverage(items,'a',0,1000),[{start:100,end:282},{start:342,end:402}]);
 assert.deepEqual(gaps(items,'a',0,1000),[{start:282,end:342}]);
 assert.deepEqual(coverage(items,'a',150,350),[{start:150,end:282},{start:342,end:350}]);
 assert.deepEqual(coverage(items,'a',282,342),[]);
 assert.deepEqual(coverage(items,'b',0,1000),[]);
 const views=[clip('w',100,60,'wide'),clip('z',130,60,'zoom')];
 assert.deepEqual(coverage(views,'a',0,1000,'wide'),[{start:100,end:160}]);
 assert.deepEqual(coverage(views,'a',0,1000,'zoom'),[{start:130,end:190}]);
});

test('a day opens at a kept time, the nearest recording, or its first or newest one',()=>{
 const at=(wanted:'first'|'newest'|number,cameras=['1','2'])=>dayPosition(records,cameras,50,wanted);
 assert.equal(at('first'),100);assert.equal(at('newest'),200);assert.equal(at('newest',['1']),150);
 assert.equal(at(120),120);assert.equal(at(190),200);assert.equal(at(190,['1']),150);assert.equal(at(60),100);
 assert.equal(dayPosition([],['1'],50,'newest'),50);assert.equal(dayPosition([],['1'],50,70),70);
 // A clip that began before midnight must not lead out of the day.
 assert.equal(dayPosition([{id:'n',cameraId:'1',start:40,duration:20,codec:'h264'}],['1'],50,70),50);
});
test('playback skips the pauses of a leading camera but not those under a minute while others record',()=>{
 const clip=(id:string,cameraId:string,start:number,duration:number)=>({id,cameraId,start,duration,codec:'h264'});
 const items=[clip('a1','a',100,50),clip('a2','a',180,20),clip('a3','a',500,50),clip('b','b',0,400)];
 const at=(time:number,lead?:string)=>playbackPosition(items,['a','b'],time,lead);
 // All cameras: only a time without any recording is skipped.
 assert.equal(at(250),250);assert.equal(at(420),500);assert.equal(at(560),undefined);
 // Leading camera: its long pause is skipped although the other camera records.
 assert.equal(at(120,'a'),120);assert.equal(at(200,'a'),500);assert.equal(at(560,'a'),undefined);
 assert.equal(at(150,'a'),150);assert.equal(at(0,'a'),100);
 // Without another recording even a short pause is skipped.
 assert.equal(playbackPosition(items,['a'],150,'a'),180);assert.equal(at(450,'a'),500);
 assert.equal(at(410,'b'),undefined);
});
