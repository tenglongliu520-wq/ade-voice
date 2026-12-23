import {splitVoice,joinWav} from './wav-parts.mjs';
import {transport} from './relay-transport.mjs';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {voiceIdentity,sharedVoiceKey,seal,unseal} from './server/ade-voice-envelope.mjs';

const endpoint='https://limao-zhoudou-81.hybrid-klvvc-7155.chatgpt.site/api/ade/voice-host';
const local='http://127.0.0.1:4193';
const [python,model,expectedSize='1b7',threads='6']=process.argv.slice(2);
const nativeDir=process.env.ADE_TTS_NATIVE_GGUF_DIR;
const engine=`qwen3-tts-${expectedSize}-base`;
const token=process.env.ADE_VOICE_HOST_TOKEN;
const powershell=process.env.ADE_VOICE_HTTP_POWERSHELL;
const relayHelper=fileURLToPath(new URL('../tools/voice-host-http.ps1',import.meta.url));
if(!python||!model||!token)throw Error('Missing voice host configuration');
delete process.env.ADE_VOICE_HOST_TOKEN;
const localToken=randomBytes(32).toString('hex');
const identity=await voiceIdentity();
const synthesizer=spawn(python,[
  '-u',fileURLToPath(new URL('./serve_selected_voice.py',import.meta.url)),
  '--model',model,'--port','4193','--expected-size',expectedSize,'--threads',threads,
  ...(nativeDir?['--native-gguf-dir',nativeDir]:[])
],{
  windowsHide:true,stdio:['ignore','ignore','inherit'],env:{...process.env,ADE_TTS_TOKEN:localToken}
});
synthesizer.on('error',()=>process.exit(1));
synthesizer.on('exit',()=>process.exit(1));
process.on('exit',()=>synthesizer.kill());
const windowsRelay=transport(powershell,relayHelper);
async function report(op,data={}){
  const body=JSON.stringify({op,peer:identity.publicKey,...data});
  if(powershell){
    const response=await windowsRelay({token,body});
    if(response.status!==200)throw Error('Site HTTP '+response.status);
    return JSON.parse(response.body);
  }
  const response=await fetch(endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body,signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('Site HTTP '+response.status);
  return response.json();
}
const pcmCache=new Map();
async function streamPcm(response,job,key){
  const chunks=[];
  let length=0,reported=0,pending=null,stopped=false;
  for await(const chunk of response.body){
    chunks.push(chunk);
    length+=chunk.length;
    if(length>1300000||stopped)throw Error('Voice stream cancelled');
    if(!pending&&length-reported>=(reported>=122880?48000:30720)){
      reported=length-length%2;
      const snapshot=Buffer.concat(chunks).subarray(0,reported);
      pending=seal(key,'part:'+job.id,snapshot)
        .then(payload=>report('progress',{id:job.id,payload}))
        .then(data=>{stopped=data.accepted===false;})
        .catch(()=>{}).finally(()=>{pending=null;});
    }
  }
  await pending;
  if(stopped||!length||length%2)throw Error('Invalid stream');
  return Buffer.concat(chunks);
}
async function generate(text,stream,job,key){
  const response=await fetch(local+'/tts',{method:'POST',headers:{Accept:stream?'audio/L16':'audio/wav','Content-Type':'application/json','Authorization':'Bearer '+localToken},body:JSON.stringify({text,voice:'05',voice_id:'Y07'}),signal:AbortSignal.timeout(140000)});
  if(!response.ok||response.headers.get('X-Ade-Voice')!=='05-Y07'||response.headers.get('X-Ade-Engine')!==engine||!response.headers.get('Content-Type')?.startsWith(stream?'audio/L16':'audio/wav'))throw Error('Synthesis failed');
  // Fixed clips already have a complete body. Avoid sending a progress copy.
  const size=Number(response.headers.get('Content-Length'));
  if(stream&&size>=12000&&size<=384000&&size%2===0){
    const clip=Buffer.from(await response.arrayBuffer());
    if(clip.length!==size)throw Error('Incomplete fixed clip');
    return clip;
  }
  return stream?await streamPcm(response,job,key):await response.arrayBuffer();
}
async function perform(job){
  const key=await sharedVoiceKey(identity.privateKey,job.peer);
  const text=new TextDecoder().decode(await unseal(key,job.id,job.payload));
  const start=performance.now();
  const stream=nativeDir&&job.id.startsWith('pcm-');
  let bytes=stream&&pcmCache.get(text);
  if(!bytes){
  const {parts}=splitVoice(text);
  if(stream||!nativeDir||parts.length===1)bytes=await generate(text,stream,job,key);
  else{
    const wav=[];
    for(const part of parts){
      if(wav.length===1){
        // At most one short turn at the first pause, never preempt a short turn.
        const urgent=await report('poll',{quick:true}).catch(()=>null);
        if(urgent?.job){
          try{await perform(urgent.job);}catch{await report('failed',{id:urgent.job.id});}
        }
      }
      wav.push(Buffer.from(await generate(part,false,job,key)));
    }
    bytes=joinWav(wav);
    if(bytes.length>1300000)bytes=await generate(text,false,job,key);
  }
  if(stream){
    if(pcmCache.size>=32)pcmCache.delete(pcmCache.keys().next().value);
    pcmCache.set(text,bytes);
  }
  }
  if(bytes.byteLength<46||bytes.byteLength>1300000)throw Error('Invalid audio length');
  const generated=performance.now();
  const payload=await seal(key,job.id,bytes);
  for(let i=0;;i++){try{await report('done',{id:job.id,payload});break;}catch(e){if(i>=2)throw e;await sleep(1000);}}
  console.log('Voice ms '+JSON.stringify({local:Math.round(generated-start),return:Math.round(performance.now()-generated)}));
}
const readyDeadline=Date.now()+180000;
for(;;){
  if(Date.now()>=readyDeadline){console.error('Voice synthesizer startup timed out');process.exit(1);}
  try{
    const health=await fetch(local,{signal:AbortSignal.timeout(2000)});
    if(health.ok){
      const status=await health.json();
      if(status.voice_id==='Y07'&&status.engine===engine&&(!nativeDir||status.profile==='05-full-reference-native-q8')){
        console.log(`Voice synthesizer ready: ${engine}`);
        break;
      }
    }
  }catch{}
  await sleep(1500);
}
let lastError='',activeUntil=0;
for(;;){
  try{
    const {job}=await report('poll',{wait:true});
    if(lastError){console.log('Voice host connected');lastError='';}
    if(!job){await sleep(Date.now()<activeUntil?100:300);continue;}
    const heartbeat=setInterval(()=>report('heartbeat').catch(()=>{}),20000);
    try{await perform(job);}catch{await report('failed',{id:job.id});}finally{clearInterval(heartbeat);activeUntil=Date.now()+12000;}
  }catch(error){
    const reason=/^Site HTTP \d+$/.test(error.message)?error.message:'Connection unavailable';
    if(lastError!==reason){console.error(reason);lastError=reason;}
    await sleep(8000);
  }
}
