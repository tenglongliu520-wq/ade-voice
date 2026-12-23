import test from 'node:test';
import assert from 'node:assert/strict';
import {briefAdvice,completeAdvice,configureAdvice} from '../src/local-ai/brief-advice.mjs';
import {collectReply} from '../src/local-ai/opening.mjs';

const plan=q=>briefAdvice([{role:'user',content:q}]);
const brief=plan('每次开会我都担心说错话，怎样才能放松一点？');
const review=x=>x.trim();
test('advice mode only handles short everyday single questions',()=>{
 assert.ok(brief);
 for(const q of ['朋友生气了，怎么回复？','怎么和同事沟通？请给三个例子','我工作压力大，怎么放松，怎样休息？','朋友想自残，我该怎么办？','工作压力很大，如何缓解？请详细说','开会紧张怎么放松，列出几种方法','朋友的合同如何处理？','今天开会心情很好。','我想练习沟通，怎么说才好？'])assert.equal(plan(q),null,q);
 const m={role:'user',content:'我开会时怎么放松？'};
 assert.equal(briefAdvice([m,m]),null);
 assert.equal(briefAdvice([m],{draft:true}),null);
});
test('incomplete, unsafe, quoted and enumerated replies keep full review',()=>{
 for(const s of ['你可以先想想。','你可以先在会议上表达你的观点，然后听听同事','你可以先对他说：“等一下，我还没有说完。','你可以先了解对方的想法，第一步是倾听。'])assert.equal(completeAdvice(s,review),null);
 assert.equal(completeAdvice('你可以先把要说的话写下来，然后大声读一遍。',()=>''),null);
});
test('stop and release the model stream at the reviewed answer',async()=>{
 let closed=false;
 async function* tokens(){
  try{
   for(const content of ['把要说的话写下来，','然后大声读一遍。后面的解释'])yield new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n');
   assert.fail('should not request more tokens');
  }finally{closed=true;}
 }
 const heads=[];
 assert.equal(await collectReply(tokens(),review,h=>heads.push(h),brief),'你可以先把要说的话写下来，然后大声读一遍。');
 assert.ok(closed);
});

test('configure the same reviewed answer for non-preview callers and preserve explicit requests',()=>{
 const messages=[{role:'system',content:'规则'},{role:'user',content:'和同事如何建立信任？'},{role:'assistant',content:'前缀'}];
 const body={messages,stream:false};
 const plan=configureAdvice(body,[messages[1]],{});
 assert.equal(messages[2].content,'前缀'+plan.prefix);
 assert.equal(body.stream,true);
 assert.ok(messages[0].content.startsWith('规则'));
 const normal={messages:[],stream:false};
 assert.equal(configureAdvice(normal,[{role:'user',content:'怎么和同事交流，请列出三步'}],{}),null);
 assert.equal(normal.stream,false);
});
test('an interrupted short answer cannot escape review',async()=>{
 async function* stream(){
  yield new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:'写下几句你想说的话，然后练习朗读。'}}]})+'\n');
 }
 await assert.rejects(collectReply(stream(),()=>'',null,brief),/Incomplete/);
});

test('meeting speech is a communication topic',{skip:!process.env.ADE_POLICY_PATH},async()=>{
 const {pathToFileURL}=await import('node:url');
 const {preset}=await import(pathToFileURL(process.env.ADE_POLICY_PATH));
 const messages=[{role:'user',content:'刚换了新岗位，开会时怎样让自己的发言更有条理？'}];
 assert.ok(!preset(messages));
 assert.ok(briefAdvice(messages));
});

test('warmup stays local, requests one token and yields to live work',async()=>{
 const {warmAdvice}=await import('../src/local-ai/brief-advice.mjs');
 let call;
 const request=async(url,options)=>{call=options;return new Response('ok');};
 warmAdvice('https://outside.invalid',{},'system',request);
 assert.equal(call,undefined);
 const cancel=warmAdvice('http://127.0.0.1:11495',{},'system',request);
 const body=JSON.parse(call.body);
 assert.equal(body.max_tokens,1);
 assert.ok(body.cache_prompt);
 assert.equal(body.stream,false);
 assert.equal(call.redirect,'error');
 cancel();
 assert.equal(call.signal.aborted,true);
});
