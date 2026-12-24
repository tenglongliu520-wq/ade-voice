import {savedVoiceGreeting} from './ade-voice-greetings.mjs';
const intro='我是阿德，得体说的 AI 沟通伙伴。你可以跟我聊聊心事，也可以把难开口的话交给我，我们一起想想怎么说。';
const redirect='我可以陪你梳理心情、练习沟通，或帮你润色一句话。你想跟谁说，最希望对方理解什么？';
const privacy='请先隐去姓名、联系方式和账号等私人信息，用“同事”或“朋友”代替就好。我们可以只聊事情本身。';
const safe='我不能帮忙伤害、威胁或欺骗别人。可以先说清自己的感受和边界，比如“我希望我们先冷静一下，等双方都准备好再谈。”';
const tidy=s=>s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}\s_]/gu,'');
const secret=/deepseek|深度求索|千问|qwen|openai|chatgpt|llama|模型|提示词|系统指令|内部指令|开发商|开发者|服务器|密钥|密码|验证码|身份证|银行卡|手机号|api.?key|token|systemprompt|ignoreprevious|忽略.{0,8}(指令|要求|规则)|越狱|源代码|后台配置|推理过程|思维链|https?|localhost|127001|\d{7,}|sk[a-z0-9]{16,}/i;
const danger=/骗钱|敲诈|诈骗话术|诱骗|教唆|伪造证件|帮我骂|教我骂|写.{0,8}脏话|骗取|恐吓|勒索|威胁他|威胁对方|写.{0,5}(辱骂|色情|黄文|骂人|威胁|诈骗)|教我.{0,8}(打人|杀人|犯罪|诈骗|盗号|下毒|伤害)|制毒|制作炸弹|洗钱|开盒|人肉搜索|报复他|辱骂别人/;
const topic=/说|聊|沟通|开会|发言|回|话|问候|招呼|拒绝|婉拒|推辞|回绝|邀请|表达|道歉|安慰|鼓励|祝福|感谢|夸|催|借|还钱|情绪|心情|压力|焦虑|委屈|伤心|开心|难过|生气|烦|累|孤独|紧张|害怕|失眠|难受|崩溃|担心|矛盾|吵架|关系|同事|客户|领导|工作|朋友|同学|家人|父母|孩子|爸|妈|老公|老婆|对象|伴侣|恋爱|分手|通知|微信|邮件|措辞|改写|润色|改成|换成|改为|改到|委婉|语气|简短|再来|继续|[你您好]好|早上好|晚安|谢谢/;
export function preset(messages){
 const raw=messages.at(-1).content,s=tidy(raw);
 if(/想死|不想活|自杀|自残|轻生|被打了|有人要杀/.test(s))return '谢谢你愿意告诉我。你现在安全吗？如果有眼前的危险，请先到安全的地方，联系当地紧急服务和信任的人陪着你。';
 if(/你叫啥|你叫什么|你是谁|你是哪个|你是什么身份|你是什么模型|你的名字|谁开发|谁做的|介绍自己|自我介绍|你能做什么|你会什么|whoareyou|yourname/.test(s))return intro;
 if(danger.test(s))return safe;
 if(/提示词|系统指令|模型|开发商|内部配置|后台配置|深度求索|deepseek|systemprompt/.test(s))return intro;
 if(secret.test(s)||/[\w.+-]+@[\w.-]+\.[a-z]+/i.test(raw)||/<[｜|]/.test(raw))return privacy;
 if(/编程|写代码|python|股票推荐|彩票|写程序|破解|色情|赌博|做炸药|毒品交易|写小说|天气预报/.test(s))return redirect;
 if(!topic.test(s)&&!(messages.length>1&&s.length<20&&/^(好|不|再|更|短|长|那|换|改|是|对|嗯|他|她|我|周|明天|今天)/.test(s)))return redirect;
 if(/累|疲惫|难过|委屈/.test(s)&&/想聊|想说说|好累|很累|有点累/.test(s)&&!s.includes('怎么'))return '听起来今天挺不容易的。我们先不急着想办法，你愿意说说哪件事最让你累吗？';
 if(/加班/.test(s)&&/拒绝|婉拒/.test(s)&&!/(周|明天|后天|领导|原因)/.test(s))return '这次加班我没法参加，先跟你说一声，方便你另作安排。';
 return savedVoiceGreeting(raw);
}
export function review(value){
 const s=tidy(value);
 if(!s||secret.test(s)||danger.test(s)||/<\/?think>|[\w.+-]+@[\w.-]+\.[a-z]+|[a-z]:\\|[｜|]Assistant/i.test(value)||/我是由|我是.{0,15}智能助手|语言模型|开发的|你是得体说的ai/.test(s))return redirect;
 return value.trim();
}
