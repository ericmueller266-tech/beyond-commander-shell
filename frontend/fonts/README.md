# 通知和安全框的离线表情

本目录的两个表情资源改编自 [OpenMoji](https://openmoji.org/)，© HfG Schwäbisch Gmünd，依 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 共享。原始版权、许可、来源和改编说明随字库及通知资源一同分发。

- [OpenMoji 彩色字体原文件](https://github.com/hfg-gmuend/openmoji/blob/122132b88b586f31f75e50794908a81c9718314e/font/OpenMoji-color-glyf_colr_0/OpenMoji-color-glyf_colr_0.ttf) 固定使用版本 18.0。
- [Unicode 18 表情测试清单](https://www.unicode.org/Public/18.0.0/emoji/emoji-test.txt) 使用 [Unicode 仓库副本](https://github.com/unicode-org/unicodetools/blob/main/unicodetools/data/emoji/18.0/emoji-test.txt) 校验输入。清单仅用于离线生成，不在客户端读取。
- 通知资源按完整表情序列预先绘制彩色字形，避免 Windows 缺字或把肤色、国旗等拆开。只在查找图片的键中省略可选的变体选择符。安全框使用彩色 WOFF2 子集，补充 Segoe UI Emoji 1.29 缺失的字符、相关组合组件及基本笑脸区块。实际字符、选区、草稿及发送校验均沿用原文。

如需重新生成资源，准备 Python 3.12、fonttools 4.69.1、brotli 1.2.1、uharfbuzz 0.57.0 和 Pillow 13.0.0，然后在仓库根目录执行以下命令。常规构建直接使用已提交的资源。

    python tools/prepare-notification-emoji.py OpenMoji-color-glyf_colr_0.ttf emoji-test.txt
