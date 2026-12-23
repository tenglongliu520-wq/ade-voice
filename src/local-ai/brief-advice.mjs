// Only single-turn requests for one everyday action qualify. Drafts,
// multi-part questions and explicit constraints keep the normal model path.
export function briefAdvice(history,{draft=false,notice=false}={}){
 if(draft||notice||history.length!==1||history[0].role!=='user')return null;
 const q=history[0].content.trim();
 if(q.length>70||!/^[\p{Script=Han}，,。 ]+[?？]?$/u.test(q))return null;
 if(!/(怎么|如何|怎样|有什么办法)/u.test(q))return null;
 if(!/开会|同事|工作|朋友|同学|家人|父母|沟通|交流|紧张|压力|放松|相处|分工|信任|发言|练习/u.test(q))return null;
 const wantsMore=/详细|具体步骤|完整|多点|多给|更多|几句|长一点|几步|多方面|利弊|优缺点|打断|反驳他|练习对话|列出|多个|多种|几个|几种|哪些|几点|几条|步骤|分别|举例|示例|例子|原因|分析|对比|方案|计划|以及|同时|然后|还想|[二两三四五六七八九十](?:个|种|条|点|步|句)/u;
 const drafting=/说什么|怎么说|怎么回|回复|话术|道歉|拒绝|婉拒|安慰|倾听|倾诉|表达|写|微信|通知|直接发|消息|邮件|措辞|润色|模板|扮演|模拟|不要|不能|别用|请用/u;
 const sensitive=/危险|伤害|受伤|自伤|虐待|打人|被打|恐吓|不想活|性侵|心理危机|病|诊断|治疗|自杀|自残|想死|轻生|暴力|威胁|抑郁|疾病|就医|药|报警|霸凌|骚扰|合同|法律|借钱|工资|投资|价格|报价|安全/u;
 if(wantsMore.test(q)||drafting.test(q)||sensitive.test(q))return null;
 if((q.match(/怎么|如何|怎样|有什么办法/gu)||[]).length!==1)return null;
 return {prefix:'你可以先',instruction:' 只给一个现在就能做的动作，具体说明怎么做。不要解释好处。用简短中文回答。'};
}

// Close the generator only at a self-contained, reviewed sentence.
// A partial sentence, quotation or outline cannot be used as a final answer.
export function completeAdvice(text,review){
 const match=/^([^。！？\n]{17,95}。)/u.exec(text);
 if(!match||!text.startsWith('你可以先'))return null;
 const sentence=match[1];
 if(/[“”‘’"'《》（）()[\]{}<>：:；;*#\x60]|首先|第一|其次|以下|分别|如果|除非|一方面|有几点|条件是|具体如下|例如|比如|作为AI|第二|步骤|其一|如下/u.test(sentence))return null;
 if(review(text)!==text.trim()||review(sentence)!==sentence)return null;
 return sentence;
}

// Apply after constructing the normal request. Prefix is part of the
// assistant prefill, and is restored once in collectReply for final review.
export function configureAdvice(body,history,options){
 const brief=briefAdvice(history,options);
 if(!brief)return null;
 body.messages[0].content+=brief.instruction;
 body.messages.at(-1).content+=brief.prefix;
 body.stream=true;
 return brief;
}

// Warm only the local server's common prompt. A live generation has priority.
export function warmAdvice(base,auth,system,request=fetch){
 const url=new URL('/v1/chat/completions',base);
 if(url.hostname!=='127.0.0.1')return ()=>{};
 const controller=new AbortController();
 const history=[{role:'user',content:'开会前怎么放松？'}];
 const body={messages:[{role:'system',content:system},...history,{role:'assistant',content:'<think>\n\n</think>\n\n'}]};
 configureAdvice(body,history,{});
 Object.assign(body,{max_tokens:1,stream:false,cache_prompt:true});
 const timer=setTimeout(()=>controller.abort(),6000);
 void (async()=>{
  try{
   const response=await request(url,{method:'POST',redirect:'error',
    headers:{...auth,'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify(body)});
   await response.arrayBuffer();
  }catch{}finally{clearTimeout(timer);}
 })();
 return ()=>controller.abort();
}
