// Preserve the original text and never split in the middle of a word.
export function splitVoice(text){
 const parts=[];
 if(text.length<=24||text.length>80)return {parts:[text]};
 let start=0;
 for(let i=0;i<text.length-5;i++){
  if(i-start>=7&&/[，。！？；、]/u.test(text[i])){
   parts.push(text.slice(start,i+1));
   start=i+1;
   break;
  }
 }
 parts.push(text.slice(start));
 return {parts};
}
export function joinWav(parts){
 for(const b of parts){
  if(b.length<=44||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,16)!=='WAVEfmt '||
     b.readUInt32LE(16)!==16||b.readUInt16LE(20)!==1||b.readUInt16LE(22)!==1||
     b.readUInt32LE(24)!==24000||b.readUInt16LE(34)!==16||b.toString('ascii',36,40)!=='data'||
     b.readUInt32LE(40)!==b.length-44||b.length%2)throw Error('Unexpected WAV format');
 }
 const out=Buffer.concat([parts[0],...parts.slice(1).map(b=>b.subarray(44))]);
 out.writeUInt32LE(out.length-8,4);
 out.writeUInt32LE(out.length-44,40);
 return out;
}
