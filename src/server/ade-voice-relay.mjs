import {voiceIdentity, sharedVoiceKey, seal, unseal} from './ade-voice-envelope.mjs';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function liveVoice(db) {
  return db.prepare('SELECT peer FROM ade_voice_host WHERE id=1 AND seen>?').bind(Date.now()-60000).first();
}
export async function pullSynthesis(request,db,text) {
  const host=await liveVoice(db);
  if(!host)return json({detail:'阿德的语音主机暂时离线，文字回答已保留。'},503);
  const stream=request.headers.get('Accept')==='audio/L16'&&text.length<=48;
  const id=(stream?(text.length<=14?'pcm-q'+crypto.randomUUID().slice(5):'pcm-'+crypto.randomUUID().slice(4)):crypto.randomUUID()), identity=await voiceIdentity();
  const key=await sharedVoiceKey(identity.privateKey,host.peer);
  const payload=await seal(key,id,new TextEncoder().encode(text));
  const now=Date.now(), deadline=now+155000;
  const written=await db.prepare(`INSERT INTO ade_voice_job(id,host,peer,payload,state,expires)
    SELECT ?,?,?,?,'waiting',? WHERE (SELECT count(*) FROM ade_voice_job
      WHERE host=? AND state IN ('waiting','working') AND expires>?)<5`)
    .bind(id,host.peer,identity.publicKey,payload,now+35000,host.peer,now).run();
  if(!written.meta.changes)return json({detail:'阿德正在朗读其他回答，请稍后再试。'},429);
  if(stream)return streamJob(request,db,key,id,now,deadline);
  try{
    while(Date.now()<deadline && !request.signal.aborted){
      await delay(Date.now()-now<8000?350:1000);
      const result=await db.prepare("SELECT state,CASE WHEN state='done' THEN payload END AS payload,expires FROM ade_voice_job WHERE id=?").bind(id).first();
      if(!result||result.expires<=Date.now())return json({detail:'阿德的语音排队超时，请稍后再试。'},429);
      if(result.state==='waiting'||result.state==='working')continue;
      if(result.state==='failed')return json({detail:'这段语音合成失败，请稍后再试。'},503);
      const audio=await unseal(key,id,result.payload);
      return new Response(audio,{headers:{'Server-Timing':'voice;dur='+(Date.now()-now),'Content-Type':'audio/wav','Cache-Control':'no-store','X-Ade-Voice':'05-Y07','X-Content-Type-Options':'nosniff'}});
    }
    return json({detail:'本次语音等待超时，请稍后再试。'},504);
  }finally{await db.prepare('DELETE FROM ade_voice_job WHERE id=?').bind(id).run();}
}
export async function handleVoiceHost(request,db,token) {
  if(!db||!token||request.method!=='POST')return json({},404);
  const encoder=new TextEncoder();
  const digest=value=>crypto.subtle.digest('SHA-256',encoder.encode(value));
  const a=new Uint8Array(await digest(request.headers.get('Authorization')||''));
  const b=new Uint8Array(await digest('Bearer '+token));
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
  if(diff)return json({},403);
  let message;
  try{message=await request.json();}catch{return json({},400);}
  const {op,peer,id,payload}=message||{}, now=Date.now();
  if(typeof peer!=='string'||!/^[A-Za-z0-9+/]{87}=$/.test(peer))return json({},400);
  if(op==='poll'||op==='heartbeat'){
    await db.batch([db.prepare('DELETE FROM ade_voice_job WHERE expires<=?').bind(now),
      db.prepare('INSERT INTO ade_voice_host(id,peer,seen) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET peer=excluded.peer,seen=excluded.seen').bind(peer,now)]);
    if(op==='heartbeat')return json({});
    const until=Date.now()+(message.wait===true?8500:0);
    for(;;){
    const job=await db.prepare(`UPDATE ade_voice_job SET state='working',expires=? WHERE id=(
      SELECT id FROM ade_voice_job WHERE state='waiting' AND host=? AND expires>? AND (?=0 OR id LIKE 'pcm-q%') ORDER BY expires-CASE WHEN id LIKE 'pcm-%' THEN 3500 ELSE 0 END LIMIT 1)
      RETURNING id,peer,payload`).bind(now+140000,peer,now,message.quick===true?1:0).first();
    if(job||Date.now()>=until||request.signal.aborted)return json({job:job||null});
    await delay(until-Date.now()>6500?180:360);
    }
  }
  if(op==='progress'&&typeof id==='string'&&id.startsWith('pcm-')&&id.length===36&&typeof payload==='string'&&payload.length<=1800000){
    const result=await db.prepare("UPDATE ade_voice_job SET payload=? WHERE id=? AND host=? AND state='working' AND expires>?")
      .bind('part:'+payload,id,peer,now).run();
    return json({accepted:!!result.meta.changes});
  }
  if((op!=='done'&&op!=='failed')||typeof id!=='string'||id.length!==36)return json({},400);
  if(op==='done'&&(typeof payload!=='string'||payload.length>1800000))return json({},400);
  await db.prepare("UPDATE ade_voice_job SET state=?,payload=? WHERE id=? AND host=? AND state='working' AND expires>?")
    .bind(op,op==='done'?payload:'',id,peer,now).run();
  return json({});
}

// Each authenticated snapshot includes all samples so far. Slow readers can skip
// intermediate snapshots without missing samples. Only send the new suffix.
async function streamJob(request,db,key,id,now,deadline){
 let sent=0,previous='',cancelled=false;
 const cleanup=()=>db.prepare('DELETE FROM ade_voice_job WHERE id=?').bind(id).run();
 async function next(){
  while(Date.now()<deadline&&!cancelled&&!request.signal.aborted){
   await delay(!sent&&Date.now()-now<2200?120:Date.now()-now<9000?220:650);
   const row=await db.prepare("SELECT state,payload,expires FROM ade_voice_job WHERE id=?").bind(id).first();
   if(!row||row.expires<=Date.now()||row.state==='failed')throw Error('Voice unavailable');
   const done=row.state==='done';
   if(!done&&(!row.payload.startsWith('part:')||previous===row.payload))continue;
   previous=row.payload;
   const raw=await unseal(key,done?id:'part:'+id,done?row.payload:row.payload.slice(5));
   if(raw.byteLength<sent||raw.byteLength%2||!raw.byteLength)throw Error('Invalid audio');
   const bytes=new Uint8Array(raw,sent);
   sent=raw.byteLength;
   return {bytes,done};
  }
  throw Error('Voice expired');
 }
 try{
  const first=await next();
  const wav=first.done&&first.bytes[0]===82&&first.bytes[1]===73&&first.bytes[2]===70&&first.bytes[3]===70;
  const headers={'Content-Type':wav?'audio/wav':'audio/L16; rate=24000; channels=1','Cache-Control':'no-store, no-transform','X-Ade-Voice':'05-Y07','Server-Timing':'first;dur='+(Date.now()-now)};
  if(first.done){await cleanup();return new Response(first.bytes,{headers});}
  const body=new ReadableStream({
   start(c){c.enqueue(first.bytes);},
   async pull(c){
    try{
     const part=await next();
     if(cancelled)return;
     if(part.bytes.length)c.enqueue(part.bytes);
     if(part.done){await cleanup();c.close();}
    }catch(e){if(!cancelled){await cleanup();c.error(e);}}
   },
   cancel(){cancelled=true;return cleanup();}
  });
  return new Response(body,{headers});
 }catch{await cleanup();return json({detail:'语音暂时不可用，请重试。'},503);}
}
