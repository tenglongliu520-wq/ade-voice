import {completeAdvice} from './brief-advice.mjs';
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


// Accept only a stable, independently reviewed natural opening. Never send
// incomplete tokens or private reasoning to the voice queue.
export async function collectReply(body,review,onHead,brief=null){
 const decoder=new TextDecoder();
 let published='',blocked=false;
 let pending='',text=brief?.prefix||'',sent=false,complete=false;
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
   if(brief){
    const sentence=completeAdvice(text,review);
    if(sentence)return sentence;
   }
   if(onHead?.segments){
    // The relay carries cumulative approved text so skipped polls lose no sentences.
    const draft=text.trimStart();
    const end=Math.max(...['。','！','？','!','?','；'].map(c=>draft.lastIndexOf(c)))+1;
    if(blocked||end<=published.length||end>320)continue;
    const prefix=draft.slice(0,end),unit=prefix.slice(published.length).trim();
    if(!unit||prefix.length<5)continue;
    if(/[<>@0-9#*`]|https?:|www\./iu.test(prefix)||cleanSpeech(prefix)!==prefix||
       review(prefix)!==prefix||review(unit)!==unit||review(draft)!==draft.trim()){
     blocked=true;
     continue;
    }
    if(onHead(prefix,prefix)!==false)published=prefix;
    continue;
   }
   if(sent||!onHead)continue;
   const prefix=text.trimStart();
   const end=speechBoundary(prefix,false,true);
   if(!end||end>42||!prefix.slice(end).trim()||!/[。！？!?；;，,、\n]$/u.test(prefix.slice(0,end)))continue;
   const head=prefix.slice(0,end).trim();
   if(head.length<5||/[<>@0-9]/u.test(head)||review(head)!==head||cleanSpeech(head)!==head)continue;
   // Recheck a possible echo as more words arrive. Only head is sent.
   sent=onHead(head,prefix)!==false;
  }
 }
 if(!complete)throw Error('Incomplete model response');
 return brief&&text===brief.prefix?'':text;
}
