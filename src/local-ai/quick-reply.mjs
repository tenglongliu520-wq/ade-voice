// Call only after the application's existing input checks. Never interpolate
// arbitrary user text, or infer missing reasons, dates or promises.
export function quickReply(messages){
 if(messages.length!==1||messages[0].role!=='user')return null;
 const raw=messages[0].content.trim();
 if(raw.length>64)return null;
 const s=raw.replace(/[，,、 \t]/gu,'').replace(/[。？?！!]+$/u,'')
  .replace(/^(?:请问|请教一下|问一下)/u,'').replace(/(?:呢|呀|啊)$/u,'');
 const situation=situationReply(s);
 if(situation)return situation;
 const ask=/(?:我(?:应该|该|可以|要)?)?(?:如何|怎么|怎样)(?:比较|更)?(?:委婉地?|礼貌地?|简短地?|得体地?)?(?:开口|表达|说|跟他讲|跟她讲|跟对方说)(?:比较好|才好|合适|好)?$/u;
 const scene=s.replace(ask,'');
 if(scene!==s){
  const shift=/^(?:我)?(?:想|打算)?(?:跟|和|找|向)同事(?:商量|协商|沟通|说)?(?:一下|下(?!周))?(今天|明天|后天|下周[一二三四五六日天]|本周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])?(调班|换班)$/u.exec(scene);
  if(shift){
   const [,day,action]=shift;
   if(action==='换班')return '想跟你换个班，'+(day?'你看'+day+'方便吗？':'你看方便吗？')+'不方便也没关系。';
   return '你方便跟我调班吗？'+(day?'我想调一下'+day+'的班。':'')+'如果不方便，也没关系。';
  }
  const work=/^(?:我)?(?:想|打算)?(?:跟|和|找|向)(?:领导|主管|上司|经理|老板)(?:聊聊|聊|谈谈|谈|商量|沟通|讨论|汇报|请教)(?:一下|下)?(?:我的|接下来的)?(工作安排|排班|工作计划|项目进度|工作进度|任务分工|工作分工|工作优先级)$/u.exec(scene);
  if(work&&!scene.includes('汇报'))return '您现在方便吗？我想跟您聊聊'+work[1]+'。';
  if(work)return '您现在方便吗？我想向您汇报一下'+work[1]+'。';
  if(/^(?:我)?(?:想|要)?(?:跟|和|向)(?:客户|合作方)(?:商量|沟通|说)(?:一下)?(?:项目|交付|交货)?延期$/u.test(scene))
   return '想跟您商量一下，时间能否往后调整？您看什么时候合适？';
 }
 const thanks=/^(同事|同学|朋友|室友)(?:帮忙|帮我|帮了我|帮我忙)(?:(?:做|整理|写|改|修改|核对|检查|准备|完成|发|处理)(?:了|好|完)?(?:一份|一下|下)?(报表|表格|报告|方案|材料|文件|数据|资料|文档|作业)|(?:代班|值班|换班|搬家|跑腿)|(?:一个)?忙)?(?:我(?:应该|该|可以|要)?)?(?:如何|怎么|怎样)(?:简短地?|礼貌地?|真诚地?|得体地?)?(?:感谢|谢谢|道谢|表达谢意)(?:他|她|对方|人家)?(?:比较好|好)?$/u.exec(s);
 if(thanks)return thanks[2]?'这次多亏你了，'+thanks[2]+'的事辛苦你了，谢谢！':'谢谢你帮忙！这次多亏有你，辛苦了。';
 const comfort=/^(?:我的)?(?:好朋友|朋友|闺蜜|同事|同学|室友)(?:最近|刚刚|刚)?(失业了?|被裁员了?|丢了工作|面试失败了?|面试没过|心情不好|很难过|情绪低落|压力很大|压力大|工作不顺利?|失恋了?)(?:我(?:应该|该|可以|要)?)?(?:如何|怎么|怎样)(?:去|才能|好好)?安慰(?:一下)?(?:他|她|对方|朋友)?(?:才好|比较好|好)?$/u.exec(s);
 if(comfort)return '这段时间不好受吧？想聊聊的话，我在这儿听你说。';
 return null;
}

// Match complete, single-turn requests. Only enumerated words reach output.
const day='(?:今天|明天|后天|(?:本周|下周|周|星期)[一二三四五六日天])';
const when='(?:今早|今晚|明早|明晚|'+day+'(?:上午|中午|下午|晚上|早上)?)';
const ask='(?:我(?:应该|该|可以|要)?)?(?:怎么|怎样|如何)(?:礼貌地?|委婉地?|得体地?)?';
const reply='(?:回复|回|说|开口|回应)(?:对方|客户|他|她)?(?:比较好|好)?';
const item='(方案|报告|报价单|设计稿|合同|初稿|样稿|材料|文件|报表|图纸|文案|资料)';
const delivery=new RegExp('^(?:客户|合作方)(?:希望|想要|想|要求)('+when+')(?:就)?(收到|看到|拿到)'+item+
 '(?:可是|但(?:是)?|不过|而)(?:我们团队|团队|我们|我这边|我)(?:要到|得等到|要等到)?('+when+')(?:才(?:能|可以))(完成|做完|写完|准备好|发出|交付)'+ask+reply+'$','u');
const decline=new RegExp('^(同事|朋友|主管|领导|经理|老板)(?:请|想请|希望|让|想让|要)我(?:替|帮|代替)(?:他|她|忙)?(主持|参加|组织|记录)('+when+')(?:的)?(会议|例会|晨会|周会|讨论会|培训|活动|分享会)'+
 '(?:但是|可是|但|不过)?我(?:那天|那时|那个时间)?(?:已经|早就|已)?(?:有安排了?|有别的安排了?|另有安排了?)'+ask+'(?:拒绝|婉拒|推辞|回绝)(?:他|她|对方)?(?:比较好|好)?$','u');
const conflict=new RegExp('^我(?:跟|和)(朋友|好朋友|同事|室友|同学|闺蜜)(?:因为|为了|因)(旅行计划|出行计划|工作分工|家务分工|家务|旅行安排|行程安排|旅游计划|聚会安排|一件小事)(?:吵架了?|吵了一架|发生了争执|闹了矛盾)'+
 '(?:我)?想(?:先|主动)?(?:道歉|说声对不起)(?:(?:但|又|但是|却)?(?:担心|怕)(?:他|她|对方)(?:不接受|不原谅我|还在生气|不理我))?'+ask+'(?:开口|说|表达|道歉)(?:比较好|好)?$','u');
function situationReply(s){
 const handoff=delivery.exec(s);
 if(handoff){
  const [,requested,verb,thing,possible,action]=handoff;
  const estimate=action==='发出'||action==='交付'?'预计'+possible+'才能'+action:'预计'+possible+'才能完成';
  return '想跟您商量一下，您希望'+requested+verb+'的'+thing+'，'+estimate+'。您看时间能调整吗？';
 }
 const schedule=decline.exec(s);
 if(schedule){
  const [,person,action,date,event]=schedule;
  const pronoun=['同事','朋友'].includes(person)?'你':'您';
  return '实在不好意思，'+date+'我已经有安排了，没法替'+pronoun+action+event+'了。';
 }
 const borrowed=/^(朋友|同学|室友|同事)(?:向我借了|跟我借了|借了我的)(书|相机|充电宝|雨伞|耳机|笔记本|自行车|电脑)(?:一直|到现在|还)?(?:没还|没有还)(?:我)?(?:我想提醒(?:他|她|对方)?(?:又怕尴尬)?)?(?:我该|我应该)?(?:怎么|如何|怎样)(?:委婉地?)?(?:开口|提醒|说)(?:比较好|好)?$/u.exec(s);
 if(borrowed)return '想跟你商量一下，之前借给你的'+borrowed[2]+'，什么时候方便还我呀？';
 const dispute=conflict.exec(s);
 if(dispute)return '我想跟你说声抱歉。关于'+dispute[2]+'的事，等你愿意聊的时候，我想听听你的想法。';
 return null;
}
