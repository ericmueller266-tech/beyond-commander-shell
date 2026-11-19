# 出海指挥舱 · C# 外壳（重写）

指挥舱外壳从 Electron 改用 C# / .NET（WinForms）重写。**只重写外壳**：翻译补丁（Chrome 扩展）和 Signal 网页桥（Node 程序）不动，照用。

## 当前进度：切片 R1 —— 多窗口骨架

- 左侧一列窗口；上面输入网址、「打开新窗口」可开多个；
- 点列表项切换（当前这个铺满右边，其它藏起来），点 × 关闭；
- 每个浏览器**自带的顶栏（标签页那条 + 最小化/关闭）自动藏掉**：量出它多高，把窗口上移那么多，顶栏推到可视区外被父窗口裁掉，只露网页——顶栏没了，也就没地方可拖；
- 跟着主窗口缩放。

这是指挥舱的核心操作形态。往上还要叠：自己的顶栏（后退/前进/地址/标签）、输入法、主题同步、后台省电、翻译补丁接入、Signal、授权。每一层单独编译、单独在真机上验。

R0（单窗口嵌入验证）已通过。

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
