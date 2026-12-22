import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {joinWav,splitVoice} from '../src/wav-parts.mjs';
test('pauses preserve all words and joined PCM has one correct header',()=>{
 const text='这周我还有两份报告需要核对，等我安排好时间，明天下午给你一个确切的答复。';
 const {parts}=splitVoice(text);
 assert.equal(parts.length,3);
 assert.equal(parts.join(''),text);
 assert.deepEqual(splitVoice('谢谢。').parts,['谢谢。']);
 const a=readFileSync(new URL('../voices/05/intro-05.wav',import.meta.url));
 const result=joinWav([a,a]);
 assert.equal(result.readUInt32LE(40),(a.length-44)*2);
 assert.equal(result.readUInt32LE(4),result.length-8);
 assert.ok(result.subarray(a.length).equals(a.subarray(44)));
 assert.throws(()=>joinWav([Buffer.from('not audio')]));
});
