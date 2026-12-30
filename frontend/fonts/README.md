# 通知和安全框的离线表情

常用表情先在本地比较系统字形与缺字符号的尺寸。该检查是启发式判断，无法证明组合表情一定能连成一个字形。较新的表情、疑似缺字或无法测量时，网页安全框从本机宿主读取内嵌的 `Pictographs.woff2`，每页最多请求一次。请求不携带聊天内容。Signal 桌面端和兼容扩展保留自带字库，均不依赖外部网络。

安全框的彩色 WOFF2 子集改编自 [OpenMoji](https://openmoji.org/)，© HfG Schwäbisch Gmünd，依 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 共享。原始版权、许可、来源和改编说明随字库分发。

- [OpenMoji 彩色字体原文件](https://github.com/hfg-gmuend/openmoji/blob/122132b88b586f31f75e50794908a81c9718314e/font/OpenMoji-color-glyf_colr_0/OpenMoji-color-glyf_colr_0.ttf) 固定使用版本 18.0。
- [Unicode 18 表情测试清单](https://www.unicode.org/Public/18.0.0/emoji/emoji-test.txt) 使用 [Unicode 仓库副本](https://github.com/unicode-org/unicodetools/blob/main/unicodetools/data/emoji/18.0/emoji-test.txt) 校验输入。清单仅用于离线生成，不在客户端读取。
- 通知复用随 Signal 网页桥分发的 NotoColorEmoji.ttf（SIL OFL）。notification-emoji.idx 只记录字体校验值、大小和完整表情对应的 PNG 位置。首次遇到表情时，宿主在后台从本地包读取并校验字体，无需启动 Signal。文件缺失或不匹配时使用系统字体。更新网页桥的字体时需重新生成索引。
- 只在查找图片的键中省略可选的变体选择符。安全框使用彩色 WOFF2 子集，补充 Segoe UI Emoji 1.29 缺失的字符、相关组合组件及基本笑脸区块。实际字符、选区、草稿及发送校验均沿用原文。

如需重新生成资源，准备 Python 3.12、fonttools 4.69.1、brotli 1.2.1 和 uharfbuzz 0.57.0，然后在仓库根目录执行以下命令。常规构建直接使用已提交的资源。

    python tools/prepare-notification-emoji.py OpenMoji-color-glyf_colr_0.ttf emoji-test.txt payload/Signal-web/signalwebapp-main.zip
