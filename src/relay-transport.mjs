import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

// One request in flight per pipe. A failed pipe is never reused.
export function transport(executable,script){
 let pipe,tail=Promise.resolve();
 function send(message){
  return new Promise((resolve,reject)=>{
   if(!pipe){
    const child=spawn(executable,['-NoLogo','-NoProfile','-NonInteractive','-File',script],
     {windowsHide:true,stdio:['pipe','pipe','ignore']});
    const state=pipe={child};
    const close=()=>{
     if(pipe!==state)return;
     pipe=null;
     child.kill();
     state.finish?.(Error('transport'));
    };
    state.close=close;
    for(const stream of [child,child.stdin,child.stdout])stream.on('error',close);
    child.once('exit',close);
    createInterface({input:child.stdout}).on('line',line=>{
     try{
      const reply=JSON.parse(line);
      if(!Number.isInteger(reply.status)||typeof reply.body!=='string')throw Error();
      state.finish?.(null,reply);
     }catch{close();}
    });
   }
   const state=pipe;
   const timer=setTimeout(state.close,25000);
   state.finish=(err,result)=>{
    clearTimeout(timer);
    state.finish=null;
    if(err)reject(err);else resolve(result);
   };
   state.child.stdin.write(JSON.stringify(message)+'\n');
  });
 }
 return message=>{
  const result=tail.then(()=>send(message));
  tail=result.catch(()=>{});
  return result;
 };
}
