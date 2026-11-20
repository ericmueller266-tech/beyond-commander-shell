# 搬运对照（main.js → C#）

参照：Electron 版 `resources/app/main.js`（5731 行）及同目录模块。状态：**全部搬完，编译通过；真机未测**。

## 做法
- 界面：原样沿用 `resources/app/ui`（WebView2 显示，虚拟主机 `https://beyond.ui/`），`src/Host/Bridge.cs` 注入 `window.bt`（照 preload.js 一条一条对上）。
- 后台：main.js 整个搬成 `static partial class Core`（`src/Core/Core.*.cs`），函数名 / 变量名照原样（camelCase）。
- 单线程：所有逻辑跑在界面线程（`Js.SetTimeout` / `await` 都回界面线程），照 Node 事件循环；状态不用加锁。
- `Tab` 类同时当 tabs[] 和 pending[] 的对象（`src/Core/Tab.cs`），JS 随手挂的字段都列在里面。
- 64 位：只编 win-x64，窗口样式用 `GetWindowLongPtrW` / `SetWindowLongPtrW`（`win32` 这个名字是照 main.js 留的，指 Windows API）。
- 嵌入：浏览器是指挥舱的子窗口；点进网页打字时“抬起”成归属指挥舱的独立窗口（R59，输入法），切走 / 拖动时放回。

## main.js 行号 → 文件
| main.js | 内容 | C# |
|---|---|---|
| 1–330 | 配置 / 日志 / 小工具 | Core.A_Base.cs, Config.cs, Log.cs, Paths.cs, Js.cs |
| 330–496 | win32 对象 | Core.B_Win32.cs, Native.cs |
| 496–800 | 引擎 / ADS 接口 / 混元 / Signal 状态 | Core.C_Engines.cs |
| 798–1404 | 自己的顶栏、CRM 同步 | Core.D_Nav.cs, Core.D2_Crm.cs |
| 1398–1479 | Signal 同步 / 自动启动 / refreshEngines | Core.E_Signal.cs |
| 1480–2000 | snapshot / 摆放 / 输入法唤醒 | Core.F1_Tabs.cs |
| 2001–2440 | 激活 / 停放 / layout / select / closeTab | Core.F2_Layout.cs |
| 2438–2640 | Chrome 分身（私有管道 + 补丁） | Core.G_Chrome.cs, Cdp.cs |
| 2641–3122 | ADS 环境 / 未读 / 编辑器 / restoreSession | Core.H_Ads.cs |
| 3123–3300 | 标题栏颜色 / 裁顶栏 | Core.I_Caption.cs |
| 3298–3522 | 进程列表 / ADS 随启随关 | Core.J_AdsProc.cs |
| 3523–3840 | 轮询 / 焦点跟踪 / 拖动保护 | Core.K_Poll.cs, Modules/DragGuard.cs |
| 3840–3972 | 主窗口 / 退出收尾 | Core.L_Window.cs, Host/MainForm.cs |
| 3973–4160 | 界面请求（第一批） | Core.M_Ipc.cs |
| 4157–4254 | 体检 | Core.N_Health.cs |
| 4254–4406 | 输入法抬起（R59） | Core.O_Lift.cs |
| 4406–4520 | 省电 / 冻结 / 翻译体检 | Core.P_Res.cs |
| 4508–4656 | 分组 / 侧栏 / 图标 / ADS 比特请求 | Core.Q_Ipc2.cs |
| 4656–5180 | 主题（遮罩、浏览器顶栏换深浅色） | Core.R_Theme.cs |
| 5181–5347 | 更新 / 撤销 / 诊断 / 备份 / 导入导出 / 资料页 | Core.S_Maint.cs |
| 5348–5402 | 右键菜单小窗口 | Core.T_Menu.cs |
| 5406–5638 | 比特浏览器 | Core.U_Bit.cs |
| 5640–5731 | 托盘 / 启动 | Core.V_Main.cs |

## 模块 → 文件
- app-lock.js（含 scrypt）→ Modules/AppLock.cs
- background-saver.js → Modules/BackgroundSaver.cs
- bit-browser.js → Modules/BitBrowser.cs
- maintenance.js → Modules/Maintenance.cs
- patch-health.js → Modules/PatchMonitor.cs
- theme-coordinator.js → Modules/ThemeCoordinator.cs；theme-curtain.js → Core.R_Theme.cs 里的 ThemeCurtain
- workspace-tray.js → Modules/WorkspaceTray.cs
- window-group.js → Modules/WindowGroup.cs
- lock-browser-drag.ps1 → Modules/DragGuard.cs（改在指挥舱进程里跑，不再起 PowerShell）
- launch-hidden.ps1 → Core.J_AdsProc.cs 里的 HiddenLaunch（直接 CreateProcessW）
- chrome-profiles.js、device-guard.cjs、task-limiter.js、bounded-map.js、sidebar-order.js → Modules/Small.cs
- pinned-tabs.js、idle-config-save.js → Config.cs；health.js → Log.cs
- menu-preload.js → Core.T_Menu.cs 里注入的 menuApi

## 和 Electron 版不一样的地方（有意的）
- 直接顶替旧版：发出去的文件名就是 `出海指挥舱.exe`（图标、任务管理器里的名字也一样）。
- 两个版本在同一个文件夹里不能同时开：新版发现同一个文件夹里还有别的指挥舱在跑，会提示后退出。
- 重新打开（装更新、恢复备份、改显示模式）时，新开的那个先等上一个退干净（照 app.relaunch）。
- 设置 → 版本显示 `R67 C#版`；诊断包的 版本.json 多一项 `shell`。
- 右键菜单小窗口不能真透明：四周阴影的位置用窗口区域裁掉，只留圆角菜单。
- 界面的 WebView2 关掉了后台降速（照 Electron 的 backgroundThrottling:false），菜单藏着时也能马上弹出来。
