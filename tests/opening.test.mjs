import test from 'node:test';
import assert from 'node:assert/strict';
import {collectReply} from '../src/local-ai/opening.mjs';
const enc=new TextEncoder();
async function* stream(parts,done=true){
 for(const content of parts){
  const bytes=enc.encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
  for(const b of bytes)yield Uint8Array.of(b);
 }
 if(done)yield enc.encode('data: [DONE]\n\n');
}
test('split model tokens produce one approved opening and complete text',async()=>{
 const heads=[],parts=['谢谢你','今天的帮助。','辛苦了。'];
 assert.equal(await collectReply(stream(parts),x=>x,x=>heads.push(x)),parts.join(''));
 assert.deepEqual(heads,['谢谢你今天的帮助。']);
});
test('reject interrupted generation and withhold unapproved openings',async()=>{
 const head=()=>assert.fail('unapproved');
 await collectReply(stream(['不应当直接发送。']),()=>'',head);
 await assert.rejects(collectReply(stream(['没有写完'],false),x=>x,head),/Incomplete/);
});
