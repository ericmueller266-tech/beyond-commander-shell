# 搬运进度（main.js → C#）

参照：`ws8/Beyond-workspace/resources/app/main.js`（5731 行）及同目录模块。

## 做法
- 界面：原样沿用 `resources/app/ui`（WebView2 显示），`src/Host/Bridge.cs` 注入 `window.bt`（照 preload.js）。
- 后台：main.js 整个搬成 `static partial class Core`（`src/Core/Core.*.cs`），函数名 / 变量名照原样（camelCase），方便对照。
- 单线程：所有逻辑跑在界面线程（`Js.SetTimeout` / `await` 都回界面线程），照 Node 事件循环。
- `Tab` 类同时当 tabs[] 和 pending[] 的对象（`src/Core/Tab.cs`），JS 随手挂的字段都列在里面。
- 64 位：只编 win-x64，窗口样式用 `GetWindowLongPtrW` / `SetWindowLongPtrW`。

## 已搬（main.js 行号 → 文件）
- 1–330 配置 / 日志 / 小工具 → Core.A_Base.cs, Config.cs, Log.cs, Paths.cs, Js.cs
- 330–496 win32 对象 → Core.B_Win32.cs, Native.cs
- 496–800 引擎 / ADS 接口 / 混元 / Signal 状态 → Core.C_Engines.cs
- 798–1404 自己的顶栏（nav） → Core.D_Nav.cs；CRM 同步 → Core.D2_Crm.cs
- 1398–1479 Signal 同步 / 自动启动 / refreshEngines → Core.E_Signal.cs
- 1480–2000 snapshot / 摆放 / 输入法唤醒 → Core.F1_Tabs.cs；window-group.js → Modules/WindowGroup.cs
- 2001–2440 激活 / 停放 / layout / select / addTab / closeTab → Core.F2_Layout.cs
- 2438–2640 Chrome 分身启动（私有管道 + 补丁） → Core.G_Chrome.cs, Cdp.cs（ChromeProc：lpReserved2 传 3/4 号管道）
- 模块：app-lock.js（含 scrypt）、chrome-profiles.js、pinned-tabs.js、sidebar-order.js、idle-config-save.js、task-limiter.js、bounded-map.js、device-guard.cjs、health.js

## 待搬
- 2641–3122 ADS 环境 / 停放 / 未读 / ADS 客户端 / 编辑器 / 删除 / restoreSession
- 3123–3300 标题栏颜色 / clip / capH
- 3298–3522 进程列表 / ADS 启动隐藏 / 退出
- 3523–3840 维护循环 / 焦点跟踪 / 捕获 / 拖动保护（lock-browser-drag.ps1）
- 3840–3972 createWindow / shutdown / finishExit
- 3973–4160 IPC 第一批；4157–4254 体检；4254–4406 输入法抬起；4406–4520 省电 / 冻结
- 4508–4656 分组 / 侧栏 / 图标 / ADS 比特 IPC；4656–5180 主题；5180–5350 更新 / 备份 / 诊断；5351–5408 菜单；5409–5640 比特；5641–5731 托盘 / 启动
- 模块：bit-browser.js、background-saver.js、maintenance.js、theme-coordinator.js、theme-curtain.js、patch-health.js、caption-pixel-reader.js、workspace-tray.js
