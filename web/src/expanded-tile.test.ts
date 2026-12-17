import {test} from 'node:test';
import assert from 'node:assert/strict';
import {swipeDirection} from './expanded-tile.ts';
test('only clear horizontal swipes change the enlarged camera',()=>{
 assert.equal(swipeDirection(-120,10),1);
 assert.equal(swipeDirection(120,-20),-1);
 assert.equal(swipeDirection(40,0),0);
 assert.equal(swipeDirection(-100,80),0);
});
