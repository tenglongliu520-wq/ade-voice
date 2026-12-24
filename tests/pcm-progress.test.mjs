import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {collectPcm} from '../src/pcm-progress.mjs';

test('align first upload to playback while retaining short-clip support',async()=>{
 for(const [chars,first] of [[5,30720],[6,30720],[7,61440],[16,61440],[19,61440]]){
  const uploads=[],stats={};
  const chunks=[Buffer.alloc(30721,1),Buffer.alloc(30719,2),Buffer.alloc(30720,3)];
  const result=await collectPcm(chunks,chars,b=>uploads.push(b),stats);
  assert.deepEqual(result,Buffer.concat(chunks));
  assert.deepEqual(uploads,[result.subarray(0,first)]);
  assert.equal(stats.progressBytes,first);
 }
});
test('busy pipe publishes the latest prefix without awaiting another block',async()=>{
 const uploads=[];
 let release,seen;
 const first=new Promise(resolve=>{release=resolve;});
 const second=new Promise(resolve=>{seen=resolve;});
 async function* body(){
  yield Buffer.alloc(61440,1);
  yield Buffer.alloc(54720,2);
  release();
  await second;
  yield Buffer.alloc(10000,3);
 }
 const result=await collectPcm(body(),20,async b=>{
  uploads.push(b);
  if(uploads.length===1)await first;
  else seen();
 },{},1);
 assert.deepEqual(uploads,[result.subarray(0,61440),result.subarray(0,116160)]);
});
test('short stream sends only final audio and suppresses a queued tail',async()=>{
 let calls=0;
 const publish=()=>{calls++;};
 await collectPcm([Buffer.alloc(50000)],10,publish);
 assert.equal(calls,0);
 async function* body(){yield Buffer.alloc(61440);await delay(5);yield Buffer.alloc(30720);}
 await collectPcm(body(),9,publish);
 await delay(50);
 assert.equal(calls,1);
});
test('invalid and cancelled streams fail, failed progress can still finish',async()=>{
 for(const n of [0,101,1300002])await assert.rejects(collectPcm([Buffer.alloc(n)],8,()=>{}));
 await assert.rejects(collectPcm([Buffer.alloc(61440)],9,()=>({accepted:false})));
 const b=Buffer.alloc(61440,7);
 assert.deepEqual(await collectPcm([b],9,()=>{throw Error('offline');}),b);
});
