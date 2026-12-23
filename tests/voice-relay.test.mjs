import {attachVoice,prepareOpening} from '../src/server/chat-voice.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleTts} from '../src/server/ade-tts.mjs';
import {handleVoiceHost} from '../src/server/ade-voice-relay.mjs';
import {voiceIdentity,sharedVoiceKey,seal,unseal} from '../src/server/ade-voice-envelope.mjs';

test('production schema round trip, offline readiness, host auth and confidential queue',async()=>{
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../src/server/ade-voice-relay.sql',import.meta.url),'utf8'));
  const db={prepare(sql){return {bind(...args){const s=sqlite.prepare(sql);return {first:async()=>s.get(...args),run:async()=>({meta:s.run(...args)})};}};},batch:async items=>Promise.all(items.map(s=>s.run()))};
  const url='https://test.invalid/api/ade/tts',token='unit-test';
  const health=async()=>(await (await handleTts(new Request(url),{db})).json()).ready;
  const identity=await voiceIdentity();
  const host=async(data,secret=token)=>handleVoiceHost(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({peer:identity.publicKey,...data})}),db,token);
  assert.equal(await health(),false);
  assert.equal((await host({op:'poll'},'wrong')).status,403);
  await host({op:'heartbeat'});assert.equal(await health(),true);
  const insert=sqlite.prepare('INSERT INTO ade_voice_job VALUES(?,?,?,?,?,?)');
  for(let i=0;i<5;i++){
    insert.run('finished-'+i,identity.publicKey,'','', 'done',Date.now()+60000);
    insert.run('old-host-'+i,'old-host','','','waiting',Date.now()+60000);
  }
  const answer='今天一起去划船。';
  const pending=host({op:'poll',wait:true});
  await new Promise(resolve=>setTimeout(resolve,50));
  const output=handleTts(new Request(url,{method:'POST',body:JSON.stringify({text:answer})}),{db});
  const job=(await(await pending).json()).job;
  assert.ok(job);assert.ok(!job.payload.includes(answer));
  assert.equal((await(await host({op:'poll'})).json()).job,null);
  const key=await sharedVoiceKey(identity.privateKey,job.peer);
  assert.equal(new TextDecoder().decode(await unseal(key,job.id,job.payload)),answer);
  await host({op:'done',id:job.id,payload:await seal(key,job.id,new TextEncoder().encode('RIFF-test'))});
  const response=await output;assert.equal(response.status,200);assert.match(response.headers.get('Server-Timing'),/^voice;dur=\d+$/);assert.equal(response.headers.get('X-Ade-Voice'),'05-Y07');assert.equal(await response.text(),'RIFF-test');
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM ade_voice_job WHERE state='working'").get().n,0);
  const pcmRequest=()=>handleTts(new Request(url,{method:'POST',headers:{Accept:'audio/L16'},body:JSON.stringify({text:answer})}),{db});
  for(const cancel of [false,true]){
   const pendingAudio=pcmRequest();
   const item=(await(await host({op:'poll',wait:true,quick:true})).json()).job;
   assert.match(item.id,/^pcm-/);
   const pcmKey=await sharedVoiceKey(identity.privateKey,item.peer);
   const part=Uint8Array.of(2,3,4,5);
   const encrypted=await seal(pcmKey,'part:'+item.id,part);
   await host({op:'progress',id:item.id,payload:encrypted});
   const stream=await pendingAudio;
   assert.match(stream.headers.get('Content-Type'),/^audio\/L16/);
   const reader=stream.body.getReader();
   assert.deepEqual((await reader.read()).value,part);
   if(cancel){await reader.cancel();}
   else{
    const full=Uint8Array.of(...part,6,7,8,9);
    await host({op:'done',id:item.id,payload:await seal(pcmKey,item.id,full)});
    assert.deepEqual((await reader.read()).value,full.slice(part.length));
    assert.ok((await reader.read()).done);
   }
   assert.equal(sqlite.prepare('SELECT count(*) AS n FROM ade_voice_job WHERE id=?').get(item.id).n,0);
  }
  const reply=()=>new Response('data: '+JSON.stringify({delta:answer})+'\n\ndata: {"done":true}\n\n');
  const old=reply();
  assert.equal(await attachVoice(new Request(url),db,old),old);
  const joined=await attachVoice(new Request(url,{method:'POST',headers:{Accept:'application/x-ade-voice'}}),db,reply());
  const combined=joined.body.getReader();
  assert.deepEqual(JSON.parse(new TextDecoder().decode((await combined.read()).value)),{delta:answer,head:answer});
  const inlineJob=(await(await host({op:'poll',wait:true})).json()).job;
  const inlineKey=await sharedVoiceKey(identity.privateKey,inlineJob.peer);
  const data=Uint8Array.of(1,2,3,4);
  await host({op:'done',id:inlineJob.id,payload:await seal(inlineKey,inlineJob.id,data)});
  assert.deepEqual((await combined.read()).value,data);
  assert.equal((await combined.read()).done,true);
  for(const match of [true,false]){
   const req=new Request(url,{method:'POST',headers:{Accept:'application/x-ade-voice'}});
   const opening=prepareOpening(req,db);
   opening.start(match?answer:'另一条已审核的句子。');
   const early=(await(await host({op:'poll',wait:true})).json()).job;
   const earlyKey=await sharedVoiceKey(identity.privateKey,early.peer);
   await host({op:'done',id:early.id,payload:await seal(earlyKey,early.id,Uint8Array.of(7,8))});
   const response=await attachVoice(req,db,reply(),opening);
   opening.discard();
   assert.equal(response.headers.get('X-Ade-Overlap'),match?'1':null);
   const rd=response.body.getReader();
   await rd.read();
   if(!match){
    const fresh=(await(await host({op:'poll',wait:true})).json()).job;
    const freshKey=await sharedVoiceKey(identity.privateKey,fresh.peer);
    await host({op:'done',id:fresh.id,payload:await seal(freshKey,fresh.id,data)});
   }
   assert.deepEqual((await rd.read()).value,match?Uint8Array.of(7,8):data);
   assert.ok((await rd.read()).done);
  }
  sqlite.close();
});

import {fixedReply} from '../src/server/chat-queue.mjs';
test('fixed answers are scoped to a single exact greeting',()=>{
 const ask=content=>({role:'user',content});
 assert.equal(fixedReply([ask('早上好！')]),'早呀，今天感觉怎么样？');
 assert.match(fixedReply([ask('你是谁？')]),/^我是阿德/);
 assert.equal(fixedReply([ask('你是谁？我想求助。')]),null);
 assert.equal(fixedReply([ask('聊聊'),{role:'assistant',content:'好'},ask('你是谁？')]),null);
});
