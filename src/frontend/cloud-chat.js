(() => {
 'use strict';
 const keyboardInput=window.adeInputMethod!=='legacy';
 const $=s=>document.querySelector(s),avatar=new CompanionAvatar($('#avatar')),log=$('#messages'),input=$('#input');
 let service={ready:false,asr:false,tts:false},history=[],busy=false,controller=null,turn=0,voiceMode=false,microphone=null,socket=null,listening=false;
 let audioContext=null,player=null,speechTasks=[],speechRunning=false,speechAbort=null,speechSequence=0,streamDone=true,speechEntry=null,speechFailed=false,voiceManifest=null,prefetchSpeech=null;
 let micStarting=false,recognitionFinishing=false,captureEpoch=0,draftPrefix='',partialText='',reviewPending=false,finishTimer=null,captureTimer=null;
 let recordedPcm=[],recordedBytes=0,asrAbort=null;
 const batchAsr=()=>window.adeBatchAsr===true;
 const setStatus=text=>$('#status').textContent=text;

 // The same-origin 3D renderer samples this directly at display time.
 // Keep PCM inside the player. Return only normalized face controls.
 function speechReader(buffer,start){
  let pcm,lastSpread=0,lastRound=0;
  const rate=buffer.sampleRate;
  const step=Math.round(rate*.005);
  return ()=>{
   if(audioContext.state!=='running')return {open:0,spread:0};
   pcm??=buffer.getChannelData(0);
   const stamp=audioContext.getOutputTimestamp?.();
   const time=stamp?.performanceTime>0
    ?stamp.contextTime+(performance.now()-stamp.performanceTime)/1000
    :audioContext.currentTime-(audioContext.outputLatency||0);
   const center=Math.round((time-start+.002)*rate);
   let open=0,spread=0;
   // 10 ms RMS, a short release and a small lookahead for the next paint.
   for(const [offset,weight] of [[-3,.35],[-1,.8],[1,1]]){
    const from=Math.max(0,center+offset*step),end=Math.min(pcm.length,center+(offset+2)*step);
    let energy=0,delta=0;
    for(let i=from;i<end;i++){
     energy+=pcm[i]*pcm[i];
     if(i>from)delta+=(pcm[i]-pcm[i-1])**2;
    }
    const rms=Math.sqrt(energy/(2*step));
    if(rms<.005)continue;
    // Spectral brightness approximates a narrower opening on sibilants.
    const brightness=Math.min(1,Math.sqrt(delta/energy)*rate/16000);
    const strength=weight*Math.min(1,Math.sqrt((rms-.005)*6));
    open=Math.max(open,strength*(1-.65*brightness));
    spread=Math.max(spread,strength*brightness);
   }
   // Estimate vowel colour from low, mid and high speech bands (24 ms).
   // No transcript or network request is needed for timing.
   const a=Math.max(0,center-3*step),b=Math.min(pcm.length,center+2*step);
   function band(lo,hi){
    let power=0;
    for(let hz=lo;hz<=hi;hz+=80){
     const coeff=2*Math.cos(2*Math.PI*hz/rate);
     let x=0,y=0;
     for(let i=a;i<b;i++){
      const n=pcm[i]+coeff*x-y;
      y=x;x=n;
     }
     power+=x*x+y*y-coeff*x*y;
    }
    return power;
   }
   let round=0;
   if(open>.06){
    const low=band(240,560),mid=band(640,1280),high=band(1760,3040);
    const total=low+mid+high+1e-8;
    const bright=Math.min(1,high/total*5);
    round=Math.min(1,Math.max(0,(low/total-.47)*2))*(1-bright);
    spread=Math.max(spread,bright*.82);
   }
   const mix=(v,w)=>v+(w-v)*.58;
   lastRound=mix(lastRound,round);
   lastSpread=mix(lastSpread,spread);
   const pose=open<.025?'pressed':spread>.78&&open<.48?'teeth':null;
   return {open:Math.min(1,open*1.35),spread:lastSpread,round:lastRound,pose,press:pose==='pressed'?.32:0};
  };
 }
 window.adeSpeechFrame=()=>paused?{open:0,spread:0}:player?.face?.()??{open:0,spread:0};
 function state(mode,text){avatar.setState(mode);
  if(window.parent&&window.parent!==window)window.parent.postMessage({type:'ade-avatar-motion',mode,level:0},location.origin);
  $('#avatarCaption').textContent=text;$('#stateText').textContent=text;$('#stateDot').parentElement.classList.toggle('active',mode!=='idle');}
 let reading=null, replayTarget=null;
 const readControl=$('#readControl');
 let paused=false, activeButton=null;
 function attachPlayback(entry,button,label,start){
  const stop=document.createElement('button');
  stop.type='button';stop.className='replay';stop.textContent='■ 停止';
  stop.hidden=true;stop.style.marginLeft='16px';
  stop.onclick=()=>{if(activeButton===button)readControl.click();};
  button.type='button';button.className='replay';
  button.refresh=()=>{
   const active=activeButton===button;
   button.hidden=active&&!player;
   button.textContent=active?(paused?'▶ 继续播放':'Ⅱ 暂停播放'):label;
   button.disabled=!active&&(busy||voiceMode||micStarting);
   stop.hidden=!active;
  };
  button.onclick=()=>{
   if(activeButton===button)void togglePause();
   else if(!busy&&!voiceMode&&!micStarting)start();
  };
  entry.article.append(button,stop);
  button.refresh();
 }
 async function togglePause(){
  const current=player,sequence=speechSequence;
  if(!current||current.changing)return;
  current.changing=true;
  try{
   const next=!paused;
   if(current.device)next?window.speechSynthesis.pause():window.speechSynthesis.resume();
   else await (next?audioContext.suspend():audioContext.resume());
   if(sequence!==speechSequence||current!==player){
    if(next&&!current.device&&audioContext.state==='suspended')await audioContext.resume();
    return;
   }
   paused=next;
   const message=paused?'朗读已暂停，可以继续播放或停止。':'正在朗读，可以随时暂停或停止。';
   state(paused?'idle':'talk',paused?'朗读已暂停':'阿德正在回答…');
   noteSpeech(speechEntry,message);setStatus(message);renderReadControl();
  }catch{
   if(sequence===speechSequence)setStatus('播放控制失败，请停止后重听。');
  }finally{current.changing=false;}
 }
 function resetPause(){
  if(!paused)return;
  paused=false;
  if(player?.device)window.speechSynthesis.resume();
  else audioContext?.resume().catch(()=>{});
 }
 function renderReadControl(){
  const active=speechRunning||speechTasks.length>0;
  activeButton=active?reading?.playButton:null;
  for(const button of log.querySelectorAll('button.replay'))button.refresh?.();
  readControl.hidden=!active&&!replayTarget;
  readControl.disabled=!active&&(busy||voiceMode||micStarting);
  readControl.classList.toggle('relisten',!active);
  readControl.textContent=active?(player?'■ 停止朗读':'■ 取消朗读'):(busy?'已停读':'▶ 重新朗读');
 }
 readControl.onclick=()=>{
  if(speechRunning||speechTasks.length){
   const target=reading;
   if(target)target.muted=true;
   stopSpeech();
   replayTarget=target;
   controls();
   setStatus(busy?'已停止朗读，文字回答继续生成。':'已停止朗读。');
  }else if(replayTarget&&!busy&&!voiceMode&&!micStarting){
   replayTarget.replay();
  }
 };
 function controls(){renderReadControl();$('#stop').textContent=busy?'停止回答':'停止'; $('#send').disabled=!service.ready||busy||voiceMode||micStarting;$('#mic').disabled=keyboardInput?busy:!service.asr||!service.ready||busy||micStarting||recognitionFinishing;$('#clear').disabled=busy;$('#stop').disabled=!busy&&!speechRunning&&!speechTasks.length&&!voiceMode&&!micStarting;$('#mic').setAttribute('aria-pressed',String(voiceMode));$('#micLabel').textContent=keyboardInput?(voiceMode?'松开转文字':'按住说话'):micStarting?'正在打开麦克风…':recognitionFinishing?'正在识别…':voiceMode?'说完了，转文字':reviewPending?'继续录音补充':'语音输入';input.readOnly=voiceMode||micStarting;$('#voiceReview').hidden=!reviewPending;}
 function addMessage(role,text){const article=document.createElement('article');article.className='message '+role;const label=document.createElement('small');label.textContent=role==='user'?'你':'阿德';const body=document.createElement('p');body.textContent=text;article.append(label,body);log.append(article);log.scrollTop=log.scrollHeight;return {article,body};}
 function resetRecognizer(){if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({reset:true}));}
 function resumeListening(){if(voiceMode&&!recognitionFinishing&&!busy&&streamDone&&!speechRunning&&!speechTasks.length){resetRecognizer();listening=true;state('listen','嗯，我在听，慢慢说');setStatus('正在录音，说完后转成文字；校对后由你点击发送。');}controls();}
 function noteSpeech(entry,message){
  if(!entry)return;
  if(!entry.voiceNote){
   entry.voiceNote=document.createElement('small');
   entry.voiceNote.setAttribute('role','status');
   entry.article.append(entry.voiceNote);
  }
  entry.voiceNote.textContent=message;
  entry.voiceNote.hidden=!message;
 }
 function stopSpeech(){resetPause();if(reading?.inline){reading.inline.pcm.cancel().catch(()=>{});reading.inline=null;}reading=null;replayTarget=null;speechSequence++;speechFailed=false;prefetchSpeech=null;speechAbort?.abort();speechAbort=null;speechTasks=[];noteSpeech(speechEntry,'');speechEntry=null;if(player){player.pause();player=null;}avatar.analyser=null;speechRunning=false;state('idle','我在这里，慢慢来');controls();}
 function unlockAudio(){try{if(!audioContext){const Context=window.AudioContext||window.webkitAudioContext;audioContext=new Context();}audioContext.resume().catch(()=>{});const source=audioContext.createBufferSource();source.buffer=audioContext.createBuffer(1,1,22050);source.connect(audioContext.destination);source.start();}catch{}}
 function cleanSpeech(text){return text.replace(/<think>[\s\S]*?<\/think>/g,'').replace(/[*#`]/g,'').trim();}
 function queueSpeech(text,entry=null,manual=false){
  if(entry?.muted&&!manual)return false;
  text=cleanSpeech(text);
   if(!/[\p{L}\p{N}]/u.test(text)||document.hidden||(!manual&&!$('#autoSpeak').checked)||!service.tts||speechFailed)return false;
  reading=entry;
  if(entry&&!entry.replay)entry.replay=()=>{
   stopSpeech();
   unlockAudio();
   if(!queueSpeech(entry.body.textContent,entry,true)){
    addDeviceRead(entry,entry.body.textContent);
    setStatus('阿德语音暂不可用，请稍后重试。');
    replayTarget=entry;controls();
   }
  };
  if(entry&&!entry.playButton){
   entry.playButton=document.createElement('button');
   attachPlayback(entry,entry.playButton,'▶ 重听',entry.replay);
  }
  speechEntry=entry;
  if(!player)noteSpeech(entry,'正在准备阿德的 05 号声音，准备好会自动播放。');
  speechTasks.push(text);
  renderReadControl();
   prefetchSpeech?.();
  consumeSpeech();
  return true;
 }

 // Cut at natural breaks. Hold unfinished text until the next stream chunk.
 // Match finished resources by trace, never by position among concurrent GETs.
 if(window.PerformanceObserver){
  try{
   const observer=new window.PerformanceObserver(list=>{
    const t=window.adeLastTiming;
    if(!t?.trace)return;
    for(const r of list.getEntries()){
     if(!r.serverTiming?.some(m=>m.name==='trace'&&m.description===t.trace))continue;
     t.protocol=r.nextHopProtocol;
     t.dnsMs=Math.round(r.domainLookupEnd-r.domainLookupStart);
     t.connectMs=Math.round(r.connectEnd-r.connectStart);
     t.tlsMs=r.secureConnectionStart?Math.round(r.connectEnd-r.secureConnectionStart):0;
     t.firstByteMs=Math.round(r.responseStart-r.requestStart);
     t.transferMs=Math.round(r.responseEnd-r.responseStart);
    }
   });
   observer.observe({type:'resource'});
  }catch{}
 }
 function markLatency(entry,name){
  const timing=entry?.timing;
  if(!timing||timing!==window.adeLastTiming||name in timing)return;
  timing[name]=Math.round(performance.now()-timing.start);
  if(name==='playMs'&&timing.stopToSendMs!==undefined)timing.stopToPlayMs=timing.stopToSendMs+timing.playMs;
 }
 function speechBoundary(text,flush,first=false){
  const sentences=/[。！？!?；;\n]/u.exec(text);
  // Ignore punctuation inside a number or time. A very short salutation
  // can be joined to the next clause without swallowing the entire sentence.
  const limit=Math.min(first?18:22,sentences?.index??text.length);
  for(let i=first?5:7;i<limit;i++){
   if(!/[，、,：:]/u.test(text[i]))continue;
   if(/\d/u.test(text[i-1])&&/\d/u.test(text[i+1]||''))continue;
   const remaining=text.length-i-1;
   if(remaining>=(first?5:7)&&text.length>=(first?13:21))return i+1;
  }
  if(sentences&&sentences.index<42)return sentences.index+1;
  if(text.length<42)return flush?text.length:0;
  const prefix=text.slice(0,42);
  const clause=Math.max(prefix.lastIndexOf('，'),prefix.lastIndexOf('、'),prefix.lastIndexOf(' '));
  if(clause>=14)return clause+1;
  return /[\ud800-\udbff]$/.test(prefix)?41:42;
 }
 // Decode split headers, multibyte JSON and PCM without waiting for the whole reply.
 async function* replyPackets(response,entry){
  const reader=response.body.getReader(),decoder=new TextDecoder();
  const mixed=response.headers?.get('Content-Type')?.startsWith('application/x-ade-mixed');
  let bytes=new Uint8Array(),pending='',audio=null,ended=false,received=0;
  const close=()=>{if(audio){audio.close();audio=null;}};
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done){ended=true;break;}
    if(!mixed){
     pending+=decoder.decode(value,{stream:true});
     const lines=pending.split('\n');pending=lines.pop();
     for(const line of lines)if(line.startsWith('data: '))yield JSON.parse(line.slice(6));
     continue;
    }
    if(!bytes.length)bytes=value;
    else{
     const joined=new Uint8Array(bytes.length+value.length);
     joined.set(bytes);joined.set(value,bytes.length);bytes=joined;
    }
    while(bytes.length>=5){
     const type=bytes[0],size=new DataView(bytes.buffer,bytes.byteOffset).getUint32(1);
     if(size>65536||type>3)throw Error('响应格式异常');
     if(bytes.length<size+5)break;
     const block=bytes.subarray(5,5+size);
     bytes=bytes.subarray(5+size);
     if(type===0){
      const packet=JSON.parse(decoder.decode(block));
      if(Number.isFinite(packet.cloudPcmMs))entry.timing.cloudPcmMs=packet.cloudPcmMs;
      if(packet.inlineHead){
       entry.timing.voiceStartMs=packet.voiceStartMs;
       const pcm=new ReadableStream({start(c){audio=c;},cancel(){audio=null;}});
       entry.inline={head:packet.inlineHead,pcm:pcm.getReader(),mixed:true};
      }
      yield packet;
     }else if(type===1&&audio){
      received+=size;
      if(received>1300000)throw Error('音频过长');
      markLatency(entry,'wirePcmMs');
      audio.enqueue(block);
     }else if(type===2)close();
    }
   }
   if(bytes.length)throw Error('回答连接中断');
  }finally{
   close();
   if(!ended)reader.cancel().catch(()=>{});
  }
 }
 async function openReply(response,entry){
  const reader=response.body.getReader();
  let line=new Uint8Array();
  for(;;){
   const {done,value}=await reader.read();
   if(done||line.length>65536){await reader.cancel();throw Error('回答连接中断');}
   const cut=value.indexOf(10);
   const part=cut<0?value:value.subarray(0,cut);
   const joined=new Uint8Array(line.length+part.length);
   joined.set(line);joined.set(part,line.length);line=joined;
   if(cut<0)continue;
   const {delta,head}=JSON.parse(new TextDecoder().decode(line));
   let prefix=value.slice(cut+1);
   entry.inline={head,pcm:{
    read(){
     if(!prefix.length)return reader.read();
     const value=prefix;prefix=new Uint8Array();return Promise.resolve({value,done:false});
    },
    cancel:()=>reader.cancel()
   }};
   return new Response('data: '+JSON.stringify({delta})+'\n\ndata: {"done":true}\n\n');
  }
 }
 let pendingManifest=null,extraBuffer=0;
const extraVersion='32a404e8a4dc2f7cb67832b286241e16924b614a54f39cb22fbdc70f209070d4';
const extraNames=["实在不好意思，", "我想跟你说声抱歉。", "想跟你商量一下，", "你可以先与同事沟通，", "你可以先给自己一些时间，", "你可以先冷静下来，", "你可以先与朋友沟通，", "你可以先与父母保持良好的沟通，", "你可以先和家人保持良好的沟通习惯，", "你可以先回顾一下今天的工作，", "你可以先通过日常交流和合作建立信任，"];
const openingVersion='bd5f09ec22b8ef00b8db9b89f15d28cb08481acf8272ee11fa78cb316939631f';
const openingNames=['你方便跟我调班吗？','想跟你换个班，','您现在方便吗？','这段时间不好受吧？','想跟您商量一下，','谢谢你帮忙！','这次多亏你了，'];
 const deviceClips=new Map();
 const loading=new Set(),readyPacks=new Set();
 let voiceStop=null,draftReady=null;
 async function warmOpenings(extra=false){
  const version=extra?extraVersion:openingVersion;
  const Decoder=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  if(!Decoder)return;
  if(loading.has(version)||readyPacks.has(version)||document.hidden||!$('#autoSpeak').checked||
     navigator.connection?.saveData||!window.crypto?.subtle)return;
  loading.add(version);
  try{
   const response=await fetch('/voice-05/openings-'+version+'.bin',{
    cache:'force-cache',priority:'low',signal:AbortSignal.timeout(12000)});
   if(!response.ok)return;
   const data=await response.arrayBuffer();
   const lengths=extra?[9624,9480,8088,11136,12552,8856,11088,17400,19872,15912,21240]:
                       [10200,8808,9216,11352,8904,7152,8736];
   if(data.byteLength!==lengths.reduce((a,b)=>a+b,0))return;
   const hash=new Uint8Array(await window.crypto.subtle.digest('SHA-256',data));
   if(Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')!==version)return;
   // Decode each independent MP3 before telling the relay it can omit audio.
   const decoder=new Decoder(1,1,24000);
   const names=extra?extraNames:openingNames;
   let offset=0;
   const buffers=await Promise.all(lengths.map(size=>{
    const start=offset;
    offset+=size;
    return decoder.decodeAudioData(data.slice(start,offset));
   }));
   if(buffers.some(buffer=>!(buffer.duration>0)))return;
   names.forEach((name,i)=>deviceClips.set(name,buffers[i]));
   readyPacks.add(version);
  }catch{}finally{loading.delete(version);}
 }
 const fixedClips=new Map();
 function loadManifest(){
  if(voiceManifest)return Promise.resolve(voiceManifest);
  if(!pendingManifest)pendingManifest=fetch('/voice-05/manifest.json?v=05intro',{signal:AbortSignal.timeout(6000)})
   .then(r=>r.ok?r.json():null).then(m=>{
    if(m?.voice!=='05'||m.voice_id!=='Y07'||!Array.isArray(m.clips))throw Error('阿德声线配置加载失败，请重试。');
    return voiceManifest=m;
   }).finally(()=>{pendingManifest=null;});
  return pendingManifest;
 }
 function loadFixed(src){
  if(!fixedClips.has(src)){
   const request=fetch(src,{signal:AbortSignal.timeout(10000)}).then(async r=>{
    if(!r.ok)throw Error('阿德的声音暂时无法播放，请稍后再试。');
    return audioContext.decodeAudioData(await r.arrayBuffer());
   }).catch(e=>{fixedClips.delete(src);throw e;});
   fixedClips.set(src,request);
  }
  return fixedClips.get(src);
 }
 async function prepareSpeech(text,signal,entry=speechEntry){
  markLatency(entry,"prepareMs");
  if(entry?.inline){
   const {head,pcm,mixed}=entry.inline;
   entry.inline=null;
   if(head===text){
    signal.addEventListener('abort',()=>pcm.cancel().catch(()=>{}),{once:true});
    markLatency(entry,'inlineMs');
    // Check the first block before queuing the next sentence.
    let first;
    try{first=await pcm.read();}catch(error){if(signal.aborted)throw error;}
    if(signal.aborted)throw signal.reason;
    if(first&&!first.done){
     return {entry,text,mixed,pcm:{
      read(){if(!first)return pcm.read();const block=first;first=null;return Promise.resolve(block);},
      cancel:()=>pcm.cancel()
     }};
    }
    markLatency(entry,'inlineRetryMs');
   }
   pcm.cancel().catch(()=>{});
  }
  if(deviceClips.has(text)&&audioContext?.createBuffer&&!signal.aborted){
   markLatency(entry,'deviceClipMs');
   return deviceClips.get(text);
  }
  await loadManifest();
  if(signal.aborted)throw signal.reason;
  const normalize=value=>value.replace(/\s+/g,'').replace(/[“”]/g,'"').replace(/^"(.+)"$/,'$1');
  const clip=voiceManifest.clips.find(item=>normalize(item.text)===normalize(text));
  markLatency(entry,"audioRequestMs");
  if(clip){
   const decoded=await loadFixed(clip.src);
   markLatency(entry,'fixedReadyMs');
   return decoded;
  }
  const response=await fetch('/api/ade/tts',{method:'POST',priority:'high',headers:{'Content-Type':'application/json',Accept:audioContext?.createBuffer?'audio/L16':'audio/wav'},body:JSON.stringify({text}),signal});
  if(!response.ok){
   const error=await response.json().catch(()=>({}));
   throw Error(error.detail||'阿德的声音暂时无法播放，请稍后再试。');
  }
  if(response.headers?.get('Content-Type')?.toLowerCase().startsWith('audio/l16')){
   return {pcm:response.body.getReader(),entry,text};
  }
  const bytes=await response.arrayBuffer();
  markLatency(entry,"downloadMs");
  const decoded=await audioContext.decodeAudioData(bytes);
  markLatency(entry,"decodeMs");
  return decoded;
 }
 // 24 kHz mono L16 consumes 48 bytes/ms. Only grow the initial buffer
 // when fragmented packets approach or fall below real-time delivery.
 function initialPcmBytes(bytes,elapsed){
  if(bytes<16384)return 16384;
  if(elapsed*48>=bytes)return 65536;
  if(elapsed*64>=bytes)return 32768;
  return 16384;
 }
 async function playPcm({pcm,entry,text,mixed},sequence){
  let firstAt=null,initial=mixed?16384:text.length>18?116160:text.length>5?61440:30720;
  const analyser=audioContext.createAnalyser(),sources=new Set(),faces=[];
  analyser.fftSize=256;analyser.connect(audioContext.destination);avatar.analyser=analyser;
  let tail=0,last=Promise.resolve(),saved=new Uint8Array(),total=0,stopped=false;
  const current={pause(){
   stopped=true;pcm.cancel().catch(()=>{});
   for(const node of sources)try{node.stop();}catch{}
  },face:()=>{
   while(faces.length>1&&faces[1].start<=audioContext.currentTime)faces.shift();
   return faces[0]?.read()||{open:0,spread:0};
  }};
  player=current;
  try{
   while(sequence===speechSequence&&!stopped){
    const {value,done}=await pcm.read();
    if(stopped||sequence!==speechSequence)return;
    if(value){
     if(value.length)markLatency(entry,'firstPcmMs');
     total+=value.length;
     if(total>1300000)throw Error('音频过长');
     const merged=new Uint8Array(saved.length+value.length);
     merged.set(saved);merged.set(value,saved.length);saved=merged;
    }
    if(done){
     markLatency(entry,'downloadMs');
     if(!total||saved.length%2)throw Error('音频不完整');
     if(!saved.length)break;
    }else{
     if(!tail&&mixed&&saved.length){
      firstAt??=performance.now();
      initial=Math.max(initial,initialPcmBytes(saved.length,performance.now()-firstAt));
     }
     if(saved.length<(tail?7680:initial+extraBuffer))continue;
    }
    if(!tail&&mixed&&entry?.timing)entry.timing.startBufferBytes=saved.length;
    const count=Math.floor(saved.length/2),view=new DataView(saved.buffer,saved.byteOffset);
    const block=audioContext.createBuffer(1,count,24000),samples=block.getChannelData(0);
    for(let i=0;i<count;i++)samples[i]=view.getInt16(i*2,false)/32768;
    saved=saved.slice(count*2);
    const source=audioContext.createBufferSource();
    source.buffer=block;source.connect(analyser);sources.add(source);
    last=new Promise(resolve=>{source.onended=()=>{sources.delete(source);source.disconnect();resolve();};});
    if(tail&&audioContext.currentTime>tail&&entry?.timing){
     const gap=Math.round((audioContext.currentTime-tail)*1000);
     if(gap>80)extraBuffer=Math.min(30720,Math.max(extraBuffer,Math.ceil(gap*48)));
     entry.timing.underrunMs=(entry.timing.underrunMs||0)+gap;
    }
    const start=Math.max(audioContext.currentTime+.015,tail);
    faces.push({start,read:speechReader(block,start)});
    markLatency(entry,'decodeMs');source.start(start);
    if(!tail){
     markLatency(entry,'playMs');renderReadControl();if(!paused)state('talk','阿德正在回答…');
     if(!paused){noteSpeech(entry,'阿德正在朗读。');setStatus('正在朗读，可以随时暂停或停止。');}
    }
    tail=start+block.duration;
    if(done)break;
   }
   await last;
  }finally{
   current.pause();analyser.disconnect();
   if(player===current){resetPause();player=null;renderReadControl();}
   if(avatar.analyser===analyser)avatar.analyser=null;
  }
 }
 async function consumeSpeech(){
  if(speechRunning||!speechTasks.length)return;
  speechRunning=true;listening=false;const sequence=speechSequence;controls();
  const abort=new AbortController();speechAbort=abort;
  // Handle prefetch failures immediately, including while the preceding audio is playing.
  const next=()=>prepareSpeech(speechTasks.shift(),abort.signal).then(buffer=>({buffer}),error=>({error}));
  try{
   if(!audioContext){const Context=window.AudioContext||window.webkitAudioContext;audioContext=new Context();}
   await audioContext.resume();
   if(sequence!==speechSequence)return;
   if(audioContext.state!=='running')throw Error('请重新开启「回答时朗读」，再发送消息。');
   let prepared=next();
   while(prepared&&sequence===speechSequence){
    const {buffer,error}=await prepared;
    if(sequence!==speechSequence)break;
    if(error)throw error;
    prepared=null;
    prefetchSpeech=()=>{if(!prepared&&speechTasks.length&&sequence===speechSequence)prepared=next();};
    prefetchSpeech();
    if(buffer.pcm){
     await playPcm(buffer,sequence);
     if(sequence===speechSequence){prefetchSpeech();prefetchSpeech=null;}
     continue;
    }
    const source=audioContext.createBufferSource(),analyser=audioContext.createAnalyser();
    source.buffer=buffer;analyser.fftSize=256;source.connect(analyser);analyser.connect(audioContext.destination);avatar.analyser=analyser;
    const current={pause:()=>{try{source.stop();}catch{}}};player=current;
    const play=new Promise((resolve,reject)=>{
     source.onended=resolve;
     try{const start=audioContext.currentTime;current.face=speechReader(buffer,start);source.start(start);markLatency(speechEntry,"playMs");renderReadControl();state('talk','阿德正在回答…');noteSpeech(speechEntry,'阿德正在朗读。');setStatus('正在朗读，可以随时停止。');}catch(error){reject(error);}
    });
    try{await play;}finally{source.disconnect();analyser.disconnect();if(player===current){resetPause();player=null;renderReadControl();}if(avatar.analyser===analyser)avatar.analyser=null;}
    if(sequence===speechSequence){prefetchSpeech();prefetchSpeech=null;}
   }
  }catch(error){
   if(sequence===speechSequence&&error.name!=='AbortError'){
    speechFailed=true;speechTasks=[];abort.abort();
    const message=error.message||'阿德语音暂时无法播放，请稍后再试。';
    noteSpeech(speechEntry,message);setStatus(message);
    if(speechEntry&&streamDone)addDeviceRead(speechEntry,speechEntry.body.textContent);
   }
  }finally{
   if(sequence===speechSequence){prefetchSpeech=null;if(!speechFailed)noteSpeech(speechEntry,'');speechEntry=null;speechRunning=false;speechAbort=null;if(!busy)state('idle','还有什么想和我说的？');controls();resumeListening();}
  }
 }
 function addDeviceRead(entry,text){
  const synthesis=window.speechSynthesis;
  if(entry.deviceRead||!synthesis||!window.SpeechSynthesisUtterance)return;
  entry.deviceRead=true;
  const button=document.createElement('button');
  const startDevice=()=>{
   if(busy||voiceMode||micStarting)return;
   stopSpeech();
   reading={replay:startDevice,playButton:button};
   const utterance=new window.SpeechSynthesisUtterance(cleanSpeech(text));
   utterance.lang='zh-CN';
   const voices=synthesis.getVoices();
   const voice=voices.find(v=>/^zh[-_](CN|Hans)/i.test(v.lang))||voices.find(v=>/^zh/i.test(v.lang));
   if(voice)utterance.voice=voice;
   const current={device:true,pause:()=>synthesis.cancel()};
   const finish=message=>{
    if(player!==current)return;
    resetPause();player=null;reading=null;speechRunning=false;state('idle','还有什么想和我说的？');setStatus(message);controls();
   };
   utterance.onstart=()=>{if(player===current&&!paused){state('talk','正在用设备声音朗读…');setStatus('正在用设备声音朗读，可以随时停止。');}};
   utterance.onend=()=>finish('设备朗读完毕。');
   utterance.onerror=()=>finish('设备声音无法播放，请检查设备音量和中文语音设置。');
   player=current;speechRunning=true;controls();setStatus('正在启动设备声音…');
   try{synthesis.speak(utterance);}catch{finish('设备声音无法播放，请检查设备音量和中文语音设置。');}
  };
  attachPlayback(entry,button,'▷ 用设备声音朗读',startDevice);
 }
 let voiceProbe=null;
 function ensureVoice(){
  if(!voiceProbe)voiceProbe=probeVoice().finally(()=>{voiceProbe=null;});
  return voiceProbe;
 }
 async function probeVoice(){
  // Chat and the 05 voice are served by independent hosts.
  try{
   const response=await window.adeTakeProbe?.('/api/ade/tts')??await fetch('/api/ade/tts',{cache:'no-store',signal:AbortSignal.timeout(6000)});
   service.tts=response.ok&&(await response.json()).ready===true;
   $('#voiceHealth').textContent=service.tts?'':'（语音暂离线）';
  }catch{service.tts=false;$('#voiceHealth').textContent='（语音连接待确认）';}
  if(service.tts)void warmOpenings();
  $('#autoSpeak').disabled=!service.tts;
  return service.tts;
 }
 async function checkVoice(){
  await ensureVoice();
  setTimeout(checkVoice,service.tts?30000:10000);
 }
 async function send(text){
  text=text.trim();if(!text||busy||!service.ready||voiceMode||micStarting)return;
  if(input.maxLength>0&&text.length>input.maxLength){setStatus('文字超过'+input.maxLength+'字，草稿已完整保留，请精简后再发送。');return;}
  const sentAt=performance.now(),fromVoice=reviewPending&&draftReady!==null;
  const inputTiming=fromVoice?{reviewMs:Math.round(sentAt-draftReady),
   ...(voiceStop===null?{}:{recognitionMs:Math.round(draftReady-voiceStop),stopToSendMs:Math.round(sentAt-voiceStop)})}:{};
  voiceStop=draftReady=null;
  reviewPending=false;
  unlockAudio();listening=false;resetRecognizer();stopSpeech();busy=true;streamDone=false;const ticket=++turn;controls();$('#prompts').hidden=true;
  addMessage('user',text);input.value='';state('think','阿德正在想…');setStatus('阿德正在想你的问题…');const entry=addMessage('assistant','…');
  const requestHistory=[...history,{role:'user',content:text}].slice(-21);if(requestHistory[0]?.role==='assistant')requestHistory.shift();
  if(service.tts&&$('#autoSpeak').checked&&!document.hidden){
   loadManifest().catch(()=>{});
   if(/^(你叫什么名字|你是谁|介绍一下自己|介绍自己|你叫什么|你能做什么|你会什么)[？?。！!]*$/u.test(text))
    loadFixed('/voice-05/intro-05.wav').catch(()=>{});
   if(/^早上好[呀啊早]?[！!。]*$/u.test(text))loadFixed('/voice-05/morning-greeting.wav').catch(()=>{});
  }
  entry.timing=window.adeLastTiming={start:sentAt,...inputTiming};
  const sequence=speechSequence;
  const pendingVoice=!service.tts&&$('#autoSpeak').checked&&!document.hidden?ensureVoice():null;
  if(pendingVoice)pendingVoice.then(ok=>markLatency(entry,ok?'voiceReadyMs':'voiceUnavailableMs'));
  let answer='';controller=new AbortController();let failed=false;
  try{
   const inline=service.tts&&$('#autoSpeak').checked&&!document.hidden&&audioContext?.createBuffer;
   let response=await fetch('/api/ade/chat',{method:'POST',priority:'high',headers:{'Content-Type':'application/json',...(inline?{'X-Ade-Stream':'sentences-v1','X-Ade-Audio':'pcm-v1'}:{}),...(inline&&readyPacks.has(openingVersion)?{'X-Ade-Openings':openingVersion}:{}),...(inline&&readyPacks.has(extraVersion)?{'X-Ade-Extra':extraVersion}:{}),Accept:inline?'application/x-ade-voice':'text/event-stream'},body:JSON.stringify({messages:requestHistory}),signal:controller.signal});
   markLatency(entry,'headersMs');
   const timing=entry.timing;
   timing.path=response.headers?.get('X-Ade-Path')||'unknown';
   timing.trace=response.headers?.get('X-Ade-Trace');
   timing.polls=Number(response.headers?.get('X-Ade-Polls')||0);
   const metrics=response.headers?.get('Server-Timing')||'';
   for(const [,key,value] of metrics.matchAll(/(gate|enqueue|queue|hostRound|collect|chat);dur=(\d+)/g)){
    timing[key+'Ms']=Number(value);
   }
   if(timing.chatMs!==undefined)timing.outsideChatMs=Math.max(0,timing.headersMs-timing.chatMs);
   if(!response.ok){const result=await response.json().catch(()=>({}));throw Error(result.detail||'阿德暂时没能连接，请稍后重试');}
   if(response.headers?.get('Content-Type')==='application/x-ade-voice')response=await openReply(response,entry);
   let spoken=0,completed=false,queued=false,prerecorded=false;
   function queueAvailable(flush){
    if(!service.tts||sequence!==speechSequence)return;
    let cut;
    while((cut=speechBoundary(answer.slice(spoken),flush,spoken===0))>0){
     queued=queueSpeech(answer.slice(spoken,spoken+cut),entry)||queued;
     spoken+=cut;
    }
   }
   for await(const packet of replyPackets(response,entry)){
    if(packet.error)throw Error(packet.error);if(packet.done){
    completed=true;markLatency(entry,'completeMs');
    if(packet.timing){
     for(const k of ['gate','enqueue','queue','hostRound','collect','chat']){
      if(Number.isFinite(packet.timing[k]))timing[k+'Ms']=packet.timing[k];
     }
     timing.polls=packet.timing.polls;
     timing.outsideChatMs=Math.max(0,timing.completeMs-timing.chatMs);
    }
   }if(packet.delta){
    if(packet.approved&&Number.isFinite(packet.approvedMs)&&timing.approvedMs===undefined)timing.approvedMs=packet.approvedMs;
    markLatency(entry,"textMs");answer+=packet.delta;entry.body.textContent=answer;log.scrollTop=log.scrollHeight;prerecorded||=packet.prerecorded===true;if(!prerecorded)queueAvailable(packet.approved===true||!!packet.inlineHead);}}
   if(!completed)throw Error('这次回答连接中断，请重试');
   if(!answer.trim())throw Error('这次没有生成回答，请重试');
   history=[...requestHistory,{role:'assistant',content:answer}].slice(-20);
   function finishSpeech(){
    if(ticket!==turn||sequence!==speechSequence||voiceMode||micStarting||listening)return;
    if(prerecorded)queued=queueSpeech(answer,entry);
    else queueAvailable(true);
   }
   finishSpeech();
   // The first health response can arrive after the complete text reply.
   // Never delay rendering or keep the composer locked while waiting.
   if(!queued&&!service.tts&&pendingVoice){
    pendingVoice.then(ok=>{
     if(ok&&!failed&&!entry.muted&&$('#autoSpeak').checked&&!document.hidden)finishSpeech();
    });
   }
   if(!queued||speechFailed)addDeviceRead(entry,answer);
   if(!speechRunning&&!speechTasks.length&&!speechFailed)setStatus('回答完成，可以继续追问。');
  }catch(error){failed=true;stopSpeech();if(answer){history=[...requestHistory,{role:'assistant',content:answer}].slice(-20);addDeviceRead(entry,answer);}else{entry.body.textContent=error.name==='AbortError'?'已停止这次回答。':'这次没能完成回答，请再试一次。';input.value=[text,input.value].filter(Boolean).join('\n');}setStatus(error.name==='AbortError'?'已停止回答。':error.message);}
  finally{if(entry.inline&&(!reading||reading!==entry)){entry.inline.pcm.cancel().catch(()=>{});entry.inline=null;}if(ticket===turn){busy=false;streamDone=true;controller=null;if(!speechRunning)state('idle','我在这里，慢慢来');controls();if(!failed)resumeListening();}}
 }
 function combineDraft(text){return [draftPrefix.trimEnd(),String(text||'').trim()].filter(Boolean).join('\n');}
 function reviewTranscript(text,notice){
  draftReady=performance.now();input.value=combineDraft(text);reviewPending=!!String(text||'').trim();endVoice();
  state('idle',reviewPending?'先看看文字，改好再发送':'我在这里，慢慢来');
  setStatus(notice||(reviewPending?'语音已转成草稿，请校对或修改，点击发送后阿德才会回答。':'没有识别到清楚的内容，原有文字已保留，可以重新录音。'));
  input.focus();input.setSelectionRange(input.value.length,input.value.length);controls();
 }
 async function openSocket(){
  return new Promise((resolve,reject)=>{const ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/api/listen');socket=ws;
   let opened=false;const connecting=setTimeout(()=>{ws.close();reject(Error('语音连接超时，请重试。'));},10000);
   ws.onopen=()=>{clearTimeout(connecting);opened=true;resolve();};ws.onerror=()=>{clearTimeout(connecting);reject(Error('语音连接暂时中断'));};
   ws.onmessage=event=>{
    if(socket!==ws||!voiceMode||(!listening&&!recognitionFinishing))return;
    let data;try{data=JSON.parse(event.data);}catch{return;}
    if(data.processing){setStatus('正在核对语音文字，请稍等…');return;}
    if(data.error){reviewTranscript(partialText,'识别暂时中断，已保留草稿；请校对后手动发送，或重新录音。');return;}
    if(data.partial!==undefined&&!recognitionFinishing){partialText=data.partial;input.value=combineDraft(partialText);if(partialText)setStatus('正在识别，说完后可先修改文字，不会自动发送。');}
    if(data.final){reviewTranscript(data.text||'',data.needs_review?'部分字词可能不准确，请重点校对，再点击发送。':undefined);}
   };
   ws.onclose=()=>{clearTimeout(connecting);if(!opened)reject(Error('语音连接已关闭，请重试。'));if(socket===ws){socket=null;if(voiceMode)reviewTranscript(partialText,'语音连接已断开，原有文字及已识别草稿已保留，请校对后手动发送。');}};
  });
 }
 function finishVoiceInput(){
  if(!voiceMode||recognitionFinishing)return;
  voiceStop=performance.now();recognitionFinishing=true;listening=false;clearTimeout(captureTimer);controls();setStatus('正在识别最后几个字，请稍等；完成后先校对文字。');
  // Flush the final incomplete audio packet before asking the recognizer to finish.
  microphone?.worklet.port.postMessage({flush:true});
  finishTimer=setTimeout(()=>{if(voiceMode)reviewTranscript(partialText,'识别等待超时，已保留草稿；请校对后发送，或重新录音。');},batchAsr()?45000:15000);
 }
 async function transcribeRecording(epoch){
  const size=Math.min(recordedBytes,960000);
  if(size<6400){reviewTranscript('','录音太短，请再说一次；原有文字已保留。');return;}
  const wav=new ArrayBuffer(44+size),view=new DataView(wav);const word=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  word(0,'RIFF');view.setUint32(4,36+size,true);word(8,'WAVE');word(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);word(36,'data');view.setUint32(40,size,true);
  let offset=44;for(const chunk of recordedPcm){const count=Math.min(chunk.byteLength,wav.byteLength-offset);if(count<=0)break;new Uint8Array(wav,offset,count).set(new Uint8Array(chunk,0,count));offset+=count;}
  recordedPcm=[];recordedBytes=0;asrAbort=new AbortController();
  // Stop the physical microphone while the local model transcribes the upload.
  microphone?.stream.getTracks().forEach(track=>track.stop());
  try{
   const response=await fetch('/api/transcribe',{method:'POST',headers:{'Content-Type':'audio/wav'},body:wav,signal:asrAbort.signal});
   const result=await response.json();if(epoch!==captureEpoch||!voiceMode)return;
   if(!response.ok)throw Error(result.detail||'语音识别暂时失败，请重试。');
   reviewTranscript(result.text||'',result.needs_review?'部分字词可能不准确，请校对修改后点击发送。':undefined);
  }catch(error){if(epoch===captureEpoch&&voiceMode)reviewTranscript(partialText,error.name==='AbortError'?'识别已取消，原有草稿已保留。':error.message||'识别失败，请重试；原有草稿已保留。');}
 }
 async function beginVoice(){
  if(!window.AudioWorkletNode){setStatus('这个浏览器暂不支持连续语音，请用手机系统浏览器打开，也可直接输入文字。');return;}
  unlockAudio();
  if(busy||micStarting)return;
  if(!navigator.mediaDevices?.getUserMedia){setStatus('当前浏览器未开放麦克风，请用系统浏览器打开此 HTTPS 页面。');return;}
  const epoch=++captureEpoch;micStarting=true;void warmOpenings(true);voiceStop=draftReady=null;listening=false;draftPrefix=input.value;partialText='';recordedPcm=[];recordedBytes=0;stopSpeech();controls();
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(epoch!==captureEpoch){stream.getTracks().forEach(track=>track.stop());return;}
   microphone={stream};const Context=window.AudioContext||window.webkitAudioContext,context=new Context();microphone.context=context;await context.resume();await context.audioWorklet.addModule('/assets/mic-worklet.js');
   if(epoch!==captureEpoch)return;
   const source=context.createMediaStreamSource(stream),worklet=new AudioWorkletNode(context,'pcm-capture'),mute=context.createGain();mute.gain.value=0;source.connect(worklet);worklet.connect(mute);mute.connect(context.destination);microphone.source=source;microphone.worklet=worklet;
   if(!batchAsr())await openSocket();if(epoch!==captureEpoch)return;voiceMode=true;micStarting=false;
   worklet.port.onmessage=event=>{
    if(!voiceMode||epoch!==captureEpoch)return;
    if(batchAsr()){
     if(event.data?.flushed){if(recognitionFinishing)transcribeRecording(epoch);return;}
     if((listening||recognitionFinishing)&&event.data instanceof ArrayBuffer&&recordedBytes<960000){recordedPcm.push(event.data);recordedBytes+=event.data.byteLength;}
     return;
    }
    if(socket?.readyState!==WebSocket.OPEN)return;if(event.data?.flushed){if(recognitionFinishing)socket.send(JSON.stringify({finish:true}));return;}if(listening||recognitionFinishing)socket.send(event.data);
   };
   worklet.port.postMessage({reset:true});captureTimer=setTimeout(finishVoiceInput,30000);resumeListening();
  }catch(error){if(epoch===captureEpoch){endVoice();setStatus(error.name==='NotAllowedError'?'麦克风权限未开启，可以在浏览器允许后再试，也可以输入文字。':error.message||'麦克风暂时无法使用。');}}finally{if(epoch===captureEpoch)micStarting=false;controls();}
 }
 function endVoice(){captureEpoch++;clearTimeout(finishTimer);clearTimeout(captureTimer);asrAbort?.abort();asrAbort=null;recordedPcm=[];recordedBytes=0;voiceMode=false;micStarting=false;recognitionFinishing=false;listening=false;const currentSocket=socket;socket=null;currentSocket?.close();if(microphone){microphone.source?.disconnect();microphone.worklet?.disconnect();microphone.stream.getTracks().forEach(t=>t.stop());microphone.context?.close();microphone=null;}controls();if(!busy&&!speechRunning)state('idle','我在这里，慢慢来');}
 $('#form').onsubmit=event=>{event.preventDefault();send(input.value);};input.onkeydown=event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.isComposing){event.preventDefault();send(input.value);}};
 input.oninput=()=>{if(input.value.trim())void warmOpenings(true);if(!input.value.trim())reviewPending=false;controls();};
 const holdVoice=window.AdeHoldToTalk.mount({button:$('#mic'),input,label:$('#micLabel'),status:setStatus,isBusy:()=>busy,onActive:active=>{voiceMode=active;if(active){void warmOpenings(true);voiceStop=draftReady=null;stopSpeech();state('listen','嗯，我在认真听');}else state('idle','我在这里，慢慢来');controls();},onFinish:()=>{voiceStop=performance.now();},onCommit:()=>{draftReady=performance.now();reviewPending=true;controls();}});
 $('#stop').onclick=()=>{holdVoice.cancel();if(voiceMode)reviewTranscript(partialText,'已停止录音，草稿已保留，请校对后点击发送。');else endVoice();controller?.abort();stopSpeech();setStatus('已停止；输入框中的文字可修改后手动发送。');};
 $('#autoSpeak').onchange=()=>{if($('#autoSpeak').checked){unlockAudio();void warmOpenings();}if(!$('#autoSpeak').checked){stopSpeech();resumeListening();}};
 $('#clear').onclick=()=>{if(busy)return;holdVoice.cancel();endVoice();stopSpeech();history=[];log.replaceChildren();addMessage('assistant','重新开始啦。今天有什么想和我聊的吗？');$('#prompts').hidden=false;input.value='';reviewPending=false;controls();setStatus('当前对话已清空。');};
 $('#motion').onclick=event=>{const paused=event.currentTarget.getAttribute('aria-pressed')!=='true';avatar.setPaused(paused);event.currentTarget.setAttribute('aria-pressed',String(paused));event.currentTarget.textContent=paused?'开启动作':'暂停人物动作';};
 $('#prompts').querySelectorAll('button').forEach(button=>button.onclick=()=>send(button.textContent));
 document.addEventListener('visibilitychange',()=>{if(document.hidden){holdVoice.cancel();if(voiceMode)reviewTranscript(partialText,'录音已暂停，草稿已保留；回来后请校对再发送。');else endVoice();stopSpeech();}});window.addEventListener('pagehide',()=>{holdVoice.cancel();endVoice();controller?.abort();stopSpeech();});
 async function check(){
  await window.adeReady;
  let ready=false;
  try{const r=await window.adeTakeProbe?.('/api/ade/chat')??await fetch('/api/ade/chat',{cache:'no-store',signal:AbortSignal.timeout(6000)});const info=r.ok?await r.json():{};ready=info.ready===true;service.asr=info.asr===true;}catch{}
  const changed=service.ready!==ready;
  service.ready=ready;
  $('#connection').textContent=ready?'● 阿德已连接':'阿德暂时离线';
  $('#connection').classList.toggle('ready',ready);

  if(!busy){
   if(!ready)setStatus('阿德暂时离线，草稿会保留。你也可以先使用话术练习。');
   else if(changed)setStatus('我在听。请隐去真实姓名、联系方式等个人信息。');
   controls();
  }
  setTimeout(check,ready?30000:10000);
 }
 $('#autoSpeak').disabled=true;
 check();void warmOpenings();checkVoice();

})();
