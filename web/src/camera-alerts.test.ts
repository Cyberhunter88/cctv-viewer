import test from 'node:test';
import assert from 'node:assert/strict';
import {alertDetail,alertKey,alertSummary,diskDetail} from './camera-alerts.ts';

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
test('a disk that runs full joins the warning',()=>{
 const disk={cameras:['a','b'],free:40*1024**3,total:1024**4,dailyBytes:0},usb={...disk,cameras:['b']};
 assert.equal(alertSummary([],[disk]),'Aufnahmespeicher fast voll');
 assert.equal(alertSummary([gone],[disk]),'1 Kamera prüfen · Aufnahmespeicher fast voll');
 assert.equal(alertSummary([gone,quiet],[disk,usb]),'2 Kameras prüfen · Aufnahmespeicher fast voll');
 assert.equal(diskDetail(disk,[gone,quiet]),'Aufnahmespeicher: noch 40 GiB von 1 TiB frei (3,9 %). Die Grenze steht unter Einstellungen → Warnungen.');
 assert.match(diskDetail(usb,[gone,quiet]),/^Aufnahmespeicher von Keller: noch 40 GiB/);
 assert.match(diskDetail({...disk,free:4.99,total:100},[gone,quiet]),/\(4,9 %\)/);
 assert.notEqual(alertKey([gone],[disk]),alertKey([gone]));
 assert.equal(alertKey([],[disk]),alertKey([],[{...disk,free:1}]));
});
