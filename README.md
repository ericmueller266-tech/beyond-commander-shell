# 出海指挥舱

出海指挥舱是一个 Windows 桌面程序，可以在同一窗口里管理多个聊天账号、翻译消息和跟进客户。

**[下载 Windows 64 位正式版](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/latest/download/BeyondCommander-Setup.exe)**　[最新版本与更新说明](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/latest)　[安装与使用指南](https://github.com/ericmueller266-tech/beyond-commander-releases#readme)　[SHA-256 校验文件](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/latest/download/installer-sha256.txt)

## 支持的账号和窗口

- Chrome 分身、AdsPower 和比特浏览器的窗口可嵌入指挥舱，随主窗口移动和缩放。点击左侧账号即可切换。在「添加窗口」点击网站图标，会新建 Chrome 分身并打开网站。需要代理或指纹隔离时，先在 AdsPower 或比特浏览器配置，再添加对应环境。
- 在「添加窗口 → Chrome 分身 → 批量编号」填写前缀、起始编号和数量。以「售后」和「007」开头，输入 3 可预览售后-007 到售后-009。一次最多新建 100 个空白分身，可以放入已有分组。重名会跳过，创建后按需打开。
- 接入的聊天网页包括 WhatsApp Web、Messenger、Facebook、Instagram、Google Voice、TextNow、Snapchat、POF、Telegram Web 和 Badoo。部分站点的小窗无法核实发送内容，需要打开完整私信页。
- Telegram Web 默认打开 K 版，也支持 A 版。两个版本均支持普通聊天、附件配文和编辑消息，暂未接入客户跟进和图片草稿工具。
- Signal 可使用桌面端，也可通过本机网页桥在浏览器中聊天。网页桥需要对应账号的 Signal 桌面端保持运行。「信号网页端」可选择已有账号，也可新建并扫码关联。

## 翻译和发送

普通模式下，聊天网站和 Signal 桌面端使用安全框，Signal 网页端通过自己的输入区处理草稿。请先看翻译侧栏顶部的目标语言。检测到保护未就绪时，已识别的聊天输入会暂停，恢复后可继续打字。登录、搜索和普通确认弹窗仍可操作。

1. 输入中文后，默认按 Enter 翻译，核对后再按 Enter 或点击发送。Shift+Enter 换行。纯外语和表情通过发送检查后可以直接发送。
2. 翻译后可改词或加表情。向英文译文追加中文后，再按 Enter 会重新翻译。普通聊天发送时可继续输入下一条。安全框里的 @ 只作为文字发送，不会提醒成员。
3. 发送以安全框里的本条内容为准。普通聊天会先清理网页旧稿，空安全框按 Enter 不会发出底层旧文字。会话、引用、附件或实际正文无法核对时会暂停提交。若提示发送结果未知，先查聊天记录再重试，避免重复发送。

### 草稿、配文和编辑

- 同一页面切换聊天时，安全框会为最近 100 个可识别会话暂存文字。刷新、退出或更换窗口前请另存重要草稿。
- WhatsApp 支持图片、多图和 GIF 配文及消息编辑。Signal 桌面端支持附图后继续输入，GIF 弹窗配文和聊天草稿分开保留。其他网站支持的预览和编辑弹窗因页面版本而异。
- 配文只核对文字输入区，不检查图片中的文字。网站改版或保护没有加载时可能识别不到新入口，遇到输入区异常请暂停发送。

### 语言与发送模式

- 选择「回车翻译并直接发送」时，翻译和核验通过后可直接发送。需要再次确认的模式仍按提示确认。快捷键模式用指定键翻译，核对后按 Enter 或点击发送。纯外语可直接按 Enter 发送，未翻译的中文按 Enter 不会发出。
- 要发送中文，请先把发送目标语言切换为中文。日语和粤语的汉字例外只适用于符合条件且未经改动的译文。
- 设为**绿色模式**的浏览器窗口和 Signal 桌面端停用翻译与发送保护。切换浏览器模式前请保存草稿，切换后按提示刷新已打开的网页。

## 其他功能

- 可以自动翻译消息气泡，按需选择微软、谷歌、本机离线模型或自行配置的 AI 通道。用「修正并记住」保存常用译法。
- 聊天侧栏的「谷歌」会打开谷歌翻译官网小窗。指挥舱内的账号共用这一个小窗，切换会话时保留小窗内容和位置。聊天内容不会自动填入。再次点击「谷歌」或点击小窗右上角的 × 即可关闭。
- 在网页的客户跟进面板中，可按内容或日期筛选当前客户的记录。用空格组合关键词和月份，例如「报价 2026-03」。清除筛选后可以继续修改原记录。
- 在设置的「资料与备份」中选择「从备份恢复」，可先查看将恢复的资料类别和文件数。若备份文件不可读或格式异常，请改选其他备份。恢复前先保存草稿，操作会重启指挥舱。
- 客户跟进可记录备注、标签和跟进状态。Telegram Web、POF 和 Badoo 暂不提供客户跟进。能识别联系人时可点击备注复制全文。设置客户时区后，能确定日期和时刻的消息可显示客户当地时间。在支持的页面上，可以播放语音或视频后转写并翻译。
- 点击新消息通知切换到对应账号，右滑关闭。窗口顶栏时区与客户时区分开设置。支持自定义壁纸、主题、桌面快捷方式和桌宠。
- 可检查启动项、网络连接和远程控制软件并生成报告。

## 安装

在公开的下载仓库 [beyond-commander-releases](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/latest) 下载最新的 `BeyondCommander-Setup.exe`，双击安装。

- 需要 Windows 10 / 11 64 位，以及微软 Edge WebView2 运行库（Windows 11 自带，Windows 10 一般也有；没有的话启动时会提示）。
- 默认安装在 `%LOCALAPPDATA%\Programs\BeyondCommander`，可更改路径，无需管理员权限。
- 启动时会在本机校验授权。需要激活时，按窗口提示提供机器码，粘贴对应的授权码。
- 在「设置 → 版本与诊断」检查更新，也可以直接安装新版。卸载可使用开始菜单或 Windows 设置中的「应用」，请留意是否删除个人资料的提示。

## 异常退出和排查

主程序意外退出时，独立的守护进程会尝试关闭登记在册的 AdsPower、比特浏览器和 Chrome 分身，避免失去发送保护后误发。窗口在 6 秒内没有关闭时，守护进程会尝试结束对应的浏览器进程，未保存的草稿可能丢失。普通 Chrome 等其他登记窗口会尝试恢复为独立窗口。

请先重新打开指挥舱，再从里面打开对应账号。可以从设置导出诊断包，网页问题还可在翻译设置中导出错误日志和页面结构。分享前请检查文件中是否有个人信息。

## 开发和发布

主程序使用 C#、.NET 8、WinForms 和 WebView2。源码位于 `src/`，项目文件为 `BeyondShell.csproj`。在装有 .NET 8 SDK 的 Windows 上可单独编译主程序。

```powershell
dotnet build BeyondShell.csproj -c Release
```

完整构建由 `.github/workflows/build.yml` 执行。界面、网页补丁和发送保护由 `frontend/` 直接打包。工作流另从固定版本的 payload 准备 Signal 网页桥，运行 `tests/` 中的检查，并通过 `installer/` 下的 Inno Setup 脚本打包。

网页测试由 `.github/workflows/build.yml` 的 `e2e` 矩阵并行运行。工作台、翻译与 Signal、WhatsApp、其他网站、多页与构建产物回归五组都必须通过。新增测试时把命令加入对应分组，核对每组结果。复现步骤和测试范围见[发送与媒体回归](tests/chinese-media-regression.md)。

推送到 `main` 时，提交信息含 `[checks-only]` 只做检查，不正式发布。仅修改 Markdown 文件不会触发推送构建。正式发布前按 [AGENTS.md](AGENTS.md) 更新 [更新说明](tools/assets/update-notes.txt)，软件内提示和两处 GitHub 发布页共用这份内容。
