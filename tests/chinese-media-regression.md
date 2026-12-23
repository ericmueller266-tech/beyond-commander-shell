# 中文发送与媒体回归

## 从哪里开始

- 站点输入框和会话标识看 `frontend/adapters/`。手动发送、译文及最终核验看 `frontend/core/send-events.js` 和 `frontend/core/send-gate.js`。宿主核验见 `src/Core/Core.R2_Inject.cs`。
- Signal 桌面端还要核对 `frontend/inject/signal-desktop-guard.js`，网页桥核对 `tools/send-safety.cjs`。网页桥依赖由安装脚本准备。
- `payload/resources/app/patch/` 是生成目录。修改源码后用 `node tools/build-patch-bundle.cjs payload/resources/app/patch` 生成测试包。在临时工作区操作，避免覆盖在用的文件。

## 发送保护开启时

| 场景 | 预期 | 可复查的测试 |
|---|---|---|
| 普通英文、平台表情、英文加表情 | 已核实当前聊天和正文的手动发送不因缺少输入事件而弹窗 | signal-desktop.cjs、sites-send-safety.cjs |
| 中文原文、输入法选字、编辑器模型残留中文 | 不得误发原文，输入法选字不触发发送 | wa-send-safety.cjs、sites-send-safety.cjs、signal-desktop.cjs |
| 切回原会话，找不到输入记录 | 只对能重新核实的手动纯外语草稿静默恢复，引用和附件不可沿用该路径 | wa-send-safety.cjs、signal-translation-panels.cjs |
| 媒体带说明文字 | 核验实际待发说明。不能用纯图片逻辑绕过中文保护。收件人无法确认时停止 | wa-send-safety.cjs、sites-send-safety.cjs |
| 引用、收件人或正文在核验期间变化 | 旧许可失效，检查最终实际发送事件 | wa-send-safety.cjs、signal-translation-panels.cjs |
| 登录、验证码、搜索和联系人资料 | 正常输入，旁边的聊天发送框仍有保护 | wa-login-guard.cjs |

表中脚本位于 `tests/e2e/`。普通网页和 Signal 桌面端按 `build.yml` 里的参数传入构建目录，Signal 网页桥使用准备后的网页桥目录。

中文发送保护不对图片像素做 OCR。截屏工具只把图片交给附件区，发送前仍需检查图片内容。真实网站改版、文件拖入和系统粘贴行为需要另行实测，不能从编辑器回归推断所有媒体都能发送。
