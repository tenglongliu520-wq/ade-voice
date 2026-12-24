import {firstVoice,frame} from './chat-voice.mjs';
import {quickReply} from '../local-ai/quick-reply.mjs';
import {preset,review} from './reply-review.mjs';
import {voiceIdentity as identity,sharedVoiceKey as derive,seal,unseal} from './ade-voice-envelope.mjs';
const intro='我是阿德，得体说的 AI 沟通伙伴。你可以跟我聊聊心事，也可以把难开口的话交给我，我们一起想想怎么说。';
// Only exact stand-alone requests covered by the existing fixed answers.
export function fixedReply(messages){
 if(messages.length!==1)return null;
 const text=messages[0].content.trim();
 if(/^(你叫什么名字|你是谁|介绍一下自己|介绍自己|你叫什么|你能做什么|你会什么)[？?。！!]*$/u.test(text))return intro;
 if(/^早上好[呀啊早]?[！!。]*$/u.test(text))return '早呀，今天感觉怎么样？';
 return null;
}
const utf=new TextEncoder();
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const error=(detail,status)=>json({detail},status);
const offline=()=>error('阿德暂时离线，请稍后再试，或先使用话术练习。',503);
const busy=()=>error('阿德正在回复其他人，请稍后再试。',429);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function digest(s){
 const bytes=await crypto.subtle.digest('SHA-256',utf.encode(s));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
async function live(db){
 return db.prepare('SELECT peer FROM ade_chat_host WHERE id=1 AND seen>?').bind(Date.now()-45000).first();
}
export async function chat(req,db,hash,preview=null,voiceDb=null){
 const start=Date.now();
 const trace=crypto.randomUUID();
 const measures={};
 function headers(path){
  return {'X-Ade-Trace':trace,'X-Ade-Path':path,
   'Server-Timing':Object.entries({...measures,chat:Date.now()-start}).map(([key,ms])=>key+';dur='+ms).join(', ')+', trace;desc="'+trace+'"',
   'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store'};
 }
 try {
  if(req.method==='GET')return json({ready:!!(db&&hash&&await live(db)),tts:false,asr:false});
  if(!db||!hash)return offline();
  if(req.method!=='POST'||req.headers.get('origin')!==new URL(req.url).origin)return json({},403);
  if(!req.headers.get('content-type')?.startsWith('application/json')||Number(req.headers.get('content-length'))>96000)return json({},400);
  const raw=await req.text();
  let messages;
  try{messages=JSON.parse(raw).messages}catch{return json({},400)}
  if(raw.length>30000||!Array.isArray(messages)||!messages.length||messages.length>21||
   messages.at(-1)?.role!=='user'||messages.some((m,i)=>m?.role!==(i%2?'assistant':'user')||typeof m.content!=='string'||!m.content.trim()||m.content.length>1600))
   return error('请缩短消息或重新聊。',400);
  messages=messages.map(({role,content})=>({role,content}));
  while(messages.length>1&&messages.reduce((n,m)=>n+m.content.length,0)>12000)messages.splice(0,2);
  let target=await live(db);
  if(!target)return offline();
  const now=Date.now(),bucket=Math.floor(now/60000);
  const client=await digest(hash+':'+bucket+':'+(req.headers.get('cf-connecting-ip')||'shared'));
  const rate=await db.prepare(`INSERT INTO ade_chat_rate(id,hits,expires) VALUES(?,1,?)
    ON CONFLICT(id) DO UPDATE SET hits=hits+1 WHERE hits<6 RETURNING hits`).bind(client,(bucket+1)*60000).first();
  if(!rate)return error('请歇一会儿，一分钟后再聊。',429);
  const basic=fixedReply(messages);
  const candidate=!basic&&messages.length===1&&!preset(messages)?quickReply(messages):null;
  const fixed=basic||(candidate&&review(candidate));
  measures.gate=Date.now()-start;
  if(fixed)return new Response('data: '+JSON.stringify({delta:fixed})+'\n\ndata: {"done":true}\n\n',{headers:{...headers(basic?'fixed':'template'),'X-Ade-Fixed':'1'}});
  const id=trace, ephemeral=await identity();
  let key=await derive(ephemeral.privateKey,target.peer);
  const early=!!preview&&req.headers.get("Accept")==="application/x-ade-voice";
  const segments=early&&req.headers.get('X-Ade-Stream')==='sentences-v1';
  let started=false;
  const payload=await seal(key,'ask:'+id,utf.encode(JSON.stringify({messages,early,segments})));
  const end=now+38000;
  const inserted=await db.prepare(`INSERT INTO ade_chat_job(id,host,peer,payload,state,expires)
   SELECT ?,?,?,?,'waiting',? WHERE (SELECT COUNT(*) FROM ade_chat_job WHERE state IN ('working','waiting') AND expires>?)<4`)
   .bind(id,target.peer,ephemeral.publicKey,payload,end,now).run();
  if(!inserted.meta.changes)return busy();
  const queued=Date.now();
  measures.enqueue=queued-start-measures.gate;
  let polls=0,cancelled=false,published='',seen='';
  if(segments){
   const mixed=!!voiceDb&&req.headers.get('X-Ade-Audio')==='pcm-v1';
   const abort=new AbortController();
   req.signal.addEventListener('abort',()=>abort.abort(),{once:true});
   const stream=new ReadableStream({
    start(controller){
     void (async()=>{
     let audio=null,attempted=false;
     let firstBlock=true;
     const emit=(type,bytes)=>{
      if(cancelled||abort.signal.aborted)return;
      if(type===1&&firstBlock){
       firstBlock=false;
       controller.enqueue(frame(0,utf.encode(JSON.stringify({cloudPcmMs:Date.now()-start}))));
      }
      controller.enqueue(frame(type,bytes));
     };
     const send=packet=>{
      if(cancelled)return;
      if(mixed){
       if(packet.delta&&!attempted){
        attempted=true;
        audio=firstVoice(req,voiceDb,packet.delta,emit,abort.signal);
        if(audio){packet.inlineHead=audio.head;packet.voiceStartMs=Date.now()-start;}
       }
       emit(0,utf.encode(JSON.stringify(packet)));
       return;
      }
      const pad=packet.approved?': '+' '.repeat(4096)+'\n\n':'';
      controller.enqueue(utf.encode('data: '+JSON.stringify(packet)+'\n\n'+pad));
     };
     try{
      // Event-stream comments give small approved packets room to clear buffering proxies.
      if(mixed)emit(3,new Uint8Array(4096));
      else controller.enqueue(utf.encode(': '+ ' '.repeat(4096)+'\n\n'));
      const response=await poll(send);
      if(!response.ok)throw Error('relay');
      const final=JSON.parse((await response.text()).split('\n')[0].slice(6)).delta;
      if(!final.startsWith(published)||review(final)!==final)throw Error('review');
      if(final.length>published.length)send({delta:final.slice(published.length)});
      send({done:true,timing:{...measures,chat:Date.now()-start,polls}});
      await audio?.task;
     }catch{send({error:'本次回答未完整通过检查或连接已中断，请重试。'});abort.abort();}
     finally{if(!cancelled)controller.close();}
     })();
    },
    cancel(){cancelled=true;abort.abort();}
   });
   return new Response(stream,{headers:{...headers('sentences'),...(mixed?{'Content-Type':'application/x-ade-mixed'}:{}),'X-Accel-Buffering':'no','Content-Encoding':'identity','Cache-Control':'no-store, no-transform'}});
  }
  return await poll();
  async function poll(send){
  try{
   while(!cancelled&&Date.now()<end&&!req.signal.aborted){
    const age=Date.now()-queued;
    await wait(age<1500?120:age<6000?260:650);
    polls++;
    const row=await db.prepare("SELECT (SELECT peer FROM ade_chat_host WHERE id=1) AS active,state,CASE WHEN state='done' OR substr(payload,18,5)='head:' OR substr(payload,1,5)='head:' THEN payload END AS result FROM ade_chat_job WHERE id=?").bind(id).first();
    if(!row||row.state==='failed')return offline();
    const stamped=/^t(\d{13}):(\d{13}|0):/.exec(row.result||'');
    if(stamped){
     row.result=row.result.slice(stamped[0].length);
     if(row.state==='done'&&Number(stamped[2])){
      const claim=Number(stamped[1]),finish=Number(stamped[2]);
      measures.queue=Math.max(0,claim-queued);
      measures.hostRound=Math.max(0,finish-claim);
      measures.collect=Math.max(0,Date.now()-finish);
     }
    }
    if(row.state!=='done'){
     if(segments&&row.result?.startsWith('head:')&&seen!==row.result){
      seen=row.result;
      try{
       const {approved}=JSON.parse(new TextDecoder().decode(await unseal(key,'head:'+id,seen.slice(5))));
       if(typeof approved==='string'&&approved.startsWith(published)&&approved.length>published.length&&
          approved.length<=320&&/[。！？!?；]$/u.test(approved)&&review(approved)===approved){
        const delta=approved.slice(published.length);
        if(review(delta)===delta.trim()){
         send({delta,approved:true,approvedMs:Date.now()-start});
         published=approved;
        }
       }
      }catch{} // Old hosts send a speculative head. Only use their final reply.
     }else if(!segments&&early&&!started&&row.result?.startsWith('head:')){
      started=true;
      try{preview(new TextDecoder().decode(await unseal(key,'head:'+id,row.result.slice(5))));}catch{}
     }
     // A restarted host has a new private key. Only the original request can reseal.
     if(row.active&&row.active!==target.peer){
      const next=await derive(ephemeral.privateKey,row.active);
      const envelope=await seal(next,'ask:'+id,utf.encode(JSON.stringify({messages,early,segments})));
      const moved=await db.prepare("UPDATE ade_chat_job SET host=?,payload=?,state='waiting' WHERE id=? AND host=? AND state IN ('waiting','working') AND expires>?")
       .bind(row.active,envelope,id,target.peer,Date.now()).run();
      if(moved.meta.changes){key=next;target={peer:row.active}}
     }
     continue;
    }
    const delta=new TextDecoder().decode(await unseal(key,'reply:'+id,row.result));
    if(!delta.trim())return offline();
    return new Response('data: '+JSON.stringify({delta})+'\n\ndata: {"done":true}\n\n',{headers:{...headers('relay'),'X-Ade-Polls':String(polls)}});
   }
   return error('等待时间过长，请稍后重试。',504);
  }finally{await db.prepare('DELETE FROM ade_chat_job WHERE id=?').bind(id).run()}
  }
 }catch{return offline()}
}
export async function host(req,db,hash){
 try{
  const header=req.headers.get('authorization')||'';
  if(!db||!hash||!/^Bearer [0-9a-f]{64}$/i.test(header)||await digest(header.slice(7))!==hash)return json({},403);
  const {op,peer,id,payload}=await req.json();
  if(typeof peer!=='string'||!/^B[A-Za-z0-9+/]{86}=$/.test(peer))return json({},400);
  const now=Date.now();
  if(op==='poll'){
   await db.batch([db.prepare('DELETE FROM ade_chat_job WHERE expires<=?').bind(now),
    db.prepare('DELETE FROM ade_chat_rate WHERE expires<=?').bind(now),
    db.prepare('INSERT INTO ade_chat_host(id,peer,seen) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET peer=excluded.peer,seen=excluded.seen').bind(peer,now)]);
   // Working frames: t + 13-digit claim time + :0: + unmodified envelope.
   // The final frame replaces 0 with receipt time. Never send this prefix to the host.
   for(let i=0;i<38&&!req.signal.aborted;i++){
    const job=await db.prepare(`UPDATE ade_chat_job SET state='working',payload='t'||CAST(? AS INTEGER)||':0:'||payload WHERE id=(
      SELECT id FROM ade_chat_job WHERE state='waiting' AND host=? AND expires>? ORDER BY expires LIMIT 1)
      RETURNING id,peer,substr(payload,18) AS payload,expires`).bind(Date.now(),peer,Date.now()).first();
    if(job)return json({job});
    await wait(i<10?160:320);
   }
   return json({job:null});
  }
  if(op==='head'&&typeof id==='string'&&id.length===36&&typeof payload==='string'&&payload.length<=2048){
   const updated=await db.prepare("UPDATE ade_chat_job SET payload=CASE WHEN substr(payload,15,3)=':0:' THEN substr(payload,1,17) ELSE '' END||? WHERE id=? AND host=? AND state='working' AND expires>?")
    .bind('head:'+payload,id,peer,now).run();
   return json({accepted:!!updated.meta.changes});
  }
  if(!['done','failed'].includes(op)||typeof id!=='string'||id.length!==36||
    (op==='done'&&(typeof payload!=='string'||payload.length>20000)))return json({},400);
  const updated=await db.prepare("UPDATE ade_chat_job SET state=?,payload=CASE WHEN substr(payload,15,3)=':0:' THEN substr(payload,1,15)||CAST(? AS INTEGER)||':' ELSE '' END||? WHERE id=? AND host=? AND state='working' AND expires>?")
    .bind(op,now,op==='done'?payload:'',id,peer,now).run();
  return json({accepted:!!updated.meta.changes});
 }catch{return json({},503)}
}
