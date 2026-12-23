import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';

const shell=process.env.ADE_TEST_PWSH||'pwsh';
const available=spawnSync(shell,['-NoProfile','-Command','exit 0'],{windowsHide:true}).status===0;
for(const kind of ['voice','chat']){
 test(kind+' pipe preserves UTF-8, reuses a connection and refuses redirects',
  {skip:!available,timeout:15000},async t=>{
   const seen=[];
   const server=createServer(async(req,res)=>{
    let body='';
    req.setEncoding('utf8');
    for await(const chunk of req)body+=chunk;
    seen.push([req.url,req.headers.authorization,body,req.socket.remotePort]);
    if(seen.length===2)res.writeHead(307,{Location:'/unexpected'});
    res.end('收到');
   });
   server.listen(0,'127.0.0.1');
   await once(server,'listening');
   t.after(()=>server.close());
   const script=readFileSync(new URL('../tools/'+kind+'-host-http.ps1',import.meta.url),'utf8');
   const target=script.match(/\$uri = \[uri\]'(https:[^']+)'/)[1];
   assert.ok(target.endsWith('/api/ade/'+kind+'-host'));
   const local=script.replace(target,'http://127.0.0.1:'+server.address().port+'/relay')
     .replace('$handler.Proxy = [Net.WebRequest]::GetSystemWebProxy()','$handler.UseProxy = $false');
   const child=spawn(shell,['-NoProfile','-NonInteractive','-Command',local],{windowsHide:true});
   t.after(()=>child.kill());
   let out='';
   child.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk);
   const body=JSON.stringify({text:'你好'});
   child.stdin.end(['one','two'].map(token=>JSON.stringify({token,body})).join('\n')+'\n');
   assert.equal((await once(child,'close'))[0],0);
   assert.deepEqual(out.trim().split(/\r?\n/).map(x=>JSON.parse(x)),[
    {status:200,body:'收到'},{status:307,body:'收到'}]);
   assert.deepEqual(seen.map(x=>x.slice(0,3)),[
    ['/relay','Bearer one',body],['/relay','Bearer two',body]]);
   assert.equal(seen[0][3],seen[1][3]);
 });
}
