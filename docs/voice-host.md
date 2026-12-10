# 阿德 05 号实时朗读

线上问答的「回答时朗读」开关控制自动朗读。GET /api/ade/tts 的 ready 根据当前语音主机最近一分钟的心跳计算。主机离线时，页面仍保留回答文本。

语音主机默认使用 Qwen3-TTS-12Hz-1.7B-Base，加载 voices/selected.json 中校验过的完整 05 号参考音和对应台词。参考音由 Qwen3-TTS-12Hz-1.7B-VoiceDesign 生成。Base 使用这段参考音复刻新台词，沿用试听种子 181807，降低采样温度以减少语气漂移。主机启动时检查模型类型和大小，语音结果也会校验模型标记。

主机定期向得体说的 /api/ade/voice-host 发起 HTTPS 请求，不需要开放公网端口或更新临时域名。本机模型仅监听回环地址。每次启动主机和每次朗读请求分别生成内存中的临时密钥，任务内容和结果经过 AES-GCM 加密。网站取回音频后删除队列记录，过期记录由在线主机清理。

在 Sites 中设置独立秘密变量 ADE_VOICE_HOST_TOKEN。Windows 运行账号将同一值以 CurrentUser DPAPI 加密保存在代码目录之外。用 PowerShell 7 启动 tools/start-voice-host.ps1，传入 CredentialFile、Python、Model、Node 四个绝对路径。Model 指向完整的 Qwen3-TTS-12Hz-1.7B-Base 本地目录。Node 需支持 Web Crypto 和环境代理。启动脚本确保一个登录会话只运行一个主机，进程异常退出后会重启。网站需要部署对应的 D1 迁移和两个 API 路由。

主机需要联网并保持运行。验收时发送全新的短句，确认 POST /api/ade/tts 返回 audio/wav、标记 05-Y07，并检查网页自动播放。仅检查在线状态无法验证实际合成。

本机 CPU 生成较长的句子时可能接近语音接口的超时时间。网页按标点将超过 24 字的回答分段，按顺序合成和播放。主机运行期间会在内存中缓存最近生成的片段。

网页先将整条回答与 05 号预录台词匹配。命中时直接播放参考 WAV，即使台词超过 24 字，也不会拆分合成。

独立的早间问候通过 `src/server/ade-voice-greetings.mjs` 返回固定回答「早呀，今天感觉怎么样？」。`voices/05/morning-greeting.wav` 来自同一 05/Y07 合成服务，使用完整 05 参考音的 1.7B 配置。网站将该文件与清单放在 `/voice-05/`，问候回答可以直接自动播放。其他问题照常生成文字，再自动朗读。设备朗读入口会在自动朗读关闭或失败时显示。

## 网页逐句朗读

聊天接口按 SSE 返回 `delta` 和 `done`。普通回答在出现句界后提交首段，播当前段时预取下一段。断开的回答按失败处理。已匹配的预录问候由网关在 `delta` 上标记 `prerecorded: true`，网页将完整文本用于匹配清单。合成接口仍返回单段完整 WAV。

Windows 常开主机可以用当前用户的登录计划任务启动已有脚本。凭据存放在代码目录之外，任务启动账户须能解密当前用户的 DPAPI 凭据。计划任务和脚本可以恢复进程退出，电脑关机或睡眠时网站仍会失去心跳。线上验收应发送清单外的新句子，并分别记录首字、首次播放和段间停顿。

## Windows CPU 加速

可选的原生 CPU 模式使用 `realtimetts-qwen-native-cpu==0.5.1` 和 Qwen3-TTS 0.6B Base Q8_0。模型转换发布版本为 `b7ee2e8c7459c3bea99da23e3d178125a7d1713c`。服务启动时校验 talker、tokenizer 以及 05 参考 WAV 的 SHA-256。原生模式预先提取完整 Y07 参考音的说话人特征和声学编码，沿用完整参考文本。 [模型来源](https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/tree/b7ee2e8c7459c3bea99da23e3d178125a7d1713c)

启动脚本的原生模式参数为 `-ExpectedSize 0b6 -NativeGgufDir <模型目录> -NativePythonPath <Python 包目录>`。可用 `-Threads 8` 从八线程开始实测。回退时使用原来的 PyTorch Base 模型路径和型号，并省略两个原生模式参数。语音服务保留 `05-Y07` 标识和 WAV 接口，健康接口用 `05-full-reference-native-q8` 区分运行方式。

Windows 启动脚本使用 PowerShell 的系统 HTTP 客户端向站点轮询。站点认证和加密任务协议保持一致，访问令牌仅经子进程标准输入传递。模型回环请求继续由 Node 处理。
