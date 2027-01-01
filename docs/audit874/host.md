# Build 874 宿主、持久化与安装审查

基线 `build-874`，首批宿主改动见 `ef4d5b6`，比特启动回执修复见 `4ab5bb5`。下表逐项列出实际读过的实现、联动入口和测试。范围为所列代码段，未列文件或未追到的调用方不能据此判定完成。静态审查不能代替 Windows、升级、E2E 或负载验证。修复版结果须以同一提交的云端任务为准。

## 已复现问题

| 编号与等级 | 触发条件、影响和根因 | 改动、永久断言及边界 |
| --- | --- | --- |
| HOST-1 P1 | 同一 Chrome 资料目录已有进程，新进程立即退出。旧的 `adoptRunningChrome` 仅凭 PID 登记无私有管道的分身，轮询能把它作为普通就绪窗口展示。宿主没有通道注入发送保护，也不能像 Ads、比特那样重连。证据仅确认错误接管，未模拟实际误发。 | 保护模式下拒绝接管并提示先保存草稿，既不结束旧进程也不刷新原页面。原本独立的普通 Chrome 启动分支保持不变。绿色模式接管前后复核开关和所属窗口。已接回且没有管道的绿色分身须先关闭再恢复保护。断言同时覆盖等待接入、已接入、全局设置、单窗口设置、无关窗口、失败回滚和关闭后重试。 |
| HOST-2 P2 | 配置可读但文件锁不允许改名。空闲写入先复制主文件覆盖旧备份，再尝试替换主文件。失败时主文件没变，上一版备份已被轮换。历史 794-D1 主写入已有防护，空闲路径绕过了它。 | 主路径改用 `File.Replace`。仅在平台不支持时分步提交，先保存已有备份再轮换，主文件替换失败时恢复备份。异步复制后复核代次。锁住主文件或备份，验证原两代内容、成功计数、重试和临时文件；同步和预复制两种回退分别验证。未发现当前配置丢失的证据。 |
| HOST-3 P2 | 通过浏览器快捷键、页面自身等入口关闭页面，绕过顶栏 `forgetNavTarget`。目标销毁通知只收回补丁修复状态，导航任务和固定页检查键保留至断开连接。 | 只在 `Target.targetDestroyed` 移除该连接的对应键。`Target.detachedFromTarget` 保留仍在使用的任务与冷却时间。合成 CDP 依次销毁 256 个目标，仅保留 1 个活目标并核对任务身份。计数结果不能外推为进程内存降幅或改善长期趋势。 |
| HOST-4 P2 | `Signal (１４)`、`Signal (٣١+)` 没有角标。Signal 后缀只接受 ASCII 数字，回退的通用规则只认前缀。属于漏报，无解析崩溃证据。 | 两条规则共用十进制数字读取函数。后缀仅接受 1 至 7 位数字和可选加号，通用前缀仍为 1 至 3 位。断言覆盖前后缀、七位、八位、其他尾文和电话排除。 |
| HOST-5 P2 | 比特本地接口响应 HTTP 200 和空 JSON 对象时，宿主将没有结果当成了明确拒绝，按降级参数连发 3 个打开请求。没有证据证明会开出三个窗口。 | 仅布尔 `success=false` 保留降级，其他未知回执停止重发并提示操作结果未确认。合成回环接口核对打开请求次数和候选窗口登记，覆盖成功、明确失败、空对象、空值、字符串和成功但无数据。 |
| HOST-6 P2 | 后台准备主题时暂时禁止窗口激活。若恰好关窗，主题回调只遍历剩余标签，已移除窗口的样式记录长期滞留。未量化占用或证明影响真实前台操作。 | `vanish` 和 `closeTab` 在移除标签时清理本窗口的记录。统一按原进程号、窗口存活状态和原样式恢复，原有的禁止激活属性不清除。真实隐藏 Win32 窗口覆盖已销毁、等待关闭和原本不能激活三种情况。 |

[原始宿主复现任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090925223/job/164402029361)记录 HOST-2 至 HOST-4。只留一个活目标时仍有 257 个导航任务和 257 个固定页检查键。[原始接管复现任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091053356/job/164402446235)记录 HOST-1 失败断言 `Protected Chrome accepted a window without an injection pipe`。使用复制到隔离输出目录的测试启动器、唯一资料目录参数及命名退出事件。没有使用真实账号、浏览器资料或发送消息。

[第一轮修复后宿主专项](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091302488/job/164403232763)通过。[比特原逻辑复现任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091680756/job/164404426807)中 `CheckBitOpenReceipt` 记录 `{} caused 3 open requests, expected 1`。该轮已包含首批其他宿主修复，`BitBrowser.post` 和 `openBitImpl` 仍为 874 的原始实现。

[主题释放原逻辑复现任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092017500/job/164405473260)记录 `Removed window retained its theme activation guard, gone=True`。该轮在前序修复之上运行，待测的主题样式和移除逻辑仍为原实现。此处断言中止后，排在后面的比特修复测试尚未执行，须以之后任务为准。

## 代码和契约复核

| 路径 | 审查段和依据 |
| --- | --- |
| `Program.cs`、`src/Core/Core.V_Main.cs`、`src/Core/Core.A_Base.cs` | 角色分派、`claimInstance`、启动和就绪、配置同步保存与空闲写入入口、剪贴板 IPC 的调用边界。 |
| `src/Js.cs`、`src/Cdp.cs`、`src/Native.cs` | 定时器、JSON 读写、CDP 请求编号和超时、连接失败、管道与 WebSocket 收发、Chrome 启停。Native 只查命令行读取路径。单消息上限不能限制排队消息总量。 |
| `src/Core/Core.G_Chrome.cs`、`src/Core/Core.K_Poll.cs`、`src/Core/Core.TabLifecycle.cs`、`src/Core/Core.F4_Hold.cs` | 打开、立即退出、按目录查 PID、候选窗口、轮询、就绪、持有和关闭。HOST-1 修复作用在无管道登记之前。 |
| `src/Core/Core.C_Engines.cs`、`src/Core/Core.H_Ads.cs`、`src/Core/Core.U_Bit.cs`、`src/Modules/BitBrowser.cs` | 引擎发现、Signal 探测并发与缓存、AdsPower 请求排队和进程选择、列表完整性、客户端隐藏、比特启动参数降级、登录提示与退出确认。比特响应格式按[官方本地服务指南](https://doc.bitbrowser.net/zh/api-jie-kou-wen-dang/ben-di-fu-wu-zhi-nan)核对，明确区分布尔成功和布尔失败。 |
| `src/Core/Core.M_Ipc.cs`、`src/Core/Core.GreenMode.cs`、`src/Core/Core.WorkspaceLifecycle.cs`、`src/Core/Core.W4_Release.cs` | `SaveGreenMode`、`setGreenMode`、`applyGreen`、创建、删除、会话恢复、释放和收回。原有受管窗口仍由原连接处理，绿色外部窗口不能伪报恢复成功。 |
| `src/Core/Core.D_Nav.cs`、`src/Core/Core.NavActions.cs`、`src/Core/Core.R_Theme.cs` | 前两个文件分别核对连接选择至 `navRead`、固定页恢复至 `forgetNavTarget`。复核主题监听、目标销毁、后台队列限流、前台取消、临时设置页关闭及验证。HOST-3 以目标为单位，未改注入顺序。 |
| `src/Core/Core.NavIcons.cs`、`src/Modules/NavIconCache.cs` | 复核图标请求的并发上限、CDP 流释放、图像嗅探、缓存 200 项上限和失败重试。 |
| `src/Core/Core.ThemePresentation.cs`、`src/Host/ThemeCurtain.cs`、`src/Modules/ThemeCoordinator.cs` | 主题事务、回执序号、手动切换与后台准备、超过时限时中止回调、遮罩激活与清理、前台交还和窗口关闭时的样式归还。 |
| `src/Core/Core.R2_Inject.cs`、`src/Core/Core.PatchHealth.cs`、`src/Core/Core.PatchMigration.cs`、`src/Core/Core.PatchDocuments.cs`、`src/Core/Core.PatchMessages.cs` | 页面泵、执行上下文更替、注入修复和退避、旧扩展迁移、页面识别以及消息路由。连接缺失时不能靠重刷网页完成注入。 |
| `src/Core/Core.DraftVerification.cs`、`src/Core/Core.EditorReader.cs` | 编辑器定位、正文与模型核对、草稿校验失败原因。页面结构、真实按钮及 IME 仍要看各站独立 E2E。 |
| `src/Core/Core.Unread.cs`、`src/Core/Core.ReplyReminder.cs` | 标题、Voice 导航角标、Signal 计数去重和提醒分组。复核 HOST-4 未扩大电话、正文和普通页面前缀匹配范围。 |
| `src/Core/Core.F1_Tabs.cs`、`src/Core/Core.L_Window.cs`、`src/Core/Core.J_AdsProc.cs`、`src/Core/Core.Q_Ipc2.cs` | 分别核对标签状态与选择、窗口尺寸恢复与 WebView2 崩溃重建和退出、`HiddenLaunch`、截图 IPC 注册。短暂无响应与浏览器进程退出分开处理。 |
| `src/Host/MainForm.cs`、`src/Host/MainForm.Messages.cs`、`src/Host/MainForm.Web.cs`、`src/Host/TrustedUi.cs`、`src/Host/Bridge.cs` | 缩放、系统会话、锁屏、壁纸代次、窗体句柄、WebView2 建立与释放、消息来源和页面标识、拖拽与调整大小派发。Bridge 仅查分派和回执、窗口事件及更新入口。 |
| `src/Core/Core.GoogleTranslate.cs`、`src/Host/GoogleTranslateWindow.cs`、`src/Host/BrowserRegion.cs`、`src/Host/WindowIntent.cs` | 翻译窗口单例、关闭回收、解绑、独立用户目录、导航来源限制、锁定隐藏、前台归属、非激活方式调整层级及 DPI 裁剪。线上 Google 页面布局变化未现场验证。 |
| `src/Core/Core.O_Lift.cs`、`src/Core/Core.InputWake.cs`、`src/Core/Core.PageRecovery.cs`、`src/Core/Core.NotificationCard.cs` | 分别检查 `changeLift`、`liftSwap`、Signal 表面恢复、编辑焦点与输入法唤醒及退避、仅恢复本机错误页、`RouteNotice` 和警告卡片的静默与模态规则。 |
| `src/Core/Core.F2_Layout.cs`、`src/Core/Core.F3_Cover.cs`、`src/Modules/DialogCover.cs`、`src/Modules/WindowGroup.cs` | 检查激活、停放、`clearNoActivate` 的 PID 与响应性复核、受控重试、布局递归、停靠和嵌入、`dropHidden` 的外部窗口边界、弹窗层级与监视器注销、窗口组按代次应用最后一次摆放。 |
| `src/Core/Core.B_Win32.cs` | 核对后台进程组、焦点目标解析、窗口句柄筛选、停靠、嵌入、隐藏、归还和异步关闭。原始扩展样式由接入阶段采集，临时防激活状态由主题逻辑单独管理。 |
| `src/Guard.cs`、`src/Modules/DragGuard.cs` | 退出登记、意外退出与手动退出的窗口差异、窗口和 PID 匹配、事件队列限量、快捷键与鼠标事件作用范围、停止和重试。异常退出时若浏览器不能正常关闭仍可能被强制终止，未现场验证未保存输入的恢复情况。 |
| `src/Host/GuardClient.cs`、`src/NativeGuard/Exports.cs`、`src/NativeGuard/BeyondGuard.csproj`、`tools/guard-manifest.cjs` | 核对资源顺序、16 MiB 输入上限、调用约定、构建清单及无效输入返回，实际 ABI 验收依赖 Windows 正式构建。 |
| `src/Config.cs`、`src/IdleConfigSaver.cs`、`src/Modules/DurableFile.cs`、`src/Modules/SecureFile.cs`、`src/Modules/AppLock.cs` | 配置读取、未知字段、损坏和备份、加密存储的读写边界、锁定状态、代次失效和同步提交。HOST-2 共享回退判定和恢复逻辑。 |
| `src/Core/Core.D2_Crm.cs`、`src/Modules/CrmWriter.cs`、`src/Modules/CrmBaselines.cs` | `crmApply3`、基线选择、并发合并、读回同步、写入合并与退出刷盘。退出期间存储迟缓仍可能使等待变长。 |
| `src/Modules/Maintenance.cs`、`src/Modules/BackgroundSaver.cs`、`src/Modules/SharedReplies.cs`、`src/Modules/SharedReads.cs` | 备份、轮换、恢复日志、后台索引与快照，离线回复的合并、交换和管道读取。未据此判定多机离线冲突均解决。 |
| `src/Modules/PatchStore.cs`、`src/Modules/Small.cs` | 配置迁移、保存、删除及 Chrome 名称校验、创建和批量创建。分身删除时若外部锁阻止清理，对同名重建的影响仍需隔离实测。 |
| `src/Core/Core.Downloads.cs`、`src/Modules/DownloadFiles.cs` | 受管浏览器下载，核对连接、下载标识、同名落地、取消、打开文件位置和丢失文件处理。应用更新走独立路径。 |
| `src/Core/Core.Release.cs`、`src/Core/Core.ReleaseCheck.cs`、`src/Modules/FastDownloader.cs` | 更新查询合并、发布页回退、资产选择、分块和断点元数据、取消、传输重试、长度及摘要核验、安装凭据和缓存清理。 |
| `src/Core/Core.S_Maint.cs`、`frontend/workspace/updates.js`、`src/Core/Core.LocalModel.cs` | 前两者核对维护和更新 IPC、状态展示、浏览器打开和复制入口。第三个只核对 `hyDownload` 对下载器的复用。 |
| `installer/BeyondCommander.iss`、`installer/Close-CommanderForSetup.ps1`、`installer/Save-UpgradeFiles.ps1`、`installer/Restore-Previous.ps1` | 安装脚本重点核对第 158 至 367 行和 PowerShell 调用，关闭目标程序的路径、会话和等待，备份与恢复的路径和散列核对，手动回退脚本的独立版本约束。 |

### 更新专项

1. `LatestInstallerUrl` 用于打开浏览器和复制链接，指向公开仓库最新版本。`InstallerUrl(build)` 固定版本，自动下载前核对发布标记及资产。API 暂时不可用时可走发布页路径。手动下载在外部浏览器完成，不能把应用内校验算作它的保障。
2. 下载器保存分块完成记录。只有长度和摘要检查通过才可交付更新。取消和网络中断后仍需完整核验。安装确认与退出后执行各自核验，后者等待原进程退出。CRM 或补丁数据未能保存时退出流程不能继续按成功安装处理。
3. 应区分本次升级失败恢复和 `Restore-Previous.ps1`。后者固定旧版 Build 401 和预期摘要，不是自动回到上一个正式版的机制。恢复前检查不等于整个文件树能够在掉电、二次磁盘故障下原子回滚。

## 历史回归和测试审查

| 对应项与文件 | 实际核对的入口和断言 |
| --- | --- |
| 779-W7、779-I2、HOST-2，`tests/launch/NativeMigration.cs` | 旧写入等待刷盘时窗体仍响应、较新同步设置不被覆盖、锁定和解锁两代内容、邻接面板同步失败后恢复。 |
| 794-D1、HOST-2，`tests/securefile/Interrupted.cs`、`tests/securefile/Program.cs` | 原用例覆盖共享冲突、只读、取消、模拟空间不足和写入中断。新增独立调用回退函数，验证两种复制方式，不能代替真实不支持替换的卷。 |
| HOST-1、HOST-4、HOST-5、HOST-6，`tests/launch/BrowserProfiles.cs` | `CheckChromeRecovery` 走真实进程命令行查询和登记函数，覆盖模式切换失败回滚。验证 Signal 前后缀和边界。比特走真实 `openBit`、HTTP POST 和响应分派。`CheckRetiredThemeWindows` 检查移除记录及原扩展样式。未模拟真正的 Chrome 单例转交全过程或第三方客户端实际启动。 |
| 779-W2，`tests/launch/WindowReady.cs` | 核对 `CheckWindowReady`、`CheckExternalRelease` 及 `CheckGestureWhenBusy` 的停泵窗口、重试归还、前后台页面分离、切页早退。 |
| HOST-3、769-D4，`tests/launch/Program.cs` | `CheckDestroyedTargetState` 经 `followTheme` 和 `Cdp.Receive` 分派合成事件。另查 `CheckInjectionRepair`、`CheckBackupGuard`、`CheckReleaseTransfer` 和命令行路径。 |
| 更新、共享库，`tests/launch/TransportChecks.cs`、`tests/launch/FinalHardening.cs` | 传输替身、断点、失败重试、锁、校验和共享回复，后一个文件只查第 461 至 530 行。新增 `CheckDamagedReleaseResume` 使用合成 9 MiB 内容，第二块请求发出时取消，修改已落盘首块中的一个字节，续传余下 8 块，要求真实安装包校验拒绝并保留旧目标，再重取全部 9 块。 |
| `tests/audit-hardening.test.cjs`、`tests/fixtures/regressions.tsv` | 查前者第 78 至 114 行的代码形态检查及后者对应历史项。静态存在性不作运行通过证据。 |
| `tests/launch/LaunchSmoke.csproj`、`tests/securefile/SecureFileTest.csproj`、`Directory.Build.targets`、`global.json`、`.github/workflows/build.yml` | 核对测试项目包含关系、编译目标和工作流中的 `--files`、`--send-guard`、SecureFileTest 入口。未在本地执行构建或测试。 |

## 交叉复核

- `frontend/workspace/updates.js` 对照宿主的 `ReleaseState` 和 `InstallRelease` 字段。第一轮修复仍可能在首次定时轮询晚于手动更新检查时复用旧安装包，或在检查完成时失去已进行下载的轮询。已反馈并核对 `tests/e2e/settings-layout.cjs` 增加两条交错顺序的断言。以最终 E2E 为准。
- `frontend/runtime/messages.js` 配合 `frontend/runtime/callbacks.js`、`frontend/runtime/shell.js` 及 `frontend/background/context.js`、`frontend/background/endpoints.js`、`frontend/background/profiles.js`、`frontend/patch/background/bt-data.js` 的消息入口，核对调用时固定来源和入参、异步派发、序列化失败及回调错误。
- `tests/e2e/performance-pairs.cjs` 对照 `tests/e2e/stability-run.cjs`、`tests/e2e/performance-evidence.cjs`、`tests/e2e/multi-page.cjs`、`tests/performance-budget.cjs` 的负载分派、样本对齐和门禁。AB 与 BA 比较前先逐路由核对数量。该断言能发现只在某组改换样本组成，但不单独证明所有组都按预期覆盖了平台。

## 待验证风险

- AdsPower 或比特环境若仅返回进程提示而没有调试地址，`inspectPatch` 可能返回未知，无法从空地址重连。比特的[打开窗口接口](https://doc.bitbrowser.net/api-docs/browser-profiles)正常应返回调试地址，未验证第三方异常返回的实际频率或其他旧版行为。
- 不支持原子替换的真实文件系统、回退中途掉电或旧备份复位同时被锁，仍可能留下 `.previous`，需人工判定恢复版本。常规失败路径的测试不证明所有介质均可恢复。
- CDP 单条消息有上限，排队总量、多个资料目录常驻的补丁状态和长期私有内存仍须单独测量。不能为释放内存丢弃未保存的数据。
- 现场第三方浏览器版本、真实前后台窗口竞争、实时发布服务和安装权限策略无法仅凭代码阅读或隔离替身验证。未操作正式安装和任何真实资料。
