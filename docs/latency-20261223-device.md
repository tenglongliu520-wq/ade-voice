# 手机端固定首段、计时与短句生成保护

基线为语音仓库 7b3934a、得体说站点第 96 版 00ea337 和 05/Y07 原生语音主机。动画帧接口保持不变。网站变更已在本地联调，待发布。

## 站点接入

使用已准备好七段内置语音的原生主机和带 NumPy 的 Python，执行 python -B tools/export_openings.py 主机根目录 站点public目录。只导出程序内置短句，禁止将用户录音、会话、模型、主机缓存目录提交到仓库。本次站点安装包内的 固定首段资源为 606720 字节的单声道 24 kHz 大端 PCM 拼接数据。文件名前缀为 openings-，导出打印的摘要及分段长度须与 cloud-chat.js 和 chat-voice.mjs 中的版本和顺序一致。更换声线需同时更新这三处。用 ADE_OPENINGS_DIR 指向站点 public 目录后执行 node --test tests/*.mjs tests/*.cjs，并运行 python -B tests/test_fixed_openings.py。

在现有站点保留专用头像逻辑，将 cloud-bootstrap.js 和 cloud-chat.js 改动分别合入 public/ade-chat-assets/bootstrap.js 和 app.js，同时更新 public/hold-to-talk.js、public/ade-chat.html 的脚本版本以及 server/chat-voice.mjs。发布时包含生成的静态文件。启动脚本提前发起原有问答和语音健康检查，各复用一次。浏览器自动朗读开启、语音可用且未启用省流量时低优先级预取音频包。仅在摘要校验通过后发送 X-Ade-Openings 版本。匹配的首段使用原有文字事件及本地音频播放，不再创建语音任务。后文和其他内容仍走原有通道。无包、旧客户端、版本错误、网络错误均可继续使用原路径。

## 计时口径

window.adeLastTiming 仅保留最近一次请求的本地计时，不上传文本。recognitionMs 从松手到草稿，reviewMs 从草稿到发送，headersMs、textMs、deviceClipMs、firstPcmMs、playMs 从发送到各事件。stopToPlayMs 包含校对时间。playMs 为安排播放时刻，不含真实扬声器延迟。没有松手事件时省略相关字段。firstPcmMs 可来自本地包，需结合 deviceClipMs 判断。

Edge 无头浏览器 390 × 844 移动视口模拟接口，真实静态音频包。两次健康检查，零次额外 TTS 请求，收到文字 92 毫秒，安排首段播放 95 毫秒。此数据不能预测公网或手机实测表现。

## 原生语音主机

仅对 16 字符以内、由常用汉字及中文停顿符号构成的原生流式请求，限制生成步数为 max(72, 24+6×字符数)。避免短语异常持续生成拖住后续任务。异常样本达到上限可能截断，数字、英文、长句、固定资源生成和非流式请求不变。

公网同一旅行争执问题，优化前首段缓冲 6.955 秒，收完 42.154 秒，收到 1294080 字节。更新主机后缓冲 7.923 秒，收完 12.187 秒，收到 276480 字节。限制了异常长度，未改善此样本首声。更新后工作安排样本首段缓冲 2.594 秒。网站仍运行原版，单次结果不代表稳定分位数。
