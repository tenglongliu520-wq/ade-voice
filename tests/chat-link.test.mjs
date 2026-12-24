import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {chat,host} from '../src/server/chat-queue.mjs';
import {voiceIdentity,sharedVoiceKey,seal,unseal} from '../src/server/ade-voice-envelope.mjs';

async function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('../src/server/chat-queue.sql',import.meta.url),'utf8'));
 const db={prepare(sql){return {bind(...args){const s=sqlite.prepare(sql);return {first:async()=>s.get(...args),run:async()=>({meta:s.run(...args)})};}};},batch:async items=>Promise.all(items.map(s=>s.run()))};
 const origin='https://test.invalid',token='b'.repeat(64);
 const hash=createHash('sha256').update(token).digest('hex');
 const identity=await voiceIdentity();
 sqlite.prepare('INSERT INTO ade_chat_host VALUES(1,?,?)').run(identity.publicKey,Date.now());
 const post=async data=>(await host(new Request(origin,{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({peer:identity.publicKey,...data})}),db,hash)).json();
 const ask=(content,preview,segments=false)=>chat(new Request(origin,{method:'POST',headers:{origin,'Content-Type':'application/json',Accept:'application/x-ade-voice',...(segments?{'X-Ade-Stream':'sentences-v1'}:{})},body:JSON.stringify({messages:[{role:'user',content}]})}),db,hash,preview);
 return {post,ask,identity,sqlite};
}
test('reviewed template avoids queue, still rate limited',async()=>{
 const {ask,sqlite}=await fixture();
 for(let i=0;i<6;i++){
  const r=await ask('我想和同事商量调班，怎么说好呢？');
  assert.equal(r.headers.get('X-Ade-Path'),'template');
  assert.match(await r.text(),/你方便跟我调班吗/);
 }
 assert.equal((await ask('怎么说？')).status,429);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ade_chat_job').get().n,0);
});
test('relay isolates timings from encrypted messages and preserves early preview',async()=>{
 const {post,ask,identity,sqlite}=await fixture();
 let first;
 const pending=ask('客户对计划还不满意，有什么建议？',s=>first=s);
 const {job}=await post({op:'poll'});
 const key=await sharedVoiceKey(identity.privateKey,job.peer);
 const body=JSON.parse(new TextDecoder().decode(await unseal(key,'ask:'+job.id,job.payload)));
 assert.equal(body.early,true);
 const enc=async(op,text)=>post({op,id:job.id,payload:await seal(key,(op==='done'?'reply':op)+':'+job.id,new TextEncoder().encode(text))});
 assert.ok((await enc('head','谢谢反馈。')).accepted);
 await new Promise(r=>setTimeout(r,300));
 assert.ok((await enc('done','谢谢反馈。具体是哪一部分呢？')).accepted);
 const r=await pending;
 assert.equal(first,'谢谢反馈。');
 assert.equal(r.headers.get('X-Ade-Trace'),job.id);
 assert.match(r.headers.get('Server-Timing'),/queue;dur=\d+, hostRound;dur=\d+, collect;dur=\d+/);
 assert.match(await r.text(),/具体是哪/);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ade_chat_job').get().n,0);
});

test('approved sentences arrive before completion, without duplicate text',async()=>{
 const {ask,post,identity}=await fixture();
 const response=await ask('客户对计划有意见，有什么建议？',()=>assert.fail(),true);
 assert.equal(response.headers.get('X-Ade-Path'),'sentences');
 const reader=response.body.getReader(),dec=new TextDecoder();
 await reader.read();
 const {job}=await post({op:'poll'});
 const key=await sharedVoiceKey(identity.privateKey,job.peer);
 const send=async(op,s)=>post({op,id:job.id,payload:await seal(key,(op==='done'?'reply':op)+':'+job.id,new TextEncoder().encode(s))});
 const first='先问清楚对方的顾虑。',second='再确认截止日期。';
 await send('head',JSON.stringify({approved:first}));
 assert.equal(JSON.parse(dec.decode((await reader.read()).value).split('\n')[0].slice(6)).delta,first);
 await send('head',JSON.stringify({approved:first+second}));
 assert.equal(JSON.parse(dec.decode((await reader.read()).value).split('\n')[0].slice(6)).delta,second);
 await send('done',first+second);
 assert.ok(JSON.parse(dec.decode((await reader.read()).value).split('\n')[0].slice(6)).done);
 assert.ok((await reader.read()).done);
});
