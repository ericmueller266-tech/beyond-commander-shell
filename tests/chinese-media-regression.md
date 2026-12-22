# 发送与媒体回归矩阵

适用于启用保护的九个聊天网站和 Signal 桌面端。Signal 网页桥另见下文。先按 [工作流](../.github/workflows/build.yml) 用 `node tools/build-patch-bundle.cjs payload/resources/app/patch` 构建，测试打包后的入口。不要用旧 payload 或只读兼容扩展推断生产行为。

## 沿发送链路核对

1. 启动和输入保护见 frontend/core/send-startup.js、send-capture.js、ime.js。加载中、输入法选字、按下和松开回车要分别验证。
2. 在 frontend/adapters/ 下核对站点契约和 controls.js、composer.js、editor.js。确认会话、按钮、关联表单、编辑器及真实待发值。
3. 在 frontend/core/ 下核对 send-events.js 和 send-gate.js。跳过翻译仍须核验。原生附件、语音、转发也要走宿主，检查 releaseMedia 和有配文的文本路径。
4. 对照 src/Core/Core.R2_Inject.cs 的 ReadSendEditor 与 verifyDraft。富文本模型不可读或相互冲突时不能只信可见 DOM。检查宿主等待期间的编辑、切会话、换引用和取消。
5. 检查 send-main.js 和 frontend/inject/signal-desktop-guard.js 中对应的最终事件与模型校验。bt-final-* 只授权当前操作。测试应观察页面实际收到的内容、目标和次数，表单还要检查 FormData。

## 正向与拦截场景

| 场景 | 预期 |
| --- | --- |
| 新草稿含汉字、繁体或中外文混写 | 原始回车不能到达页面发送处理器。按[发送模式](../README.md#翻译和发送)翻译与确认。单独测手动放中文和日语、粤语译文例外 |
| Hello、末尾空格、数字或标点 | 依 plain-draft.js 跳过翻译，保留空格，按规则转换部分标点，仍检查受限字符。默认和直接模式核验后发一次，严格模式再确认，快捷键模式点击发送 |
| 修改译文或上下文变化 | 可信编辑终止自动发送，主动再发时重新核对。引用变化、会话切换和脚本改写不能沿用旧授权。区分引用内容与新正文，另测媒体关联区域的引用检查 |
| @ 列表关闭、隐藏、未消费回车 | 含汉字时不交出原始回车。只允许经确认的激活候选被选中。另测登录、验证码、联系人和纯搜索 |
| 表单、兄弟容器、外部关联表单、独立弹窗 | 检查相关编辑器及隐藏正文或配文。中文或冲突必须拦截，同值镜像与令牌等元数据不应误拦。独立弹窗不借用背后的草稿 |
| 附件、转发同时有搜索框 | 搜索框不豁免发送按钮。中文配文不原样发出。纯文字转发、背景图预览、跨容器英文配文应能核验发送 |
| 图片含中文字、中文文件名、拖拽或粘贴图片 | 发送检查不对图片做 OCR。核对网站是否另生成配文或表单字段，空配文仍须宿主核验 |
| 语音和媒体按钮 | 独立语音保留已核对的英文草稿，含汉字或模型冲突时拦截。Send GIF 不抢普通文本发送 |
| Signal 桌面端 | 测左右会话冲突、无文字 SVG、编辑确认、背景图和 role=img 附件。Quill 缓存和 find 返回不同文本时拦截，即使 DOM 为空 |
| Snapchat 无按钮回车 | 最终确认后再核对 React 内容。其他站点不能因找不到按钮自行改用回车 |

## 验证入口与范围

- 单测见 [send-gate.cjs](send-gate.cjs) 和 [adapters.cjs](adapters.cjs)。浏览器事件见 [多站点](e2e/sites-send-safety.cjs)、[WhatsApp](e2e/wa-send-safety.cjs)、[Signal 桌面端](e2e/signal-desktop.cjs)、[修改译文](e2e/edited-draft.cjs) 和 [快捷键](e2e/draft-shortcut.cjs)。
- Signal 网页桥从 installer/Prepare-SignalBridge.ps1 追到 tools/send-safety.cjs、tools/translation-priority.cjs 和 src/SignalBridge/BridgeSendApi.cs。验证中文附件说明以 caption 任务进入翻译队列，再核对实际提交值。不能用桌面端通过代替网页桥检查。
- 录音转写和语音发送分开验证。[录音面板](e2e/listen-pane.cjs) 模拟宿主响应，不能证明真实系统采音或识别效果。
- 此表是预期行为。E2E 使用构建产物和页面夹具，不证明线上所有 DOM 版本、真实上传或最终捕获之后页面同步改写模型的行为。
