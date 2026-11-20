# 出海指挥舱 · C# 版外壳

指挥舱外壳从 Electron 改用 C# / .NET 8（WinForms + WebView2）重写。**只重写外壳**：
界面（`resources\app\ui`）、翻译补丁（`resources\app\patch`）、Signal 网页桥（`Signal-web`）原样沿用，一个字不改。

## 现在的状态

- Electron 版 `main.js`（5731 行）和它用到的模块已经**全部搬完**，在 GitHub Actions（Windows）上**编译通过**。
- **还没在真机上跑过**：接下来照着日志一项一项调。
- 设置 → 版本 里显示 `R67 C#版`，一眼能分清现在开的是哪个版本。

## 安装包

仓库的 **Releases** 里有编好的安装包 `BeyondCommander-Setup.exe`（每次推到 main 自动编一次，最新的那个标着 Latest）。
里面是全部文件：主程序 `出海指挥舱.exe`、界面、翻译补丁、Signal 网页桥。

- 默认装到 `C:\BeyondCommander`，可以自己选位置；不要管理员权限。
- 电脑上已经装过指挥舱的，会自动找到原来的文件夹（正在运行的、桌面 / 开始菜单快捷方式指向的）：装在原地会保留设置、分身、客户跟进，只换程序；旧版主程序改名成 `出海指挥舱-旧版.exe` 留作备用。
- 装好后桌面和开始菜单都有“出海指挥舱”快捷方式。
- 同一个文件夹里不能同时开两个指挥舱（会抢同一份设置和浏览器资料）：新版发现另一个在跑会提示后退出。
- 出了问题：设置 → 导出诊断包，或者把安装文件夹里的 `commander.log` 发过来。

需要：Windows 10 / 11 64 位；微软 Edge WebView2 运行库（Windows 11 自带，Windows 10 一般也装了；没有的话启动时会提示）。

## 怎么编出来的

- `main` 分支：源代码。`BeyondShell.csproj` 是主程序，`installer/` 是安装程序（.NET Framework 4.7.2，Windows 自带）。
- `payload` 分支：装进安装包的现成文件（界面、翻译补丁、Signal 网页桥），不含任何用户数据。
- `.github/workflows/build.yml`：在 Windows 上编主程序（自带运行时的单文件 exe）和安装程序，把 payload 和主程序打成 zip 拼在安装程序后面，发到 Releases。

装了 .NET 8 SDK 的 Windows 上也可以只编主程序：

```
dotnet publish BeyondShell.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o publish
```

## 代码怎么对照

`main.js` 搬成 `static partial class Core`（`src\Core\Core.*.cs`），函数名、变量名照原样（camelCase），方便逐段对照；
各模块搬到 `src\Modules`。逐段对照表见 [PORTING.md](PORTING.md)。
