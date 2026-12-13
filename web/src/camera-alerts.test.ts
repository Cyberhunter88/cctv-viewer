import test from 'node:test';
import assert from 'node:assert/strict';
import {alertDetail,alertKey,alertSummary} from './camera-alerts.ts';

const gone={id:'a',name:'Garten',alert:'offline',lastRecording:0},quiet={id:'b',name:'Keller',alert:'stale',lastRecording:Date.UTC(2026,9,14,6,30)/1000};
test('the warning names the camera and the reason',()=>{
 assert.equal(alertSummary([gone]),'1 Kamera prüfen: Garten');
 assert.equal(alertSummary([gone,quiet]),'2 Kameras prüfen');
 assert.equal(alertDetail(gone),'Garten: Aufnahmeordner nicht erreichbar');
 assert.equal(alertDetail(quiet),'Keller: keine neue Aufnahme seit 14.10.26, 08:30 Uhr');
});
test('only a changed problem brings a dismissed warning back',()=>{
 assert.equal(alertKey([gone,quiet]),alertKey([quiet,{...gone,name:'Umbenannt'}]));
 assert.notEqual(alertKey([gone]),alertKey([gone,quiet]));
 assert.notEqual(alertKey([gone]),alertKey([{...gone,alert:'stale'}]));
});
