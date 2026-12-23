import test from 'node:test';
import assert from 'node:assert/strict';
import {quickReply} from '../src/local-ai/quick-reply.mjs';
const user=content=>({role:'user',content});
test('single-turn wording requests preserve the subject and direction',()=>{
 for(const [question,phrase] of [
  ['想和领导谈工作安排，怎样礼貌开口？','工作安排'],
  ['请问我想跟主管聊聊项目进度，怎么开口呢？','项目进度'],
  ['同事帮忙做了报表，怎样简短感谢他？','报表'],
  ['室友帮我搬家，怎么谢谢她？','谢谢'],
  ['朋友失业了，我该怎么安慰他？','听你说'],
  ['朋友最近心情不好，我应该怎么安慰他？','听你说'],
  ['我想和同事商量调班，怎么说好呢？','跟我调班'],
  ['想找同事换班，怎么说？','跟你换个班'],
  ['我想和同事周五调班，怎么说？','周五的班'],
  ['想跟同事下周二换班，怎么说？','下周二方便吗'],
  ['想和同事后天调班，怎么说？','后天的班'],
  ['和客户沟通延期，如何礼貌开口？','能否']
 ]){
  const reply=quickReply([user(question)]);
  assert.ok(reply?.includes(phrase)&&reply.length<45,question);
 }
});
test('preserve context, corrections, constraints and unsupported requests for normal handling',()=>{
 const q='朋友失业了，我该怎么安慰他？';
 for(const text of ['我不想和同事调班，怎么说？','同事想和我调班，怎么说？','我想和同事周五下午调班，怎么说？','我想和同事周五和周六调班，怎么说？','我帮同事做了报表，怎么感谢他？','和客户沟通延期三天，如何开口？','朋友失业了，我该怎么安慰他？请给三个版本',q+'他不想活了','想和领导谈工作安排，怎么开口？请用英文','朋友失业了，不要安慰他','怎么拒绝同事借钱？']){
  assert.equal(quickReply([user(text)]),null,text);
 }
 assert.equal(quickReply([user('之前的情况'),{role:'assistant',content:'好的'},user(q)]),null);
});
