# 出海指挥舱 · C# 版外壳

指挥舱外壳从 Electron 改用 C# / .NET 8（WinForms + WebView2）重写。**只重写外壳**：
界面（`resources\app\ui`）、翻译补丁（`resources\app\patch`）、Signal 网页桥（`Signal-web`）原样沿用，一个字不改。

## 现在的状态

- Electron 版 `main.js`（5731 行）和它用到的模块已经**全部搬完**，在 GitHub Actions（Windows）上**编译通过**。
- **还没在真机上跑过**：接下来照着日志一项一项调。
- 设置 → 版本 里显示 `R67 C#版`，一眼能分清现在开的是哪个版本。

## 本地 Signal 的翻译设置

在指挥舱点「添加窗口 → 添加 Signal」，关联手机后打开聊天。右侧竖栏提供以下操作。

- **翻译**。收到文字后，译文显示在消息下方。输入中文时，默认第一次回车把译文填进输入框，可核对或恢复原文，第二次回车发送。也可以选择翻译后直接发送，或发送前再确认。
- **聊天语言**。在「翻译 → 当前聊天的发送语言」为联系人单独选语言。「沿用默认语言」使用账号的默认设置。
- **API**。可分别为输入翻译、消息翻译、中文回翻和智能回复保存通道。AI 通道可设置本用途的补充提示词。免费通道默认支持边打边译，付费预览需要手动开启。
- **智能回复**。在收到的文字下点「智能回复」，选择建议填入空草稿，确认内容后再发送。可单独调整生成建议时参考的前文条数。
- **外观**。可设置对照译文的字体、字号和颜色。术语、修订和常用回复可在原生侧栏与消息下方管理。

## 安装包

仓库的 **Releases** 里有编好的安装包 `BeyondCommander-Setup.exe`（每次推到 main 自动编一次，最新的那个标着 Latest）。
标准的 Windows 安装程序（Inno Setup）：向导、卸载程序、登记到“应用和功能”，里面是全部文件（主程序、界面、翻译补丁、Signal 网页桥）。

- 默认装到 `%LOCALAPPDATA%\Programs\BeyondCommander`（通常为 `C:\Users\你的用户名\AppData\Local\Programs\BeyondCommander`），可以改；不要管理员权限。
- 电脑上原来装过指挥舱的（旧版不是用安装包装的），会通过桌面 / 开始菜单的快捷方式找到原来的文件夹，默认装在原地：保留设置、分身、客户跟进，只换程序；旧版主程序改名成 `出海指挥舱-旧版.exe` 留作备用。
- 用这个安装包装过以后再装新版：自动装回原来的位置。
- 指挥舱开着时，安装 / 卸载会先请你关掉它（照“只开一个”用的同一个名字认）。
- 卸载：开始菜单“卸载出海指挥舱”或 Windows 设置 → 应用。程序文件照常删；你的资料（设置、分身、客户跟进、备份、日志）默认留着，问过你才删，而且只删指挥舱自己的那几样。
- 同一个文件夹里不能同时开两个指挥舱（会抢同一份设置和浏览器资料）：新版发现另一个在跑会提示后退出。
- 出了问题：设置 → 导出诊断包，或者把安装文件夹里的 `commander.log` 发过来。
- 任务管理器里会看到两个“出海指挥舱”：一个是主程序，另一个是**守护小进程**（同一个 exe 带 `--guard` 启动）。它跑全局鼠标钩子（浏览器标题栏拖动联动），
  并守着嵌进来的浏览器窗口：指挥舱万一崩溃 / 被结束，它把浏览器恢复成普通的带标题栏的窗口，不会留下没顶栏、拖不动的浏览器。
- 上次没正常退出的话，下次打开会在 `commander.log` 里记下，并把 Windows 事件日志里上次的崩溃 / 卡死原因抄进来（`previous run crash record`）。

需要：Windows 10 / 11 64 位；微软 Edge WebView2 运行库（Windows 11 自带，Windows 10 一般也装了；没有的话启动时会提示）。

## 怎么编出来的

- `main` 分支：源代码。`BeyondShell.csproj` 是主程序；`installer/BeyondCommander.iss` 是安装程序脚本（Inno Setup 6），`installer/lang/` 是中文界面的备用文字。
- `migration/full-stability-installer`：迁移验收分支；推送后同样触发 GitHub Actions 构建，安装包发布到 Releases。
- `payload` 分支：装进安装包的现成文件（界面、翻译补丁、Signal 网页桥），不含任何用户数据。
- `.github/workflows/build.yml`：在 Windows 上编主程序（自带运行时的单文件 exe），和 payload 一起交给 Inno Setup 打成安装包，发到 Releases。

装了 .NET 8 SDK 的 Windows 上也可以只编主程序：

```
dotnet publish BeyondShell.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:PublishReadyToRun=true -o publish
```

## 代码怎么对照

`main.js` 搬成 `static partial class Core`（`src\Core\Core.*.cs`），函数名、变量名照原样（camelCase），方便逐段对照；
各模块搬到 `src\Modules`。逐段对照表见 [PORTING.md](PORTING.md)。
