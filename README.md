# 出海指挥舱 · C# 版外壳

指挥舱外壳从 Electron 改用 C# / .NET 8（WinForms + WebView2）重写。**只重写外壳**：
界面（`resources\app\ui`）、翻译补丁（`resources\app\patch`）、Signal 网页桥（`Signal-web`）原样沿用，一个字不改。

## 现在的状态

- Electron 版 `main.js`（5731 行）和它用到的模块已经**全部搬完**，在 GitHub Actions（Windows）上**编译通过**。
- **还没在真机上跑过**：接下来照着日志一项一项调。
- 设置 → 版本 里显示 `R67 C#版`，一眼能分清现在开的是哪个版本。

## 怎么用（直接顶替旧版）

编译出来的文件就叫 `出海指挥舱.exe`，图标、名字都和旧版一样，换上就能用，桌面快捷方式不用改。

1. 先退出旧版。
2. 在指挥舱文件夹里，把旧的 `出海指挥舱.exe` 改名成 `出海指挥舱-旧版.exe`（留着备用）。
3. 把新的 `出海指挥舱.exe` 放进同一个文件夹（这一层里有 `resources\app\ui`）。
4. 照常双击打开。设置、分身、客户跟进、备份、锁屏 PIN 都是同一份。
5. 想回旧版：删掉新的 `出海指挥舱.exe`，把 `出海指挥舱-旧版.exe` 改回原名。
6. 出了问题：设置 → 导出诊断包，或者直接把文件夹里的 `commander.log` 发过来。

两个版本不能同时开（会抢同一份设置和浏览器资料）：新版发现同一个文件夹里还有别的指挥舱在跑，会提示后退出。

需要：Windows 10 / 11 64 位；微软 Edge WebView2 运行库（Windows 11 自带，Windows 10 一般也装了；没有的话启动时会提示）。

## 拿到 exe

推上来后 GitHub Actions 会在 Windows 上自动编译出**自带运行时的单文件 exe**（目标机器不用装 .NET）：
仓库 **Actions → 最近一次 build → Artifacts → `出海指挥舱-新版`**（里面是 `出海指挥舱.exe` 和一份说明）。

装了 .NET 8 SDK 的 Windows 上也可以自己编：

```
dotnet publish BeyondShell.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o publish
```

## 代码怎么对照

`main.js` 搬成 `static partial class Core`（`src\Core\Core.*.cs`），函数名、变量名照原样（camelCase），方便逐段对照；
各模块搬到 `src\Modules`。逐段对照表见 [PORTING.md](PORTING.md)。
