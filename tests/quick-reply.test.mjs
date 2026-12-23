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

test('bounded drafts preserve roles, dates, actions and the topic',()=>{
 for(const [q,expected] of [
  ['客户希望今天收到方案，但团队明天下午才能完成，怎么礼貌回复？',['今天收到的方案','明天下午才能完成']],
  ['合作方想周二看到报告，可是我们下周三上午才可以交付，如何回复？',['周二看到的报告','下周三上午才能交付']],
  ['同事请我替他主持明早的会议，我已经有安排了，怎么委婉拒绝？',['明早','没法替你主持会议']],
  ['主管让我代替她组织周五下午的活动，但是我另有安排，如何婉拒？',['周五下午','没法替您组织活动']],
  ['我和朋友因为旅行计划吵架了，想先道歉又担心对方不接受，怎么开口？',['抱歉','旅行计划','愿意聊']],
  ['我跟室友因为家务分工闹了矛盾，我想道歉，如何说？',['抱歉','家务分工']],
  ['朋友借了我的书一直没还，我想提醒他又怕尴尬，怎么开口？',['借给你的书','还我']],
  ['同事向我借了相机还没还，如何委婉提醒？',['借给你的相机','还我']]
 ]){
  const result=quickReply([user(q)]);
  assert.ok(result&&result.length<70,q);
  for(const word of expected)assert.ok(result.includes(word),q+' / '+word);
  assert.equal(quickReply([user(q+'请写三个版本')]),null);
  assert.equal(quickReply([user('先看上下文'),user(q)]),null);
 }
});
test('refuse to guess reversed, uncertain or additional facts',()=>{
 for(const q of ['我借了同事的书一直没还，怎么开口？','客户希望今天收到方案，但团队明天下午不一定能完成，怎么礼貌回复？','客户希望今天收到方案，但团队明天下午才能完成，不要说具体时间，怎么回复？','我请同事替我主持明早的会议，我已经有安排了，怎么拒绝？','我和朋友因为旅行计划吵架了，不想道歉，怎么开口？','同事请我替他主持明早的会议，我还没有安排，怎么拒绝？']){
  assert.equal(quickReply([user(q)]),null,q);
 }
});

test('local policy admits refusal synonyms before reviewed drafting',{skip:!process.env.ADE_POLICY_PATH},async()=>{
 const {pathToFileURL}=await import('node:url');
 const {preset,review}=await import(pathToFileURL(process.env.ADE_POLICY_PATH));
 for(const word of ['婉拒','推辞','回绝']){
  const messages=[user('主管让我代替她组织周五下午的活动，但是我另有安排，如何'+word+'？')];
  assert.ok(!preset(messages));
  assert.match(review(quickReply(messages)),/周五下午.*替您组织活动/);
 }
});
