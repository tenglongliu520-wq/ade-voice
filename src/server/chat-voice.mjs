import {pullSynthesis} from './ade-voice-relay.mjs';
 function cleanSpeech(text){return text.replace(/<think>[\s\S]*?<\/think>/g,'').replace(/[*#`]/g,'').trim();}
 function speechBoundary(text,flush,first=false){
  if(first){
   const clause=/^[^。！？!?；;，,、\n]{7,16}[，,、](?![0-9])/u.exec(text);
   if(clause&&text.length>=20)return clause[0].length;
  }
  const sentences=/[。！？!?；;\n]/u.exec(text);
  if(text.length>=23){
   const pause=text.slice(0,22).search(/[，、,：:]/u);
   if(pause>=7&&(!sentences||pause<sentences.index))return pause+1;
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
export async function attachVoice(request,db,result){
 if(request.method!=='POST'||request.headers.get('Accept')!=='application/x-ade-voice'||!result.ok||!db)return result;
 const original=await result.text();
 const fallback=()=>new Response(original,{headers:result.headers});
 let delta;
 try{delta=JSON.parse(original.split('\n')[0].slice(6)).delta;}catch{return fallback();}
 if(!delta||original.split('data: ').length!==3)return fallback();
 const head=cleanSpeech(delta.slice(0,speechBoundary(delta,true,true)));
 if(!head||!/[\p{L}\p{N}]/u.test(head)||head==='早呀，今天感觉怎么样？'||head==='我是阿德，得体说的 AI 沟通伙伴。')return fallback();
 const abort=new AbortController();
 const stop=()=>abort.abort();
 request.signal.addEventListener('abort',stop,{once:true});
 const headers=new Headers(result.headers);
 headers.delete('Content-Length');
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
     const audio=await pullSynthesis(local,db,head);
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
  cancel(){stop();return reader?.cancel();}
 });
 return new Response(body,{headers});
}
