# OCR 功能进度

## 已实现
- C# `OcrService`：Windows 本地 OCR，监听 `127.0.0.1:7791`。
- 仅接受本机扩展 Origin、`POST /ocr`、`X-Beyond-Ocr: 1`。
- 支持 PNG/JPEG/WebP/BMP/GIF，单图最大 25 MB，结果最多 20,000 字。
- 图片不上传、不写日志、不自动扫描、不自动拦截发送。
- payload 媒体预览增加“识别图片文字”。
- OCR 结果可复制。
- OCR 结果可插入当前聊天输入框；插入后仍经过中文发送守卫。
- 视频、音频和普通图片发送路径不因 OCR 改变。

## Git 同步
- payload 分支提交：`58a9e76 fix: wire OCR text insertion into chat editor`
- 主 C# 分支待提交：更新 workflow 固定 payload SHA 到 `58a9e763d8d6a56d6de60805228a7a64cb247e29`，包含 C# OCR 服务和生命周期接入。
- 旧版目录 `D:\BeyondCommander` 未触碰。

## 尚未完成/待验证
- GitHub Actions 云端编译、安装包和 Windows OCR 语言包验证。
- 真实 WhatsApp/Messenger/Instagram/Signal 图片预览、复制、插入测试。
- Windows 机器未安装中文 OCR 语言包时的错误提示已实现，但需动态验证。
