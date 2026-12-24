# 你家孩子也会跑 · 修复版 v2
2026-12-24。根据视频 02 四图分镜及用户提供的 31 秒 MiniMax H3 成片剪辑。仅同步制作脚本，不附媒体文件。
将 ade-voice 的 sound.py 和 ade-character-animation 的 edit.py 放入项目根目录下同一个临时工作目录，在该目录运行。依赖见同系列 v1，使用 Windows 微软雅黑。设置 VID 为 1080×1920、24 fps 原片路径，SC 为四图目录。用 FFmpeg 从原片提取单声道 48 kHz PCM16 full.wav。当前目录还需 Sound 生成的四秒脚步衣料声 fx.wav，上级 .cut1224 下需 v1 的 voice1.wav、girl.wav 和 bed.wav。使用项目 outputs 下 1203 结尾目录里的催婚界面示意图和本地人物仓库动作图集。
先运行 python sound.py 生成 mix.wav、voice.npy，再运行 python edit.py 输出终版.mp4。请使用空工作目录，脚本会重写同名输出。按每帧 2000 个采样点提取对白强度，结合镜头坐标近似调整口型。相拥和片尾为局部动画，界面为示意。参数仅适配该版本原片。
