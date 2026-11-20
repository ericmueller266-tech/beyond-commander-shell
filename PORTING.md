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
- lock-browser-drag.ps1 → Modules/DragGuard.cs（不再起 PowerShell：在守护小进程里跑，见下面）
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
- 守护小进程（`src/Guard.cs`）：同一个 exe 带 `--guard <进程号> <窗口>` 启动。全局鼠标 / 键盘钩子在它里面跑（和 Electron 版一样是单独的进程，指挥舱忙或在做内存回收都拖不慢整台电脑的鼠标）；
  指挥舱每半秒把嵌进来的浏览器窗口“原来的样式 / 位置”发给它。指挥舱不是正常退出的（崩溃、被结束、卡死后被关掉），它把还在的窗口恢复成普通的带标题栏的窗口（正在看的照常显示、其余最小化到任务栏），结果写进 commander.log（`guard:` 开头）。
- 后台线程的异常让指挥舱退出之前，先把嵌着的浏览器放回桌面（子窗口会跟着指挥舱一起被销毁，守护进程来不及救），日志先同步写盘（`fatal` 开头）。
- 退出时（45 秒没关完就直接退的那种）还没关掉的浏览器：放回桌面，不再跟着指挥舱一起被销毁。
- 程序目录里的 `commander.running`：开着时存在、正常退出删掉。下次打开还在 = 上次没正常退出：日志记 `previous run ended unexpectedly`，并从 Windows“应用程序”事件日志里把上次的崩溃 / 卡死记录抄进来（`previous run crash record` 开头，.NET 异常带完整调用栈）。
- 最小化 / 最大化 / 还原（任务栏、Win 键、自己的按钮都算）：变之前先把浮起来的浏览器收回指挥舱里面，跟着一起动；最小化时不再把正在看的浏览器藏掉，还原时马上就在；“还原”回到最小化前的样子（之前最大化就还是最大化）。
- 本机调试端口的 WebSocket 不走系统代理（照 Node 的 ws）；走系统代理的下载放到后台线程发起（代理探测不卡界面）。
- 指挥舱显示着时计时器精度 1 毫秒（照 Chromium 在前台的做法），最小化 / 收到托盘时还给系统。
- 浮起来的浏览器（R59）也接着量原生顶栏多高（Electron 版只有子窗口量）：第一次显示没量出来时，以前原生标签栏 / 地址栏会一直露在指挥舱自己的顶栏下面。
- 显示方式：默认和 Electron 版一样（用显卡、走 DirectComposition 直接合成）；设置里的“兼容显示模式”完全不用显卡。
  程序目录放一个 `display-nodcomp.on`：用显卡但不走直接合成（`--disable-direct-composition`，外面 Electron / WebView2 程序“其余窗口闪黑”的常见解法），留着在会黑的电脑上对照试。
  build-19、20 曾把它当默认，装上后用户反映变卡，build-21 改回。日志 `display` 一行写着用的哪种。
- 编译：ReadyToRun（预先编成机器码，第一次用某个功能不再现场编译）、调试信息编进 exe（报错带行号）、垃圾回收尽量不停界面线程、正则缓存 256。

## C# 和 Electron / Node 语义不一样、搬的时候容易埋下的坑（已逐类排查）
- WinForms 的窗口事件是**当场**发的（Electron 的 blur / focus 多是之后才到）：藏起正在用的菜单窗口时当场发 Deactivate，把这次的选择抢先填成“没选”（右键菜单点什么都没反应）。已改成先取结果再藏窗口。
- `TaskCompletionSource` 默认在 `TrySetResult` 里**当场**跑后续代码（JS 的 Promise 是之后才跑）：全部改成 `RunContinuationsAsynchronously`。
- `await Task.Delay(0)` 不会让出（JS 的 `await sleep(0)` 会）：`Js.Sleep(0)` 改成真的排到后面。
- 更一般的：C# 的 `await` 碰上**已经做完**的任务会当场接着往下走（JS 的 `await` / `.then` 一定排到之后）。
  - 会变成死循环套娃、栈溢出（0xC00000FD，进程当场没了、接不住）：第一次显示一个还没连上调试接口的 ADS 窗口时，
    `layout → topGate → Prime`，读顶栏当场返回 → `layout` → 再起一次 `Prime` …… 这就是“点 ADS 窗口指挥舱闪退”。已改成先让出、至少隔 0.1 秒。
  - 兜底：`layout / select / activate / updateCaption` 进来先看栈（`tooDeep`），快用完了就这次不做、16 毫秒后再做；`layout` 套到 6 层也一样。都会在日志里记 `stack deep` / `layout re-entered` 带调用链。
  - 会把“已经结束”的任务存起来：`x = Run()` 而 `Run` 的 finally 里 `x = null`，当场做完时 finally 比赋值早。
    AdsPower 启动（`ensureAdsReady`）先让出；后台写设置（`IdleConfigSaver.Flush`）只存还没做完的。
- WebView2 的网页窗口属于 msedgewebview2.exe，不是指挥舱进程：按进程号认“指挥舱自己的界面”全认错了（切窗口、输入法握手时不把键盘交给网页，被挤到界面上的焦点也不放回网页）。改成按“在界面控件下面”认（`isOwnUi`）。
- 界面一时没反应（RenderProcessUnresponsive）以前被当成崩溃整页重载：照 Electron 只记日志。
- `List.Sort` 不稳定（JS 的 sort 稳定）：挑 AdsPower 主窗口改用稳定排序。
- `StartsWith` / `EndsWith` 默认按文化比较（ICU，慢，个别字符会被忽略）：全部改成按字节比较（Ordinal），和 JS 一样。
- Node 的 fetch 默认跟随重定向：本机接口的 HttpClient 也跟随。
- `Clipboard.SetText` 在剪贴板被别的程序占着时会抛错（Electron 不会）：多试几次，失败只记日志。
- 已核对没问题的：边遍历边改集合（都先 ToList）、for 循环里的闭包、JsonNode 重复挂父节点（都 DeepClone）、相对路径、单文件发布取路径、后台线程碰界面、async void。
