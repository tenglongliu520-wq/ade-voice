import {sharedVoiceKey,seal,unseal} from '../server/ade-voice-envelope.mjs';

// Inject the existing relay's authenticated post function, identity and local URL.
export function openingRelay({post,identity,local,onTiming=()=>{}}){
 let count=0,localMs=0,headMs=0,lastMs=0,returnMs=0;
 const status=()=>onTiming({count,localMs,headMs,lastMs,returnMs});
 return async function respond(job){
 const start=Date.now();
 let payload;
 try{
  const key=await sharedVoiceKey(identity.privateKey,job.peer);
  const bytes=await unseal(key,'ask:'+job.id,job.payload);
  const r=await fetch(local,{method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',body:bytes,signal:AbortSignal.timeout(31000)});
  if(!r.ok)throw Error();
  headMs=0;
  const decoder=new TextDecoder();
  let pending='',answer='',complete=false;
  for await(const chunk of r.body){
   pending+=decoder.decode(chunk,{stream:true});
   const lines=pending.split('\n');
   pending=lines.pop();
   for(const line of lines){
    if(!line.startsWith('data: '))continue;
    const part=JSON.parse(line.slice(6));
    if(part.head&&(!headMs||part.approved===true)){
     headMs||=Date.now()-start;
     const data=await seal(key,'head:'+job.id,new TextEncoder().encode(part.approved===true?JSON.stringify({approved:part.head}):part.head));
     post({op:'head',id:job.id,payload:data}).catch(()=>{});
    }
    answer+=part.delta||'';
    if(part.done)complete=true;
   }
  }
  if(!complete||!answer.trim())throw Error();
  payload=await seal(key,'reply:'+job.id,new TextEncoder().encode(answer));
 }catch{await post({op:'failed',id:job.id});return}
 localMs=Date.now()-start;
 const {accepted}=await post({op:'done',id:job.id,payload});
 if(accepted){count++;lastMs=Date.now()-start;returnMs=lastMs-localMs;status('answered')}
}
}
