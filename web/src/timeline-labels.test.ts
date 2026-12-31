import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitLabel,labelColumn,overviewParts,timelineViewportHeight} from './timeline-labels.ts';
const measure=(text:string)=>text.length*7;
test('camera labels keep their distinguishing end',()=>{
 assert.equal(fitLabel('Hof',70,measure),'Hof');
 const left=fitLabel('Einfahrt links',70,measure),right=fitLabel('Einfahrt rechts',70,measure);
 assert.ok(measure(left)<=70&&measure(right)<=70);
 assert.notEqual(left,right);
 assert.equal(fitLabel('Testkamera-A',70,measure).at(-1),'A');
 assert.equal(fitLabel('Kamera',7,measure),'K…');
});
test('the day overview uses the two-hour steps of the timeline where it has room',()=>{
 assert.equal(overviewParts(870),12);assert.equal(overviewParts(400),6);assert.equal(overviewParts(300),4);
});
test('the label column grows with the names and leaves room for the track',()=>{
 assert.equal(labelColumn(['Testkamera-A'],400,measure),102);
 assert.equal(labelColumn(['Einfahrt Nordseite hinten'],400,measure),120);
 assert.equal(labelColumn(['Einfahrt Nordseite hinten'],290,measure),87);
 assert.equal(labelColumn(['Hof'],1400,measure),85);
 assert.equal(labelColumn(['Hof','Testkamera-A'],1400,measure),102);
 assert.equal(labelColumn(['Einfahrt Nordseite hinten rechts am Tor'],1400,measure),200);
 assert.equal(labelColumn([],1400,measure),85);
});
test('the default timeline height follows the cameras, a chosen height stays',()=>{
 assert.deepEqual([0,1,2,3,6].map(count=>timelineViewportHeight(240,count)),[100,100,128,162,240]);
 assert.equal(timelineViewportHeight(400,2),400);
});
