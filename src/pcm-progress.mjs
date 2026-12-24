// The relay accepts cumulative snapshots. Only one upload can use the
// authenticated pipe at a time. Keep the next playback boundary pending
// while the pipe is busy and let the final response supersede queued work.
export async function collectPcm(body, chars, publish, stats={}, graceMs=35){
  const chunks=[];
  let length=0, sent=0, timer=null, pending=null, closed=false, cancelled=false;
  const start=performance.now();
  stats.snapshots=stats.progressBytes=0;
  function threshold(){
    if(!sent)return chars<=6?30720:61440;
    if(chars>18&&sent<116160)return 116160;
    return sent+(sent>=122880?48000:30720);
  }
  function schedule(){
    if(closed||cancelled||pending||timer||length<threshold())return;
    if(!sent)return upload();
    // The final PCM block and end-of-stream commonly arrive together.
    timer=setTimeout(upload,graceMs);
  }
  function upload(){
    timer=null;
    if(closed||cancelled)return;
    sent=length-length%2;
    const bytes=Buffer.concat(chunks,sent);
    stats.snapshots++;
    stats.progressBytes+=sent;
    pending=Promise.resolve().then(()=>publish(bytes))
      .then(result=>{cancelled=result?.accepted===false;})
      .catch(()=>{}).finally(()=>{pending=null;schedule();});
  }
  try{
    for await(const chunk of body){
      if(cancelled||length+chunk.length>1300000)throw Error('Voice stream cancelled');
      chunks.push(chunk);
      length+=chunk.length;
      if(length&&stats.firstBlockMs===undefined)stats.firstBlockMs=Math.round(performance.now()-start);
      schedule();
    }
  }finally{
    closed=true;
    clearTimeout(timer);
    stats.readMs=Math.round(performance.now()-start);
    await pending;
    stats.waitMs=Math.round(performance.now()-start)-stats.readMs;
  }
  if(cancelled||!length||length%2)throw Error('Invalid stream');
  return Buffer.concat(chunks,length);
}
