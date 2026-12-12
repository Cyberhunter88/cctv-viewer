import test from 'node:test';
import assert from 'node:assert/strict';
import {scanStatusText} from './scan-status.ts';

test('a running scan has a full sentence and a short form for phones',()=>{
 assert.deepEqual(scanStatusText({running:true,completed:13,total:28,indexed:12480}),['Indexierung · 13/28 Kameras · 12480 neue/geänderte Videos','13/28 Kameras']);
 assert.equal(scanStatusText({running:true,indexed:0})[1],'0/0 Kameras');
});
test('finished scans name their result in both forms',()=>{
 assert.deepEqual(scanStatusText({running:false,state:'failed',indexed:0}),['Indexierung fehlgeschlagen','Fehlgeschlagen']);
 assert.deepEqual(scanStatusText({running:false,indexed:0}),['Index bereit','Index bereit']);
});
