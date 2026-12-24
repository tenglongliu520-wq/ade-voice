import test from 'node:test';
import assert from 'node:assert/strict';
import {collectReply} from '../src/local-ai/opening.mjs';
const enc=new TextEncoder();
async function* stream(parts,done=true){
 for(const content of parts){
  const bytes=enc.encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
  for(const b of bytes)yield Uint8Array.of(b);
 }
 if(done)yield enc.encode('data: [DONE]\n\n');
}
test('split model tokens produce one approved opening and complete text',async()=>{
 const heads=[],parts=['谢谢你','今天的帮助。','辛苦了。'];
 assert.equal(await collectReply(stream(parts),x=>x,x=>heads.push(x)),parts.join(''));
 assert.deepEqual(heads,['谢谢你今天的帮助。']);
});
test('reject interrupted generation and withhold unapproved openings',async()=>{
 const head=()=>assert.fail('unapproved');
 await collectReply(stream(['不应当直接发送。']),()=>'',head);
 await assert.rejects(collectReply(stream(['没有写完'],false),x=>x,head),/Incomplete/);
});

test('one sentence does not need a preview post before the final post',async()=>{
 const full='谢谢你今天的帮助。';
 const result=await collectReply(stream([full]),x=>x,()=>assert.fail('redundant preview'));
 assert.equal(result,full);
});
test('a later comma can end the first clause after a short greeting',async()=>{
 const heads=[];
 await collectReply(stream(['您好，感谢您的帮助，','这次真是太麻烦您了。']),x=>x,x=>heads.push(x));
 assert.deepEqual(heads,['您好，感谢您的帮助，']);
});

test('a repeated user prefix does not reserve the voice engine before final review',async()=>{
 const {replyWithOpening}=await import('../src/local-ai/opening-server.mjs');
 let output='';
 const res={writeHead(){this.headersSent=true;},write(s){output+=s;},end(s){output+=s;}};
 await replyWithOpening({body:'{"early":true}',res,abort:new AbortController(),
  messages:[{role:'user',content:'我想和同事商量调班，怎么说好呢？'}],
  answer:async(_,signal,preview)=>{preview('我想和同事商量调班。');return '我想确认一下。';}});
 assert.ok(!output.includes('"head"'));
 assert.ok(output.includes('我想确认一下。'));
});

test('a shared first clause can start once the draft differs from the question',async()=>{
 const {replyWithOpening}=await import('../src/local-ai/opening-server.mjs');
 let output='';
 const res={writeHead(){this.headersSent=true;},write(s){output+=s;},end(s){output+=s;}};
 await replyWithOpening({body:'{"early":true}',res,abort:new AbortController(),
  messages:[{role:'user',content:'朋友失业了，我该怎么安慰他？'}],
  answer:async(_,signal,preview)=>collectReply(stream(['朋友失业了，我该怎么安慰他','？可以先听他说。']),x=>x,preview)});
 assert.equal(output.split('\n')[0],'data: {"head":"朋友失业了，"}');
});

test('approved sentences are ordered and rejected tails stop progress',async()=>{
 const snapshots=[];
 const preview=Object.assign(s=>snapshots.push(s),{segments:true});
 const parts=['谢谢你今天的帮助。','明天再聊。','不应发送。','后续也不发。'];
 await collectReply(stream(parts),s=>s.includes('不应')?'拒绝':s.trim(),preview);
 assert.deepEqual(snapshots,[parts[0],parts[0]+parts[1]]);
});
test('concise budget preserves detailed requests',async()=>{
 const {tuneReply}=await import('../src/local-ai/reply-budget.mjs');
 for(const q of ['工作怎么开口？','请详细分析工作上的顾虑']){
  const body={messages:Array.from({length:11},()=>({content:'a'})),max_tokens:240};
  tuneReply(body,[{content:q}],{});
  assert.equal(body.max_tokens,q.includes('详细')?240:144);
  assert.equal(body.messages.length,q.includes('详细')?11:7);
 }
});
