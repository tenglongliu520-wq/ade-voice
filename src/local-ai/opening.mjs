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


// Accept only a stable, independently reviewed natural opening. Never send
// incomplete tokens or private reasoning to the voice queue.
export async function collectReply(body,review,onHead){
 const decoder=new TextDecoder();
 let pending='',text='',sent=false,complete=false;
 for await(const bytes of body){
  pending+=decoder.decode(bytes,{stream:true});
  const lines=pending.split('\n');
  pending=lines.pop();
  for(const line of lines){
   if(!line.startsWith('data:'))continue;
   const raw=line.slice(5).trim();
   if(raw==='[DONE]'){complete=true;continue;}
   const data=JSON.parse(raw);
   if(data.error)throw Error('Model unavailable');
   text+=data.choices?.[0]?.delta?.content||'';
   if(sent||!onHead)continue;
   const prefix=text.trimStart();
   const end=speechBoundary(prefix,false,true);
   if(!end||end>42||!/[。！？!?；;，,、\n]$/u.test(prefix.slice(0,end)))continue;
   const head=prefix.slice(0,end).trim();
   if(head.length<5||/[<>@0-9]/u.test(head)||review(head)!==head||cleanSpeech(head)!==head)continue;
   sent=true;
   onHead(head);
  }
 }
 if(!complete)throw Error('Incomplete model response');
 return text;
}
