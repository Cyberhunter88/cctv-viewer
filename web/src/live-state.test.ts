import test from 'node:test';
import assert from 'node:assert/strict';
import {liveSelection,liveBufferTarget,liveCatchUp,liveEmptyText,liveServiceText} from './live-state.ts';
import {validView} from './view-state.ts';
test('live selection preserves empty choices, removes deleted cameras and adds new order entries',()=>{
 assert.deepEqual([...liveSelection({},['a','b']).selected],['a','b']);
 assert.deepEqual([...liveSelection({liveCameras:[]},['a','b']).selected],[]);
 const value=liveSelection({liveCameras:['gone','b'],liveOrder:['gone','b','b']},['a','b','c']);
 assert.deepEqual(value.order,['b','a','c']);assert.deepEqual([...value.selected],['b']);
});
test('live preferences remain independent from recordings and validate layouts',()=>{
 assert.deepEqual(validView({cameras:['a'],liveCameras:['b','gone'],liveOrder:['b','a'],liveLayout:'2x2'},['a','b']),{cameras:['a'],liveCameras:['b'],liveOrder:['b','a'],liveLayout:'2x2'});
 assert.deepEqual(validView({liveLayout:'99',liveCameras:[]},['a']),{liveCameras:[]});
 assert.equal(liveBufferTarget(.1),0);assert.equal(liveBufferTarget(10),9.75);
});
test('live catch-up speeds up gently, keeps its rate in the dead band and only jumps for large lag',()=>{
 assert.deepEqual(liveCatchUp(.1,1.12),{rate:1,seek:false});
 assert.deepEqual(liveCatchUp(.2,1),{rate:1,seek:false});assert.deepEqual(liveCatchUp(.2,1.05),{rate:1.05,seek:false});
 assert.deepEqual(liveCatchUp(.5,1),{rate:1.05,seek:false});assert.deepEqual(liveCatchUp(1,1),{rate:1.12,seek:false});
 assert.deepEqual(liveCatchUp(2,1),{rate:1.25,seek:false});assert.deepEqual(liveCatchUp(3,1.25),{rate:1,seek:true});
});

test('the empty live page explains a missing setup before asking for a selection',()=>{
 assert.equal(liveEmptyText(0,0,0,true),'Noch keine Kameras eingerichtet.');
 assert.match(liveEmptyText(2,0,2,true),/^Noch keine Livequelle eingerichtet/);
 assert.match(liveEmptyText(2,0,0,false),/Administrator/);
 assert.match(liveEmptyText(2,1,0,false),/^Keine Kameras ausgewählt/);
 assert.equal(liveEmptyText(2,1,1,false),'');
});
test('live service hints stay with administrators',()=>{
 const missing={ready:false,message:'Live-Dienst fehlt: go2rtc installieren oder CTV_GO2RTC_PATH setzen.'};
 assert.equal(liveServiceText(missing,true),missing.message);
 assert.equal(liveServiceText(missing,false),'Liveansicht derzeit nicht verfügbar.');
 assert.equal(liveServiceText({ready:false,message:'Live-Dienst wird gestartet …'},false),'Liveansicht wird gestartet …');
 assert.equal(liveServiceText({ready:true,message:'RTSP-Freigabe konnte nicht starten'},false),'');
});
