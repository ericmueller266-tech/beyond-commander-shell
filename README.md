# 出海指挥舱 · C# 版外壳

指挥舱外壳从 Electron 改用 C# / .NET 8（WinForms + WebView2）重写。**只重写外壳**：
界面（`resources\app\ui`）、翻译补丁（`resources\app\patch`）、Signal 网页桥（`Signal-web`）原样沿用，一个字不改。

## 现在的状态

- Electron 版 `main.js`（5731 行）和它用到的模块已经**全部搬完**，在 GitHub Actions（Windows）上**编译通过**。
- **还没在真机上跑过**：接下来照着日志一项一项调。
- 设置 → 版本 里显示 `R67 C#版`，一眼能分清现在开的是哪个版本。

## Signal 网页桥

点击左下角或首页右上角的「Signal 在线」直接进入账号管理。新账号点「添加账号并扫码」，用手机关联；已有账号点「打开聊天」，系统会按需启动。每个运行账号有独立的网页桥托盘图标，右下角编号和账号卡片一致，悬停查看备注，单击进入对应聊天。官方 Signal 的托盘图标可能同时显示。首次使用可在控制面板查看「Signal 使用引导」。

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

