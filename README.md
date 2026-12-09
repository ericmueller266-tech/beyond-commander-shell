# 出海指挥舱

一个窗口管理多个出海聊天账号的 Windows 桌面程序。把谷歌 Chrome 分身、AdsPower、比特浏览器的窗口直接嵌进指挥舱，
在聊天网页里加上翻译、发送前检查、客户跟进等功能。

## 能做什么

- **多账号集中管理**：左侧列出所有账号，一键切换；支持谷歌 Chrome 分身、AdsPower、比特浏览器环境，浏览器窗口直接嵌在指挥舱里，跟着移动、缩放。
- **接入的网站**：WhatsApp、Messenger、Facebook、Instagram、Google Voice、TextNow、Snapchat、POF，以及 Signal（本机网页桥，账号不托管到别人的服务器）。
- **翻译**
  - 气泡翻译：对方发来的外文自动翻成中文显示在气泡下面。
  - 输入框翻译：打中文，按回车翻成外文写进输入框，核对后再发。
  - 通道可选：微软、谷歌免费通道，本机离线的腾讯混元（Hy-MT2，8 位模型），或填自己的 AI API 密钥（想要更好的翻译效果，推荐用 AI）。
  - 翻错了可以「修正并记住」，以后同样的话按你改的翻。
- **发送前检查**：输入框里还有中文、译文没核对时拦下来，防止把中文误发给外国客户。
- **客户跟进**：给联系人记备注、标签、跟进状态，按手机号认人，换设备、换名字也对得上。
- **语音 / 视频转写**：WhatsApp 等网站的语音和视频可以转成文字再翻译（先播放一下让它加载，再点「转写」）。
- **统一通知**：各网页的新消息由指挥舱在右下角弹出，点一下跳到对应的账号窗口。
- **顶栏时间**：每个浏览器可以单独设置显示哪个时区，点开看其他时区。
- **个性化**：壁纸、浅色 / 深色主题、自定义桌面快捷方式的图标和名字，桌宠。
- **电脑排查**：一键检查启动项、外网连接、远程控制软件等，生成报告。

## 安装

在公开的下载仓库 [beyond-commander-releases](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/latest) 下载最新的 `BeyondCommander-Setup.exe`，双击安装。

- 需要 Windows 10 / 11 64 位，以及微软 Edge WebView2 运行库（Windows 11 自带，Windows 10 一般也有；没有的话启动时会提示）。
- 默认装到 `%LOCALAPPDATA%\Programs\BeyondCommander`，可以改；不需要管理员权限。
- 第一次打开需要授权：把激活页上的机器码发给卖家，拿到授权码粘贴进去。
- 升级：直接装新版，会装回原来的位置，设置、分身、客户跟进都保留。
- 卸载：开始菜单「卸载出海指挥舱」，或 Windows 设置 → 应用。你的资料（设置、分身、客户跟进、备份、日志）默认保留，问过你才删。
- 程序没有数字签名，第一次运行时 Windows 或杀毒软件可能提醒「未知发布者」，选择「仍要运行」或把安装目录加进信任区即可。

## 使用小提示

- 任务管理器里会看到两个「出海指挥舱」：一个是主程序，另一个是守护小进程。指挥舱万一意外退出，它会把嵌进来的浏览器恢复成普通窗口，不会留下拖不动、关不掉的窗口。
- 遇到问题：设置 → 导出诊断包；网页上的问题可以在翻译设置里点「导出错误日志」「导出页面结构」，把文件发给客服。

## 开发

- `main` 分支：源代码。主程序是 C# / .NET 8（WinForms + WebView2），`BeyondShell.csproj`；源码在 `src/`。
- `payload` 分支：装进安装包的界面、网页补丁和 Signal 网页桥；构建时由 `tools/` 下的脚本在它上面做修改。
- `installer/`：Inno Setup 6 安装程序脚本和安装、升级时用的辅助脚本。
- `tests/`：单元测试和界面 / 网页测试。
- `.github/workflows/build.yml`：在 GitHub Actions 上编译主程序、跑全部测试、打安装包；合并到 `main` 后自动发布到 Releases。

装了 .NET 8 SDK 的 Windows 上可以只编主程序：

```
dotnet publish BeyondShell.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:PublishReadyToRun=true -o publish
```
