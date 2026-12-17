import {test} from 'node:test';
import assert from 'node:assert/strict';
import {retryDelay,retryText,createBootRetry} from './boot-retry.ts';

test('automatic attempts wait 3, 5 and 10 seconds, then every 30 seconds',()=>{
 assert.deepEqual([0,1,2,3,4,10].map(retryDelay),[3000,5000,10000,30000,30000,30000]);
 assert.equal(retryText(5000),'Neuer Versuch automatisch in 5 Sekunden.');
});

function harness(answers:boolean[],hidden=false){
 const timers:{run:()=>void;delay:number}[]=[],statuses:string[]=[];let attempts=0,reloads=0,checks=0,isHidden=hidden;
 const retry=createBootRetry({
  check:async()=>{checks++;return answers.shift()??false},
  reload:()=>{reloads++},
  status:text=>statuses.push(text),
  hidden:()=>isHidden,
  attempts:{read:()=>attempts,write:value=>{attempts=value}},
  setTimer:(run,delay)=>{const timer={run,delay};timers.push(timer);return timer},
  clearTimer:timer=>{const index=timers.indexOf(timer as never);if(index>=0)timers.splice(index,1)},
 });
 const fire=async()=>{const timer=timers.shift()!;timer.run();await new Promise(resolve=>setImmediate(resolve))};
 return {retry,timers,statuses,fire,get attempts(){return attempts},get reloads(){return reloads},get checks(){return checks},setHidden:(value:boolean)=>{isHidden=value}};
}

test('the error page checks the server with growing waits and reloads once it answers',async()=>{
 const h=harness([false,false,true]);
 h.retry.start();
 assert.equal(h.timers[0].delay,3000);
 await h.fire();assert.equal(h.timers[0].delay,5000);
 await h.fire();assert.equal(h.timers[0].delay,10000);
 await h.fire();
 assert.equal(h.reloads,1);assert.equal(h.checks,3);assert.equal(h.timers.length,0);
 // The status is only written when its text changes.
 assert.deepEqual(h.statuses.filter((text,i)=>text===h.statuses[i-1]),[]);
});

test('nothing is tried in the background; the return to the foreground tries at once',async()=>{
 const h=harness([true],true);
 h.retry.start();
 assert.equal(h.timers.length,0);assert.match(h.statuses.at(-1)!,/sichtbar/);
 h.setHidden(false);h.retry.now();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.reloads,1);
});

test('a reloaded page continues with the longer waits, and success resets them',()=>{
 const delays:number[]=[],statuses:string[]=[];let attempts=3;
 const retry=createBootRetry({check:async()=>false,reload:()=>{},status:text=>statuses.push(text),hidden:()=>false,
  attempts:{read:()=>attempts,write:value=>{attempts=value}},setTimer:(_run,delay)=>{delays.push(delay);return delay},clearTimer:()=>{}});
 retry.start();
 assert.deepEqual(delays,[30000]);
 retry.stop();retry.succeeded();
 assert.equal(retry.active,false);assert.equal(attempts,0);assert.equal(statuses.at(-1),'');
});
