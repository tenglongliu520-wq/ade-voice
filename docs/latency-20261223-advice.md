# 单轮日常建议的生成控制

基于 30c64f2、得体说 1.5B 问答服务和 05/Y07 原生语音主机。网页版本未变。仅对符合条件的单轮日常建议启用，不改变原有输入检查、固定话术、最终审核或人物动画。代写、详细解释、多轮和风险关键词等保留原流程。关键词无法完全理解意图，仍需检查回答质量。

## 本地接入

将 src/local-ai 中的 brief-advice.mjs 和 opening.mjs 同步到本机服务目录。policy.mjs 中 topic 正则的开头从 说|聊|沟通 扩展为 说|聊|沟通|开会|发言。server.mjs 增加以下导入。

```js
import {configureAdvice,warmAdvice} from './brief-advice.mjs';
```

在本地服务 listen 调用之后初始化一次。仅使用合成问题预热本机模型，不写入会话，失败不影响服务。

```js
const cancelWarmup=warmAdvice(base,auth,system);
```

在 answer 函数原有 body 构造后、调用模型之前加入以下两行。

```js
cancelWarmup();
const brief=configureAdvice(body,history,{draft,notice});
```

接收模型结果时使用以下逻辑，随后保留原有 review 和复述检测。

```js
const value=body.stream?await collectReply(result.body,review,onHead,brief):(await result.json()).choices[0].message.content;
```

本机服务内部使用流式生成，首个完整且通过检查的建议句可结束生成。遇到列表、条件句、引用或无法确认结束的内容则继续收集。预览仍需单独审核。客户端只接收最终审核后的答案。

同步 src/fixed_openings.py 并使用原生环境的 --prepare-openings 命令准备固定首段。新增八句仅主机使用的通用开头，和现有七段浏览器资源分开。过长音频可在离线合成时改用句号停顿重试一次。不改变用户看到的文字。运行时仅精确匹配，其他内容实时合成。未提交音频缓存。

## 公网抽测

两轮均已开启简短建议。第一轮没有新增音频缓存或启动预热。第二轮增加了上述两项，且重复问题可能命中内存缓存。每轮新建 HTTP 客户端，单位为秒。

| 问题 | 第一轮首段缓冲 | 第二轮本机问答 | 第二轮收到文字 | 第二轮首段缓冲 |
| --- | ---: | ---: | ---: | ---: |
| 开会担心说错话 | 9.523 | 2.227 | 5.248 | 9.345 |
| 同事分工有分歧 | 5.367 | 1.987 | 4.047 | 4.298 |
| 在新公司建立信任 | 8.345 | 3.775 | 4.724 | 5.376 |
| 和父母沟通容易吵架 | 6.577 | 2.703 | 5.164 | 5.740 |
| 缓解工作压力 | 6.098 | 1.670 | 3.081 | 4.147 |

首段缓冲平均从 7.182 秒到 5.781 秒，第二轮 2/5 在 5 秒内。第一条未命中固定开头，本机合成 4.652 秒。另测首次提问的新岗位发言问题，文字 3.471 秒、首段缓冲 5.765 秒。网络、模型输出和缓存命中会变化，不能从这几次结果推断稳定收益。未测手机识别、实际出声或全段播放。

用 ADE_POLICY_PATH 指向本机 policy.mjs，ADE_OPENINGS_DIR 指向本地站点 public，ADE_TEST_PWSH 指向 PowerShell 7 可执行文件。执行 node --test tests/*.mjs tests/*.cjs 和 python -B tests/test_fixed_openings.py。
