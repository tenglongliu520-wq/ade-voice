// Keep notices, rewrites, long inputs and explicit requests for detail intact.
export function tuneReply(body,history,{notice,draft,rewrite,brief}){
 const q=history.at(-1).content;
 if(notice||rewrite||brief||q.length>100||/详细|完整|分别|多个|多种|步骤|列出|对比|分析|举例|方案书|计划书|长文|字以|[两二三四五六七八九十\d]+[个条句点种段]|第一|其次|同时|以及|还要|并且/.test(q))return;
 const messages=body.messages;
 // Keep the system message, two recent exchanges, the current request and prefill.
 if(messages.length>7)messages.splice(1,messages.length-7);
 messages[0].content+=draft?'只写一条简短消息。':'先用一句完整短句直接回答，再补充一条建议。总共不超过两句话，避免列表。';
 body.max_tokens=draft?112:144;
}
