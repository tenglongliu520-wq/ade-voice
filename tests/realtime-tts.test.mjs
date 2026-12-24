import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {handleTts} from '../src/server/ade-tts.mjs';
const request=text=>new Request('https://site.test/api/ade/tts',{method:'POST',headers:{origin:'https://site.test'},body:JSON.stringify({text})});
const config={url:'https://voice.test/tts',token:'test-only'};
const selectedLine='你好，我是阿德。不用急，慢慢说，我在听。不管什么事，我们一起想办法。';
test('unconfigured service gives actionable status and never claims ready',async()=>{
 assert.equal((await (await handleTts(new Request('https://site.test/api/ade/tts'))).json()).ready,false);
 assert.equal((await handleTts(request('你好'))).status,503);
});
test('new answer is sent to selected 05/Y07 synthesis with server-only auth',async()=>{
 const r=await handleTts(request('新的回答'),config,async(url,options)=>{assert.equal(url,config.url);assert.equal(options.headers.Authorization,'Bearer test-only');assert.deepEqual(JSON.parse(options.body),{text:'新的回答',voice:'05',voice_id:'Y07'});return new Response('RIFF-test',{headers:{'Content-Type':'audio/wav','X-Ade-Voice':'05-Y07'}})});
 assert.equal(r.status,200);assert.equal(r.headers.get('X-Ade-Voice'),'05-Y07');assert.equal(await r.text(),'RIFF-test');
});
test('rejects invalid requests before synthesis',async()=>{
 for(const text of ['',null,'x'.repeat(1601)])assert.equal((await handleTts(request(text),config)).status,400);
 assert.equal((await handleTts(new Request('https://site.test/api/ade/tts',{method:'POST',headers:{origin:'https://foreign.test'}}),config)).status,403);
});
test('wrong voice and provider failures cannot leak or play another voice',async()=>{
 for(const response of [new Response('secret',{status:500}),new Response('secret',{headers:{'Content-Type':'audio/wav','X-Ade-Voice':'other'}}),new Response('secret',{headers:{'Content-Type':'text/html','X-Ade-Voice':'05-Y07'}})]){const r=await handleTts(request('你好'),config,async()=>response);assert.ok(r.status>=500);assert.doesNotMatch(await r.text(),/secret|test-only/);}
});
function player(failure=false,chat=null,holdPlayback=false){
 const nodes=new Map(),calls=[],endings=[];const node=()=>({textContent:'',value:'',checked:true,disabled:false,append(){},setAttribute(){},classList:{toggle(){}},parentElement:{classList:{toggle(){}}}});
 const document={hidden:false,createElement:node,querySelector(s){if(!nodes.has(s))nodes.set(s,node());return nodes.get(s)}};
 let played=0;class Context{state='running';resume(){return Promise.resolve()}createBuffer(){return {}}createBufferSource(){return {connect(){},disconnect(){},start(){if(this.onended){played++;if(holdPlayback)endings.push(()=>this.onended());else queueMicrotask(()=>this.onended());}},stop(){this.onended?.()}}}createAnalyser(){return {connect(){},disconnect(){}}}decodeAudioData(){return Promise.resolve({})}}
 const source=fs.readFileSync(new URL('../src/frontend/cloud-chat.js',import.meta.url),'utf8');
 new vm.Script(source); // The browser parses the entire chat script before starting playback.
 const prefix=source.slice(0,source.indexOf(' function combineDraft('));
 const sandbox={AbortSignal,performance,window:{AudioContext:Context,OfflineAudioContext:Context},document,CompanionAvatar:class{setState(){}},AbortController,TextDecoder,WebSocket,queueMicrotask,fetch:async(url,options)=>{calls.push({url,options});if(url==='/api/ade/chat')return new Response(chat);if(url.includes('manifest'))return {ok:true,json:async()=>({voice:'05',voice_id:'Y07',clips:[{text:'预录回答',src:'/voice-05/clip.wav'},{text:selectedLine,src:'/voice-05/reference.wav'}]})};return failure?{ok:false,json:async()=>({detail:'语音服务尚未连接'})}:{ok:true,arrayBuffer:async()=>new ArrayBuffer(8)}}};
 vm.runInNewContext(prefix+'service.ready=true;service.tts=true;window.test={initialPcmBytes,service,ensureVoice,warmOpenings,deviceClips,extraNames,extraVersion,openingVersion,openingNames,speechBoundary,send,queueSpeech,stopSpeech,addDeviceRead};})();',sandbox);
 return {sandbox,calls,nodes,endings,get played(){return played}};
}
const settle=()=>new Promise(r=>setTimeout(r,20));
test('player keeps prerecorded voice and synthesizes unseen AI text',async()=>{
 const p=player();p.sandbox.window.test.queueSpeech('新的AI回答');await settle();assert.ok(p.calls.some(c=>c.url==='/api/ade/tts'&&JSON.parse(c.options.body).text==='新的AI回答'));assert.equal(p.played,1);
 p.calls.length=0;p.sandbox.window.test.queueSpeech('预录回答');await settle();assert.ok(p.calls.some(c=>c.url==='/voice-05/clip.wav'));assert.ok(!p.calls.some(c=>c.url==='/api/ade/tts'));
});

test('the complete original 05 line uses its recording before synthesis splits long text',async()=>{
 const p=player();
 p.sandbox.window.test.queueSpeech('“'+selectedLine+'”');await settle();
 assert.deepEqual(p.calls.map(c=>c.url),['/voice-05/manifest.json?v=05intro','/voice-05/reference.wav']);
 assert.equal(p.played,1);
});
test('player surfaces service errors and honors disabled auto speak',async()=>{
 const p=player(true);p.sandbox.window.test.queueSpeech('新回答');await settle();assert.match(p.nodes.get('#status').textContent,/尚未连接/);assert.equal(p.played,0);
 p.calls.length=0;p.nodes.get('#autoSpeak').checked=false;p.sandbox.window.test.queueSpeech('不应朗读');await settle();assert.equal(p.calls.length,0);
});

test('automatic reading shows progress and offers device speech after a failure',async()=>{
 const p=player(true), additions=[];
 const entry={article:{append:node=>additions.push(node)},body:{textContent:'新回答'}};
 p.sandbox.window.speechSynthesis={};
 p.sandbox.window.SpeechSynthesisUtterance=class{};
 assert.equal(p.sandbox.window.test.queueSpeech('新回答',entry),true);
 assert.match(additions[0].textContent,/自动播放/);
 assert.equal(additions.length,1);
 await settle();
 assert.match(additions[0].textContent,/尚未连接/);
 assert.match(additions[1].textContent,/用设备声音朗读/);
});

test('first sentence is requested before text ends and second synthesis overlaps playback',async()=>{
 let response;
 const stream=new ReadableStream({start(controller){response=controller;}});
 const encoder=new TextEncoder();
 const event=packet=>response.enqueue(encoder.encode('data: '+JSON.stringify(packet)+'\n\n'));
 const p=player(false,stream,true);
 const answer='谢谢你想到我。我手上的工作还没完成，今天暂时帮不了你。明早如果还需要，我可以抽十分钟一起看看。';
 const sent=p.sandbox.window.test.send('怎么回复同事？');
 event({delta:'谢谢你想到我。'});await settle();
 const segments=()=>p.calls.filter(c=>c.url==='/api/ade/tts').map(c=>JSON.parse(c.options.body).text);
 assert.deepEqual(segments(),['谢谢你想到我。']);
 const timing=p.sandbox.window.adeLastTiming;
 assert.ok(timing.textMs<=timing.prepareMs&&timing.prepareMs<=timing.audioRequestMs&&timing.audioRequestMs<=timing.downloadMs&&timing.downloadMs<=timing.decodeMs&&timing.decodeMs<=timing.playMs);
 assert.equal(p.played,1);
 event({delta:answer.slice('谢谢你想到我。'.length)});event({done:true});response.close();
 await sent;await settle();
 assert.equal(p.played,1);
 assert.equal(segments().length,2);
 p.endings.shift()();await settle();p.endings.shift()();await settle();p.endings.shift()();
 assert.equal(segments().join(''),answer);
 const spoken=[],buttons=[];
 const voice={lang:'zh-CN'};
 p.sandbox.window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
 p.sandbox.window.speechSynthesis={getVoices:()=>[{lang:'en-US'},voice],speak:(utterance)=>{spoken.push(utterance);utterance.onstart();},cancel(){}};
 p.sandbox.window.test.addDeviceRead({article:{append:b=>buttons.push(b)}},answer);
 assert.equal(spoken.length,0);
 assert.match(buttons[0].textContent,/设备声音/);
 buttons[0].onclick();
 assert.equal(spoken[0].text,answer);assert.equal(spoken[0].voice,voice);
 spoken[0].onend();
 assert.match(p.nodes.get('#status').textContent,/设备朗读完毕/);
});

test('Workers-compatible redirect mode never follows credentials to a new host',async()=>{
 let calls=0;const r=await handleTts(request('早呀，今天想聊点什么？'),config,async(url,options)=>{calls++;if(options.redirect==='error')throw new TypeError('Unsupported redirect mode: error');assert.equal(options.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://untrusted.test/'}});});assert.equal(calls,1);assert.equal(r.status,503);
});

test('stop reading cancels playback and prefetch, keeps streaming, allows full replay and next turn',async()=>{
 let response;
 const stream=new ReadableStream({start(controller){response=controller;}});
 const event=packet=>response.enqueue(new TextEncoder().encode('data: '+JSON.stringify(packet)+'\n\n'));
 const p=player(false,stream,true);
 const sent=p.sandbox.window.test.send('测试');
 event({delta:'第一句。第二句。'});await settle();
 const button=p.nodes.get('#readControl');
 assert.match(button.textContent,/停止朗读/);
 button.onclick();
 assert.equal(p.calls.find(c=>c.url==='/api/ade/chat').options.signal.aborted,false);
 assert.ok(p.calls.filter(c=>c.url==='/api/ade/tts').every(c=>c.options.signal.aborted));
 event({delta:'第三句。'});event({done:true});response.close();await sent;await settle();
 assert.equal(p.played,1);
 assert.match(button.textContent,/重新朗读/);
 button.onclick();await settle();
 assert.equal(JSON.parse(p.calls.at(-1).options.body).text,'第一句。第二句。第三句。');
 assert.equal(p.played,2);
 button.onclick();
 assert.equal(p.nodes.get('#autoSpeak').checked,true);
 assert.equal(p.sandbox.window.test.queueSpeech('下一轮。'),true);await settle();
 assert.equal(p.played,3);
});
test('cancel synthesis before first audio and stop device speech',async()=>{
 const p=player(),api=p.sandbox.window.test;
 api.queueSpeech('取消合成。');
 const button=p.nodes.get('#readControl');
 assert.match(button.textContent,/取消朗读/);
 button.onclick();await settle();assert.equal(p.played,0);
 let start,cancelled=0;
 p.sandbox.window.SpeechSynthesisUtterance=class{};
 p.sandbox.window.speechSynthesis={getVoices:()=>[],speak:u=>u.onstart(),cancel:()=>cancelled++};
 api.addDeviceRead({article:{append:b=>start=b}},'设备朗读。');
 start.onclick();button.onclick();assert.equal(cancelled,1);
 assert.match(button.textContent,/重新朗读/);
});

test('short opening clause only for first long reply',()=>{
 const split=player().sandbox.window.test.speechBoundary;
 const line='谢谢你想到我呀，我手上的工作还没完成，今天暂时帮不了你。';
 assert.equal(split(line,true,true),8);
 assert.equal(split(line,true,false),8);
 assert.equal(split('好的，明天见。',true,true),7);
});

test('PCM starts before completion and handles odd packet boundaries and stop',async()=>{
 for(const cancel of [false,true]){
  const p=player(),ctx=p.sandbox.window.AudioContext.prototype;
  ctx.currentTime=0;
  ctx.createBuffer=(_,size,rate)=>({sampleRate:rate,duration:size/rate,getChannelData:()=>new Float32Array(size)});
  const original=p.sandbox.fetch;
  let control,aborted=false;
  p.sandbox.fetch=(url,options)=>url!=='/api/ade/tts'?original(url,options):new Response(new ReadableStream({
   start(c){control=c;},cancel(){aborted=true;}
  }),{headers:{'Content-Type':'audio/L16; rate=24000; channels=1'}});
  p.sandbox.window.test.queueSpeech('分段播放。');await settle();
  control.enqueue(new Uint8Array(30719));await settle();
  assert.equal(p.played,0);
  control.enqueue(new Uint8Array(2));await settle();
  assert.equal(p.played,1);
  if(cancel){p.sandbox.window.test.stopSpeech();await settle();assert.ok(aborted);}
  else{control.enqueue(new Uint8Array(3839));control.close();await settle();assert.equal(p.played,2);}
 }
});

test('inline audio splits UTF8 safely without a second TTS request',async()=>{
 const p=player();
 const ctx=p.sandbox.window.AudioContext.prototype;
 ctx.currentTime=0;
 ctx.createBuffer=(_,size,rate)=>({sampleRate:rate,duration:size/rate,getChannelData:()=>new Float32Array(size)});
 Object.assign(p.sandbox,{Response,Uint8Array});
 const phrase='辛苦了。';
 const msg=new TextEncoder().encode(JSON.stringify({delta:phrase,head:phrase})+'\n');
 const original=p.sandbox.fetch;
 let control;
 p.sandbox.fetch=(url,options)=>url!=='/api/ade/chat'?original(url,options):new Response(new ReadableStream({
  start(c){control=c;c.enqueue(msg.slice(0,12));c.enqueue(Uint8Array.of(...msg.slice(12),1,2));}
 }),{headers:{'Content-Type':'application/x-ade-voice'}});
 await p.sandbox.window.test.send('怎么感谢同事？');await settle();
 assert.equal(p.played,0);
 control.enqueue(new Uint8Array(30718));await settle();
 assert.equal(p.played,1);
 control.close();await settle();
 assert.ok(!p.calls.some(x=>x.url==='/api/ade/tts'));
});

test('a fixed clip is downloaded once on replay',async()=>{
 const p=player();
 p.sandbox.window.test.queueSpeech('预录回答');await settle();
 p.sandbox.window.test.queueSpeech('预录回答');await settle();
 assert.equal(p.calls.filter(c=>c.url==='/voice-05/clip.wav').length,1);
 assert.equal(p.played,2);
});

test('opening keeps a greeting with the next clause and respects numeric separators',()=>{
 const cut=player().sandbox.window.test.speechBoundary;
 for(const [line,part] of [
  ['您好，麻烦您看看，这份文件有哪些地方需要再改一下。','您好，麻烦您看看，'],
  ['朋友失业了，作为朋友你可以先听听他的感受。','朋友失业了，'],
  ['请您明天10:30到场，先到前台签到。','请您明天10:30到场，'],
  ['总金额为12,000元，请确认一下明细。','总金额为12,000元，'],
  ['早呀，今天感觉怎么样？','早呀，今天感觉怎么样？'],
  ['我是阿德，得体说的 AI 沟通伙伴。','我是阿德，得体说的 AI 沟通伙伴。']
 ])assert.equal(line.slice(0,cut(line,true,true)),part);
});

test('empty inline audio retries once before playback',async()=>{
 const p=player();
 const ctx=p.sandbox.window.AudioContext.prototype;
 ctx.currentTime=0;
 ctx.createBuffer=(_,size,rate)=>({sampleRate:rate,duration:size/rate,getChannelData:()=>new Float32Array(size)});
 Object.assign(p.sandbox,{Response,Uint8Array});
 const phrase='辛苦了。';
 const msg=new TextEncoder().encode(JSON.stringify({delta:phrase,head:phrase})+'\n');
 const original=p.sandbox.fetch;
 let retries=0;
 p.sandbox.fetch=(url,options)=>{
  if(url==='/api/ade/chat')return new Response(msg,{headers:{'Content-Type':'application/x-ade-voice'}});
  if(url==='/api/ade/tts'){
   retries++;
   assert.equal(JSON.parse(options.body).text,phrase);
   return new Response(new Uint8Array(30720),{headers:{'Content-Type':'audio/L16'}});
  }
  return original(url,options);
 };
 await p.sandbox.window.test.send('怎么感谢同事？');await settle();
 assert.equal(retries,1);
 assert.equal(p.played,1);
});


test('invalid pack does not advertise local playback',async()=>{
 const p=player();
 p.sandbox.window.crypto=globalThis.crypto;
 p.sandbox.navigator={};
 p.sandbox.fetch=async()=>new Response(new Uint8Array(64368));
 await p.sandbox.window.test.warmOpenings();
 assert.equal(p.sandbox.window.test.deviceClips.size,0);
});
for(const extra of [false,true]){
 const header=extra?'X-Ade-Extra':'X-Ade-Openings';
 test(header+' skips relay only for exact opt-in matches',async()=>{
 const {prepareOpening,attachVoice}=await import('../src/server/chat-voice.mjs');
 const api=player().sandbox.window.test;
 const openingVersion=extra?api.extraVersion:api.openingVersion;
 const openingNames=extra?api.extraNames:api.openingNames;
 const request=new Request('https://site.test/chat',{method:'POST',headers:{
  Accept:'application/x-ade-voice',[header]:openingVersion}});
 let queries=0;
 const db={prepare(){queries++;throw Error('unexpected queue')}};
 for(const head of openingNames){
  const opening=prepareOpening(request,db);
  opening.start(head);
  const body='data: '+JSON.stringify({delta:head+'想跟你商量一下。'})+'\n\ndata: {"done":true}\n\n';
  const result=await attachVoice(request,db,new Response(body),opening);
  assert.equal(await result.text(),body);
 }
 assert.equal(queries,0);
 for(const version of ['',openingVersion+'-other']){
  const old=new Request('https://site.test/chat',{method:'POST',headers:{
   Accept:'application/x-ade-voice',[header]:version}});
  const opening=prepareOpening(old,db);
  opening.start(openingNames[0]);
  assert.ok(opening.take(openingNames[0]));
 }
});
test(header+' decoder failure never advertises partial playback',{skip:!process.env.ADE_OPENINGS_DIR},async()=>{
 const p=player(),api=p.sandbox.window.test;
 Object.assign(p.sandbox,{navigator:{},Response,Uint8Array});
 p.sandbox.window.crypto=globalThis.crypto;
 let calls=0;
 p.sandbox.window.OfflineAudioContext=class{
  async decodeAudioData(){
   if(++calls===2)throw Error('unsupported frame');
   return {duration:1};
  }
 };
 p.sandbox.fetch=async url=>new Response(fs.readFileSync(process.env.ADE_OPENINGS_DIR+url));
 await api.warmOpenings(extra);
 assert.ok(calls>=2);
 assert.equal(api.deviceClips.size,0);
});
test(header+' plays after text without a voice job',{skip:!process.env.ADE_OPENINGS_DIR},async()=>{
 const p=player(),api=p.sandbox.window.test;
 const ctx=p.sandbox.window.AudioContext.prototype;
 ctx.currentTime=0;
 ctx.decodeAudioData=async()=>({duration:1});
 ctx.createBuffer=(_,size,rate)=>({sampleRate:rate,duration:size/rate,getChannelData:()=>new Float32Array(size)});
 p.sandbox.window.crypto=globalThis.crypto;
 Object.assign(p.sandbox,{navigator:{},Response,Uint8Array});
 const orig=p.sandbox.fetch;
 let version;
 p.sandbox.fetch=(url,options)=>{
  if(url.endsWith('.bin'))return new Response(fs.readFileSync(process.env.ADE_OPENINGS_DIR+url));
  if(url==='/api/ade/chat'){
   version=options.headers[header];
   return new Response('data: '+JSON.stringify({delta:(extra?api.extraNames:api.openingNames)[0]})+'\n\ndata: {"done":true}\n\n');
  }
  return orig(url,options);
 };
 await api.warmOpenings(extra);
 assert.equal(api.deviceClips.size,extra?11:7);
 await api.send('怎么调班？');await settle();
 assert.equal(version,extra?api.extraVersion:api.openingVersion);
 assert.equal(p.played,1);
 assert.ok(!p.calls.some(c=>c.url==='/api/ade/tts'));
 const timing=p.sandbox.window.adeLastTiming;
 assert.ok(timing.playMs>=timing.deviceClipMs&&timing.deviceClipMs>=timing.textMs);
});
}

for(const action of ['ready','cancel','offline','disable']){
 test('late voice probe after complete reply: '+action,async()=>{
  const p=player(false,'data: {"delta":"Hello world!"}\n\ndata: {"done":true}\n\n');
  const api=p.sandbox.window.test;
  api.service.tts=false;
  let release,probes=0;
  const original=p.sandbox.fetch;
  p.sandbox.fetch=(url,options)=>{
   if(url!=='/api/ade/tts'||options.method==='POST')return original(url,options);
   probes++;
   return new Promise(resolve=>{release=resolve});
  };
  p.sandbox.navigator={connection:{saveData:true}};
  const probe=api.ensureVoice();
  await api.send('hello');
  assert.equal(probes,1);
  assert.equal(p.played,0);
  assert.ok(p.sandbox.window.adeLastTiming.textMs>=0);
  if(action==='cancel')api.stopSpeech();
  if(action==='disable')p.sandbox.document.querySelector('#autoSpeak').checked=false;
  release(Response.json({ready:action!=='offline'}));
  await probe;await settle();
  assert.equal(p.played,action==='ready'?1:0);
 });
}

test('approved audio starts before EOF and each new sentence plays exactly once',async()=>{
 let response;
 const stream=new ReadableStream({start(c){response=c}});
 const p=player(false,stream);
 const send=packet=>response.enqueue(new TextEncoder().encode('data: '+JSON.stringify(packet)+'\n\n: padding\n\n'));
 const pending=p.sandbox.window.test.send('请问怎么沟通？');
 send({delta:'先了解真实需求。',approved:true,approvedMs:10});
 await settle();
 assert.equal(p.played,1);
 assert.equal(p.sandbox.window.adeLastTiming.completeMs,undefined);
 send({delta:'再商量下一步。',approved:true,approvedMs:20});
 send({done:true,timing:{polls:4}});
 response.close();
 await pending;await settle();
 assert.equal(p.played,2);
 assert.equal(p.sandbox.window.adeLastTiming.approvedMs,10);
 assert.deepEqual(p.calls.filter(c=>c.url==='/api/ade/tts').map(c=>JSON.parse(c.options.body).text),['先了解真实需求。','再商量下一步。']);
});

for(const empty of [false,true]){
 test('mixed response '+(empty?'retries empty audio once':'starts on 16 KiB before text and audio EOF'),async()=>{
  const {frame,firstVoice}=await import('../src/server/chat-voice.mjs');
  const p=player(),ctx=p.sandbox.window.AudioContext.prototype;
  ctx.currentTime=0;
  ctx.createBuffer=(_,size,rate)=>({sampleRate:rate,duration:size/rate,getChannelData:()=>new Float32Array(size)});
  Object.assign(p.sandbox,{ReadableStream,Uint8Array});
  let wire,source;
  const original=p.sandbox.fetch;
  p.sandbox.fetch=(url,options)=>{
   if(url!=='/api/ade/chat')return original(url,options);
   assert.equal(options.headers['X-Ade-Audio'],'pcm-v1');
   return new Response(new ReadableStream({start(c){wire=c}}),{headers:{'Content-Type':'application/x-ade-mixed'}});
  };
  const sending=p.sandbox.window.test.send('怎么开口？');
  const emit=(type,data)=>{
   const bytes=frame(type,data);
   for(const part of [bytes.slice(0,3),bytes.slice(3,17),bytes.slice(17)])if(part.length)wire.enqueue(part);
  };
  const packet=obj=>emit(0,new TextEncoder().encode(JSON.stringify(obj)));
  const phrase='我们先了解一下情况。';
  const req=new Request('https://test.invalid');
  const {head,task}=firstVoice(req,{},phrase,emit,req.signal,async()=>new Response(
   new ReadableStream({start(c){source=c}}),{headers:{'Content-Type':'audio/L16'}}));
  emit(3,new Uint8Array(64));
  packet({delta:phrase,inlineHead:head,approved:true,voiceStartMs:123});
  if(!empty){
   source.enqueue(new Uint8Array(16384));await settle();
   assert.equal(p.played,1);
   assert.equal(p.sandbox.window.adeLastTiming.completeMs,undefined);
  }
  source.close();await task;
  packet({done:true});wire.close();await sending;await settle();
  assert.equal(p.played,1);
  assert.equal(p.sandbox.window.adeLastTiming.voiceStartMs,123);
  assert.equal(p.calls.filter(x=>x.url==='/api/ade/tts').length,empty?1:0);
 });
}

test('first packet pacing expands the buffer for slow delivery only',()=>{
 const threshold=player().sandbox.window.test.initialPcmBytes;
 assert.equal(threshold(16384,10),16384);
 assert.equal(threshold(16384,275),32768);
 assert.equal(threshold(16384,967),65536);
 assert.equal(threshold(65536,6000),65536);
});
