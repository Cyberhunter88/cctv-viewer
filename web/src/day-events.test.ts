import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dayEvents} from './day-events.ts';
const clip=(id:string,cameraId:string,start:number,duration:number,more={})=>({id,cameraId,start,duration,codec:'h264',...more});
test('recordings without a pause form one event, sorted across cameras',()=>{
 const records=[clip('b1','b',150,10),clip('a2','a',160,60),clip('a1','a',100,60),clip('a3','a',300,20),clip('x','other',100,10),clip('i','a',500,0,{kind:'image'})];
 const cameras=[{id:'a'},{id:'b'}];
 assert.deepEqual(dayEvents(records,cameras,0,1000,'asc'),[
  {cameraId:'a',start:100,end:220,recordingId:'a1',count:2},
  {cameraId:'b',start:150,end:160,recordingId:'b1',count:1},
  {cameraId:'a',start:300,end:320,recordingId:'a3',count:1}
 ]);
 assert.deepEqual(dayEvents(records,cameras,0,1000,'desc').map(e=>e.recordingId),['a3','b1','a1']);
 assert.deepEqual(dayEvents(records,[],0,1000,'desc'),[]);
});
test('events are cut at midnight and ignore recordings of the neighbouring days',()=>{
 const records=[clip('before','a',10,20),clip('over','a',90,30),clip('late','a',990,60),clip('after','a',1100,10)];
 assert.deepEqual(dayEvents(records,[{id:'a'}],100,1000,'asc'),[
  {cameraId:'a',start:100,end:120,recordingId:'over',count:1},
  {cameraId:'a',start:990,end:1000,recordingId:'late',count:1}
 ]);
});
test('a paired camera lists its wide view only',()=>{
 const records=[clip('z','a',95,30,{view:'zoom'}),clip('w','a',100,30,{view:'wide'}),clip('z2','a',400,30,{view:'zoom'})];
 assert.deepEqual(dayEvents(records,[{id:'a',viewMode:'dual'}],0,1000,'asc'),[{cameraId:'a',start:100,end:130,recordingId:'w',count:1}]);
});
