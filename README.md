# 出海指挥舱 · C# 外壳（重写）

指挥舱外壳从 Electron 改用 C# / .NET（WinForms）重写。**只重写外壳**：翻译补丁（Chrome 扩展）和 Signal 网页桥（Node 程序）不动，照用。

## 当前进度：切片 R0 —— 验证嵌窗口

这一片只做一件事，验证整条路走不走得通：

- 一个带左侧栏的窗口；
- 点「打开并嵌入 Chrome 窗口」，启动一个真实的 Chrome，用 Win32 `SetParent` 把它嵌进右边，去掉它的标题栏/边框，并跟着主窗口缩放。

嵌窗口是整件事的命门。这一片能成，才往上加（多窗口、侧栏切换、输入法、主题、后台省电……）。

## 怎么拿到可运行的 exe

推上来后，GitHub Actions 会在 Windows 上自动编译，产出一个**自带运行时的单文件 exe**（目标机器不用装 .NET）。在仓库的 **Actions → 最近一次 build → Artifacts → `BeyondShell-exe`** 下载。

## 本地自己编译（可选）

装了 .NET 8 SDK 的 Windows 上：

```
dotnet publish BeyondShell.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o publish
```

exe 在 `publish\BeyondShell.exe`。

## 说明

- 文件名、路径都用纯英文（避免中文用户名/文件夹导致的问题）；窗口标题是中文。
- 这是预览切片，不是指挥舱本体，没有翻译、Signal、授权等功能。
