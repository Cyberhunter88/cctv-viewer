import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultView,validView,gridSize,fittedColumns,pageCapacity,hotspotCandidate,recordingBoundary,moveCamera} from './view-state.ts';
const records=[{id:'a',cameraId:'a',start:100,duration:50,codec:'h264'},{id:'b',cameraId:'b',start:120,duration:20,codec:'h264'}];
test('migrates old view preferences and sanitizes unknown cameras',()=>{assert.deepEqual(validView({cameras:['gone','a','a'],layout:'9',quality:'compatible',speed:'4'},['a']),{cameras:['a'],layout:'3x3',quality:'balanced',speed:'4'});assert.deepEqual(validView({cameras:[],layout:'100',quality:'bad',speed:'0',rows:99},['a']),{cameras:[]});assert.deepEqual(validView(null,[]),{})});
test('fixed, custom and narrow automatic grids preserve capacity',()=>{assert.deepEqual(gridSize('3x2',2,2,20,1200),[3,2]);assert.deepEqual(gridSize('custom',8,8,100,1200),[4,8]);assert.deepEqual(gridSize('auto',2,2,8,390),[1,2]);assert.deepEqual(gridSize('hotspot',2,2,6,1200),[3,2])});
test('hotspot chooses latest active start and camera order resolves ties',()=>{assert.equal(hotspotCandidate(records,['a','b'],119),'a');assert.equal(hotspotCandidate(records,['a','b'],120),'b');assert.equal(hotspotCandidate(records,['a','b'],150),undefined);assert.equal(hotspotCandidate([...records,{...records[1],id:'c',cameraId:'c'}],['c','b'],125),'c')});
test('boundary navigation includes ends, respects selection and avoids staying put',()=>{assert.equal(recordingBoundary(records,['a','b'],120,1),140);assert.equal(recordingBoundary(records,['a','b'],120,-1),100);assert.equal(recordingBoundary(records,['a'],151,-1),150);assert.equal(recordingBoundary(records,['b'],140,1),undefined)});
test('playing hotspot follows new starts, including short clips crossed between frames',()=>{assert.equal(hotspotCandidate(records,['a','b'],145,110),'b');assert.equal(hotspotCandidate(records,['a','b'],146,145),undefined)});
test('camera dragging moves forward after target and backward before target',()=>{assert.deepEqual(moveCamera(['a','b','c'],'a','c'),['b','c','a']);assert.deepEqual(moveCamera(['a','b','c'],'c','a'),['c','a','b']);assert.deepEqual(moveCamera(['a','b'],'gone','b'),['a','b'])});

test('six cameras retain readable capacity on phones and dual grids',()=>{
 assert.deepEqual(gridSize('auto',2,2,6,1732,true),[3,2]);
 assert.deepEqual(gridSize('auto',2,2,6,1304,true),[2,3]);
 assert.deepEqual(gridSize('3x2',2,2,6,320,true),[1,2]);
 assert.deepEqual(gridSize('custom',8,8,6,320),[1,2]);
 assert.equal(pageCapacity('hotspot',3,2),3);
 assert.equal(pageCapacity('hotspot',2,2),1);
 assert.equal(pageCapacity('hotspot',1,2),2);
 assert.deepEqual(validView({quality:'fast',aspect:'4/3'},[]),{quality:'fast',aspect:'4/3'});
});

test('personal preferences validate persisted input and retain old defaults',()=>{
 const state={...defaultView(),...validView({layout:'4',showTimestamps:false,showOverview:false,showThumbnails:false,shortcuts:false,seekStep:30,timelineHeight:900},[])};
 assert.equal(state.layout,'2x2');assert.equal(state.showTimestamps,false);assert.equal(state.shortcuts,false);assert.equal(state.seekStep,30);assert.equal(state.timelineHeight,650);
 assert.deepEqual(validView({density:'compact',showTimestamps:'false',showOverview:0,seekStep:99,timelineHeight:'200'},[]),{});
 assert.equal(defaultView().showThumbnails,true);assert.equal(defaultView().seekStep,5);
});

test('rail preference and original migration version stay separate from legacy collapsed',()=>{
 assert.deepEqual(validView({collapsed:false,railCollapsed:true,originalQualityVersion:1},[]),{collapsed:false,originalQualityVersion:1});
 assert.deepEqual(validView({originalQualityVersion:2},[]),{});
});
test('removed saved views and display toggles are ignored when loading old preferences',()=>{
 assert.deepEqual(validView({views:[{name:'Außen',cameras:['a'],layout:'2x2',columns:2,rows:2}],showNames:false,showCodec:false},['a']),{});
});
test('camera name position is validated and defaults to the upper left',()=>{
 assert.equal(defaultView().tileLabels,'top-left');
 assert.equal(validView({tileLabels:'top-right'},[]).tileLabels,'top-right');
 assert.equal(validView({tileLabels:'hover'},[]).tileLabels,'hover');
 assert.equal(validView({tileLabels:'bottom'},[]).tileLabels,undefined);
});
test('the automatic grid stacks pictures on tall screens only when they grow clearly',()=>{
 // Tablet held upright: two pictures stacked are larger than side by side.
 const tablet=fittedColumns(2,868,556,2);assert.equal(tablet.columns,1);assert.ok(tablet.maxWidth!>428&&tablet.maxWidth!<868);
 // Desktop: side by side stays, stacking would shrink the pictures.
 assert.deepEqual(fittedColumns(2,1392,463,2),{columns:2});
 // Pictures that would push the timeline away shrink, or move into one row where that is larger.
 assert.deepEqual(fittedColumns(4,1392,463,2),{columns:2,maxWidth:400});
 assert.deepEqual(fittedColumns(4,1318,252,2),{columns:4,maxWidth:320});
 assert.deepEqual(fittedColumns(3,1318,252,2),{columns:3,maxWidth:431});
 // Too small to read, or a single camera: the pictures keep their size.
 assert.deepEqual(fittedColumns(6,1318,252,3),{columns:3});
 assert.deepEqual(fittedColumns(1,1318,252,1),{columns:1});
 // Without a measured height nothing changes.
 assert.deepEqual(fittedColumns(2,868,0,2),{columns:2});
});
test('automatic quality replaces the old original default once and keeps a later choice',()=>{
 assert.equal(defaultView().quality,'adaptive');
 assert.equal(validView({quality:'native'},[]).quality,'adaptive');
 assert.equal(validView({quality:'auto'},[]).quality,'adaptive');
 assert.deepEqual(validView({quality:'native',adaptiveQualityVersion:1},[]),{quality:'native',adaptiveQualityVersion:1});
 assert.equal(validView({quality:'balanced'},[]).quality,'balanced');
 assert.equal(validView({quality:'adaptive'},[]).quality,'adaptive');
 assert.deepEqual(validView({adaptiveQualityVersion:2},[]),{});
});
