const extraVersion='32a404e8a4dc2f7cb67832b286241e16924b614a54f39cb22fbdc70f209070d4';
const extraNames=["实在不好意思，", "我想跟你说声抱歉。", "想跟你商量一下，", "你可以先与同事沟通，", "你可以先给自己一些时间，", "你可以先冷静下来，", "你可以先与朋友沟通，", "你可以先与父母保持良好的沟通，", "你可以先和家人保持良好的沟通习惯，", "你可以先回顾一下今天的工作，", "你可以先通过日常交流和合作建立信任，"];
const openingVersion='bd5f09ec22b8ef00b8db9b89f15d28cb08481acf8272ee11fa78cb316939631f';
const openingNames=['你方便跟我调班吗？','想跟你换个班，','您现在方便吗？','这段时间不好受吧？','想跟您商量一下，','谢谢你帮忙！','这次多亏你了，'];
function onDevice(request,head){
 return request.headers.get('X-Ade-Openings')===openingVersion&&openingNames.includes(head)||
        request.headers.get('X-Ade-Extra')===extraVersion&&extraNames.includes(head);
}
import {pullSynthesis} from './ade-voice-relay.mjs';
 function cleanSpeech(text){return text.replace(/<think>[\s\S]*?<\/think>/g,'').replace(/[*#`]/g,'').trim();}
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

// First line is the already reviewed chat reply. The remaining bytes are mono
// L16. Browsers that don't opt in still receive the original event stream.
export function prepareOpening(request,db){
 let pending=null,expected='',abort=null;
 function discard(){
  if(!pending)return;
  abort?.abort();
  pending?.then(r=>r?.body?.cancel()).catch(()=>{});
  pending=null;
 }
 return {
  start(head){
   if(onDevice(request,head)||pending||!db||request.signal.aborted||request.headers.get('Accept')!=='application/x-ade-voice'||
      !head||head.length>42||cleanSpeech(head)!==head)return;
   abort=new AbortController();
   request.signal.addEventListener('abort',()=>abort.abort(),{once:true});
   expected=head;
   const probe=new Request(request.url,{headers:{Accept:'audio/L16'},signal:abort.signal});
   pending=pullSynthesis(probe,db,head).catch(()=>null);
  },
  take(head){
   if(expected!==head){discard();return null;}
   const result=pending;
   pending=null;
   return result;
  },
  discard
 };
}
export async function attachVoice(request,db,result,opening){
 if(request.method!=='POST'||request.headers.get('Accept')!=='application/x-ade-voice'||!result.ok||!db)return result;
 if(result.headers.get('X-Ade-Path')==='sentences')return result;
 const original=await result.text();
 const fallback=()=>new Response(original,{headers:result.headers});
 let delta;
 try{delta=JSON.parse(original.split('\n')[0].slice(6)).delta;}catch{return fallback();}
 if(!delta||original.split('data: ').length!==3)return fallback();
 const head=cleanSpeech(delta.slice(0,speechBoundary(delta,true,true)));
 if(onDevice(request,head)||!head||!/[\p{L}\p{N}]/u.test(head)||head==='早呀，今天感觉怎么样？'||head==='我是阿德，得体说的 AI 沟通伙伴。')return fallback();
 const prepared=opening?.take(head);
 const abort=new AbortController();
 const stop=()=>abort.abort();
 request.signal.addEventListener('abort',stop,{once:true});
 const headers=new Headers(result.headers);
 headers.delete('Content-Length');
 if(prepared)headers.set('X-Ade-Overlap','1');
 headers.set('Content-Type','application/x-ade-voice');
 headers.set('Cache-Control','no-store, no-transform');
 const first=new TextEncoder().encode(JSON.stringify({delta,head})+'\n');
 const local=new Request(request.url,{headers:{Accept:'audio/L16'},signal:abort.signal});
 let reader;
 const body=new ReadableStream({
  start(c){c.enqueue(first);},
  async pull(c){
   try{
    if(!reader){
     let audio=await prepared;
     if(!audio?.ok&&!abort.signal.aborted)audio=await pullSynthesis(local,db,head);
     if(abort.signal.aborted){await audio?.body?.cancel();return;}
     if(!audio.ok||!audio.headers.get('Content-Type')?.startsWith('audio/L16')){
      await audio.body?.cancel();c.close();return;
     }
     reader=audio.body.getReader();
    }
    const {done,value}=await reader.read();
    if(abort.signal.aborted)return;
    if(done)c.close();else c.enqueue(value);
   }catch(e){if(!abort.signal.aborted)c.error(e);}
  },
  cancel(){stop();return reader?.cancel()??prepared?.then(r=>r?.body?.cancel()).catch(()=>{});}
 });
 return new Response(body,{headers});
}

// Multiplexed replies: one byte type, four byte big-endian payload length.
// 0 JSON, 1 mono 24 kHz L16, 2 audio end, 3 transport padding.
export function frame(type,bytes){
 const out=new Uint8Array(5+bytes.length);
 out[0]=type;
 new DataView(out.buffer).setUint32(1,bytes.length);
 out.set(bytes,5);
 return out;
}
export function firstVoice(request,db,text,emit,signal,synthesize=pullSynthesis){
 const head=cleanSpeech(text.slice(0,speechBoundary(text,true,true)));
 if(!db||signal.aborted||onDevice(request,head)||!head||head.length>42||!/[\p{L}\p{N}]/u.test(head))return null;
 const abort=new AbortController();
 const stop=()=>abort.abort();
 signal.addEventListener('abort',stop,{once:true});
 const timer=setTimeout(stop,10000);
 const task=(async()=>{
  let reader,total=0;
  try{
   const query=new Request(request.url,{headers:{Accept:'audio/L16'},signal:abort.signal});
   const r=await synthesize(query,db,head);
   if(!r?.ok||!r.headers.get('Content-Type')?.startsWith('audio/L16')){
    await r?.body?.cancel();return;
   }
   reader=r.body.getReader();
   for(;;){
    const {value,done}=await reader.read();
    if(done||signal.aborted)break;
    if(!value?.length)continue;
    clearTimeout(timer);
    total+=value.length;
    if(total>1300000)break;
    for(let i=0;i<value.length;i+=16384)emit(1,value.subarray(i,i+16384));
   }
  }catch{}finally{
   clearTimeout(timer);
   signal.removeEventListener('abort',stop);
   reader?.cancel().catch(()=>{});
   if(!signal.aborted)emit(2,new Uint8Array());
  }
 })();
 return {head,task};
}
