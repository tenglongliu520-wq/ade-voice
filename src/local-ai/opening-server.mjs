// The local chat service validates history and applies its existing final review
// inside answer(). Only enable the opening event for opted-in relay requests.
export async function replyWithOpening({body,res,answer,messages,abort}){
  const {early,segments}=JSON.parse(body);
  const onHead=early===true?(head,draft=head)=>{
   const normalize=text=>text.replace(/[\p{P}\s]/gu,'');
   const prefix=normalize(draft);
   if(messages.some(m=>m.role==='user'&&normalize(m.content).startsWith(prefix)))return false;
   if(!res.headersSent)res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store'});
   res.write('data: '+JSON.stringify(segments===true?{head,approved:true}:{head})+'\n\n');
  }:null;
  if(onHead)onHead.segments=segments===true;
  const text=await answer(messages,AbortSignal.any([abort.signal,AbortSignal.timeout(30000)]),onHead);
  if(!res.headersSent)res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store'});
  res.end('data: '+JSON.stringify({delta:text})+'\n\ndata: {"done":true}\n\n');
}
