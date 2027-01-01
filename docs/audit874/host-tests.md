# 宿主与 Signal 测试代码分段审查

以 `a64163c` 的 `tests/` 源码为起点。全文表示累计逐段阅读，右列记录实质断言、工程依赖或脚本作用，不能据此推断测试已运行或实机通过。P0/P1 的逐项范围及缺口见 [历史回归](history-host.md)。

| 文件 | 范围 | 实际核对内容 |
| --- | --- | --- |
| `tests/audit-hardening.ps1` | 全文 | 取升级脚本的恢复片段测试换号、空端口和同端口，另取本机模型提升片段检查假下载，坏导入路径须提前拒绝。 |
| `tests/branddialog/BrandDialogShots.csproj` | 全文 | Windows 截图项目直编 BrandDialog、BrandControls 并启用 PerMonitorV2。 |
| `tests/branddialog/Program.cs` | 全文 | 四类对话框分别走明暗主题，检查正文末行、滚动、按钮边界、菜单过渡色及重建输入框的 LOGFONT 和选择。 |
| `tests/bridge-upgrade-accounts.ps1` | 全文 | PowerShell 5.1 启动隔离 Node 样本，检查多账号登记、卸载残留、可替换文件及无关进程存活。 |
| `tests/commander-reopen.ps1` | 全文 | 替换互斥体与事件名称后运行真实单例片段，验证先启动者唤醒、退场等待和释放后接手。 |
| `tests/devicecheck/Check.csproj` | 全文 | 链接 TrustedUi、WindowIntent、BrowserRegion 与 Native 的 Windows 控制台项目。 |
| `tests/devicecheck/Test.cs` | 全文 | 合成 UI 资源缺失或修改、DPI 和窗口区域、隐藏容器内层级及输入意图。外部前台变化这里只记录。 |
| `tests/dialogcover/DialogCoverTest.csproj` | 全文 | WinExe 直编 DialogCover 和 Native，另开自身作模拟浏览器进程。 |
| `tests/dialogcover/Program.cs` | 全文 | 对真实跨进程窗口检查重新冒出、停泵两秒、隐藏次数、停靠重现与监视器停止。界面层用 Panel。 |
| `tests/key-recovery/KeyRecovery.csproj` | 全文 | Windows 窗体控制台引用主项目，测试入口依赖宿主程序集和清单。 |
| `tests/key-recovery/Program.cs` | 全文 | 站点路由、通道额度及模型、补丁刷盘、模拟 SOCKS、同值选项导入、改址和重复标识、共享选择与本地覆盖分离。 |
| `tests/launch/BrowserProfiles.cs` | 全文 | 路径和进程归属、菜单请求、内存排名、启动选择、慢页切换、前台请求、回收失败、无管道接管、主题释放、未读及分页断言。 |
| `tests/launch/DataPageOwnership.cs` | 全文 | 合成两个 CDP 目标验无参、指定、窗口与键不符、过期或漏参，断言真实接收命令的连接。 |
| `tests/launch/DownloadBubble.cs` | 全文 | 已有或新建的 Chrome 偏好只禁止自动气泡，安全浏览、已有提醒和其他偏好保留，未变化的占用文件不改。 |
| `tests/launch/EditorReader.cs` | 全文 | 逐字节比较 CDP 帧、分块与异步顺序、坏帧剔除、读稿标签和导航释放，分配检查按当前线程。 |
| `tests/launch/FinalHardening.cs` | 全文 | 写超时释放、转写锁与回退、翻译参数精简与共享限流、局域网会话及重配、恢复事务、账号及锁定状态。锁重试用专用线程，未显式设置单工作线程。 |
| `tests/launch/GoogleMini.cs` | 全文 | 分两条入口覆盖谷歌窗口层级和焦点、重复开关与退出、WebView2 合成 302/503/200、重试与销毁。资源计数只打印。 |
| `tests/launch/LaunchSmoke.csproj` | 全文 | Windows 直编宿主及测试，排除 NativeGuard，登记站点、字体、可选输入保护及网页桥包和 WebView2 依赖。 |
| `tests/launch/LocalModelLifecycle.cs` | 全文 | 临时目录子进程、空模型占位、独占回环端口、正常与迟到的健康响应、重复卸载及清理。 |
| `tests/launch/NativeMigration.cs` | 全文 | 快捷方式冲突、参数及图标、Signal 启动和占用后回滚、IdleConfigSaver 单独 STA 消息泵及锁冲突、共享读和页签失效，进程树逐项比对，耗时仅输出。 |
| `tests/launch/PatchBuffers.cs` | 全文 | 固定长度和未知长度的分块响应逐字节核对，断言超限流释放、读取结束到释放期间的同线程分配。 |
| `tests/launch/Program.cs` | 全文 | 1–814 宿主读稿、路由、切换恢复、手动复查、备份互斥与升级，815–1693 跟进、分页、录音、通知和前台，1694–2142 入口与 WebView2 重建、受限预览，2143–2504 旧配置、损坏和并发写入恢复、诊断隐私。各参数存在提前返回。 |
| `tests/launch/StorageSnapshots.cs` | 全文 | 临时扩展清单、CRM 多窗口快照共享与异步重试、损坏备份和缺主文件、陈旧版本拒写、原子撤销、旧版冲突合并及工作区身份。 |
| `tests/launch/TransportChecks.cs` | 全文 | 回环模拟管道核对超 1 MB 话术和帧长，下载首次限流、取消、损坏续传、单段回退及旧目标保留，另核查代理复用和争用重试。 |
| `tests/launch/WindowReady.cs` | 全文 | 停泵线程与独立宿主检查隐藏、停靠、收回、显示、主题和前台，另对照有无下载，模拟旧守护和现守护退出，检查资源确认、选中页就绪与并发关页。 |
| `tests/launch/WorkspaceReplies.cs` | 全文 | 同一 WebView2 重载前后延迟原页消息并观察新页回执，验证旧回执不会覆盖新页，同页倒序回执仍匹配。 |
| `tests/library-jobs.ps1` | 全文 | 提取 Pump-LibraryJobs 和容量保护，模拟阻塞标准输入、启动失败、成功、16 项溢出。成功只排除 500，未核实成功返回体。 |
| `tests/native-guard/Check-Release.ps1` | 全文 | 对照发布和暂存目录 PDB、DLL 摘要并调用已编译 GuardTests 检查暂存注入包和宿主。 |
| `tests/native-guard/GuardTests.csproj` | 全文 | 直编 Exports，构建前用 GuardAssets 生成并包含资源清单。 |
| `tests/native-guard/Program.cs` | 全文 | 托管及 NativeAOT 入口逐资源测试成功、错序、非法长度、字节修改及恢复。原生分支核查 PE、导出、宿主摘要及停用类型。 |
| `tests/pin-restore.ps1` | 全文 | 反射三类环境固定页重复匹配、URL 和配置往返、坏主文件及日备恢复。上版本还原脚本仅解析语法。 |
| `tests/securefile/Interrupted.cs` | 全文 | 分暂存与否测试主文件、备份被锁和恢复，另测只读、取消、模拟写满和中断后的双代保留、临时文件回收及重试。 |
| `tests/securefile/Program.cs` | 全文 | Windows 保护和旧明文读回、空白与乱码拒绝、写入备份及取消的旧写者。未切换 Windows 用户，文件头提及的换熵无对应测试。 |
| `tests/securefile/SecureFileTest.csproj` | 全文 | net8.0-windows 控制台直编 SecureFile、DurableFile。 |
| `tests/setup-close-title.ps1` | 全文 | 编译安装脚本 Add-Type，检查默认与自定义标题、隐藏窗体接收退出及弹窗排除。替换模态调用后验证快捷方式对话框两个按钮。 |
| `tests/shared-wall.ps1` | 全文 | 同进程模拟四种窗口，核对透明度变化、停用、释放及身份不符时分层样式。 |
| `tests/signal-import.ps1` | 全文 | 准备后的面板脚本用模拟进程、快捷方式及临时资料验证默认、受管和外部目录归属、关闭授权、PID 复用、导入与移除保留原资料。 |
| `tests/signal-independent.ps1` | 全文 | 准备后的独立桌面启动，合成安装位置、发行方、端口与运行进程，验证代理隔离、并发、拒绝失效账号、网页桥失败保留客户端。 |
| `tests/signal-node-repair.ps1` | 全文 | 临时目录测试 Node 缺失、损坏、健康、坏副本、拒绝执行、版本查询超时重试及恢复后执行。 |
| `tests/signal-panel-store.ps1` | 全文 | 原版及准备版脚本提取函数，测空、坏、缺失、重复、已退役、嵌套路径、UTF-8 截断与副本恢复、保留编号及原子写。 |
| `tests/signal-panel-store/AccountAdminTests.cs` | 全文 | 临时程序和目录模拟进程归属，逐项核对参数解析及桌面快捷方式，创建、导入、托盘冲突、退役与删除后刷新，区分托管和外部数据。 |
| `tests/signal-panel-store/AccountTests.cs` | 全文 | 假客户端和假 Node 验证端口、工作目录、启动时间、重复启动、停止、超过五秒取消、退出清队、同名相邻进程保留、更新包拒绝和设置保存。 |
| `tests/signal-panel-store/AdultGifTests.cs` | 全文 | 模拟 HTTP、代理及发送，检查过滤、重定向、共享取消、100 项翻译缓存回收、中文配文拒绝、发送取消令牌、近期记录和局域网隔离。 |
| `tests/signal-panel-store/AppTests.cs` | 全文 | 回环 HTTP 面板，核状态字段、脱敏、授权及标记、预期档案、排队、设置和退出。提供 HTML 时改走 Node 页面及快捷方式检查。 |
| `tests/signal-panel-store/BackgroundTests.cs` | 全文 | 两条停止入口八阶段逐一核对更新恢复，另覆盖排队期间档案变更、自动及新建账号、主程序和同名助手、默认进程及托盘编号。 |
| `tests/signal-panel-store/BridgeDiffTests.cs` | 全文 | 双端比较 JS 兼容、稳定标识、时区、跟进及备注操作、错误、磁盘文件及交叉读，另对时区别名逐端断言。ZIP 分支才包含通道库双端检查。 |
| `tests/signal-panel-store/CdpTests.cs` | 全文 | 假 CDP 端分阶段推送多环境、丢失恢复、动态端口与 6 MiB 事件，验证状态、登录取消和隐私，真实回环监听器及事件超限走可选分支。 |
| `tests/signal-panel-store/DataTests.cs` | 全文 | 安装包 Node 与 C# 对照通道库存储、账号删除、目录迁移，单独验证导入资料边界、新位置副本和五种损坏在保留或清理旧目录时的恢复。 |
| `tests/signal-panel-store/EventTests.cs` | 全文 | SSE 逐帧校验来电、挂断、刷新合并、慢订阅隔离、心跳和激烈并发关闭后注销。 |
| `tests/signal-panel-store/ExtrasTests.cs` | 全文 | 回环页面、扩展资源及账号绑定，核转义、重复创建、语音访问、锁回收和八路并发、167 项大库往返、存储迁移和重启定位。 |
| `tests/signal-panel-store/FakeApps.cs` | 全文 | 假 Signal 与 Node 进程实现环境记录、调试端口、自检和提前退出，网页桥只将调试端口路径写到绝对账号目录。 |
| `tests/signal-panel-store/GiphyTests.cs` | 全文 | 模拟 GIF 请求验证目标、重定向、范围收窄、分页、密钥状态、中文拦截、下载中切上下文、引用和单次发送。 |
| `tests/signal-panel-store/HttpTests.cs` | 全文 | 模拟与真实回环面板 HTTP 请求，核查来源、嵌入、权限、跨源头、容量、迁移等待及拒绝、限流、并发读及串行写。 |
| `tests/signal-panel-store/LanTests.cs` | 全文 | scrypt 兼容向量、子网与回环 HTTPS 会话、登录限流、证书重建、上传界限、注销及登录窗口次数，另检事件超时、自检和无 Node 装包。 |
| `tests/signal-panel-store/LibraryTests.cs` | 全文 | 共享库请求体、来源及类型限制、409 保留、命名管道身份绑定和分字节 UTF-8 响应。 |
| `tests/signal-panel-store/LinkTests.cs` | 全文 | 设备关联参数非法、重复提交、暂未就绪、状态轮询不重放动作、断连丢弃旧页面结果。 |
| `tests/signal-panel-store/LocalInfoTests.cs` | 全文 | 假天气、定位与 RSS 多端接口，验证空输入不外发、部分失败、缓存副本和简版查询。 |
| `tests/signal-panel-store/LogStub.cs` | 全文 | Log.Write 仅向控制台输出，未使用宿主真实日志实现。 |
| `tests/signal-panel-store/MediaTests.cs` | 全文 | 媒体合并读取、二次校验、分段、撤销、等长替换、临时内容、沙箱响应及模拟 GIF 和 WebM 转换重试。 |
| `tests/signal-panel-store/ModelTests.cs` | 全文 | 模拟模型发现请求，检查无凭据、过滤离线和不支持的模型、去重及异常和超限响应。 |
| `tests/signal-panel-store/PanelStoreTest.csproj` | 全文 | Windows 控制台直编面板、网页桥、存储、下载与原生窗体依赖，嵌入习语及登录脚本，并保持时区源初始化顺序。 |
| `tests/signal-panel-store/PolishTests.cs` | 全文 | 模拟代理异常、令牌隔离和短长冷却，检查错误脱敏、译文缓存隔离、128 次写入清理触发和清空后的旧写者。 |
| `tests/signal-panel-store/ProcessTests.cs` | 全文 | 核对旧版参数样本、子进程与调试端口、假安装位置和修复、IPv4/6 监听归属、并发状态、压缩包、模拟日志及开机快捷方式。 |
| `tests/signal-panel-store/Program.cs` | 全文 | 区分默认、子集、假程序、页面和桥对照入口。默认覆盖运行记录、账号锁和恢复、存储定位与分组调用，提供有效 PS1 参数才走互读和 Node 数据对照。 |
| `tests/signal-panel-store/ReadDiffTests.cs` | 全文 | 对照 Node 读写、昵称和搜索、设备关联、编辑与发送、状态码及调用，另检桌面历史、备注并发、无效代理对、跟进事务和八路并发确认仅放行一次。 |
| `tests/signal-panel-store/SpeechTests.cs` | 全文 | 模拟音频处理器与 Node 比对，检查组件替换回退、锁、缓存失效、临时内容、取消与重启、WebAudio 到期、裁剪和编码重试。 |
| `tests/signal-panel-store/StabilityTests.cs` | 全文 | 子进程并行排空与超时，取消 1000 个翻译等待者、代理切换、账号编码恢复、保留资料及删除隔离、通道竞争与语音检测等。 |
| `tests/signal-panel-store/TranslationTests.cs` | 全文 | 模拟翻译及诊断接口对照 Node，并独立验证请求语义、上下文和占位符、截断、轮换及限流、取消后复用和排队后超时起算。 |
| `tests/signal-startup.ps1` | 全文 | 提取面板等待函数，合成主进程与子进程，核对动态或旧版固定端口、延迟、占用归属、无端口和清理旧记录。 |
| `tests/signal-status-batch.ps1` | 全文 | 查找预编译状态帮助类，七个合成端口逐项比对状态和局域网字段，依赖配套 Node 服务。 |
| `tests/signal-tray-timing.cs` | 全文 | 测试替身只替掉角标窗，生产 presenter 独立 STA、两种溢出窗口打开时刷新、无关事件和注销均有断言。 |
| `tests/signal-tray.ps1` | 全文 | 对面板副本重复打补丁并比摘要，编译嵌入的托盘实现，检查进程租约和重绑、模拟日志、图标像素、释放和独立线程。 |
| `tests/signal-update-watch.ps1` | 全文 | 原版及新索引路径，合成更新阶段和进程状态，检查仅恢复原账号与失联网页端、保留手动启动、目录及端口变化阻止恢复。 |
| `tests/unread-card/Program.cs` | 全文 | 真实 WinForms 消息循环，模拟网页桥和 CDP，检查相同总数各页变化、两个来源、镜像静音、异步重排、焦点、交互、过期及组合表情截断。 |
| `tests/unread-card/UnreadCardTest.csproj` | 全文 | Windows 控制台直编原生通知卡和提醒、未读抽样、消息文本及品牌控件，嵌入表情索引并按存在性复制网页桥包。 |
| `tests/upgrade-account-identity.ps1` | 全文 | 提取运行中升级函数，按恢复和回滚阶段逐个更换目录、调试编号或网页端口，验证重试前后双重身份校验、保留和清除升级记录。 |
| `tests/upgrade-panel-flag.ps1` | 全文 | 在临时安装目录验证旧版和原生面板选择回滚、损坏副本、锁定目标、文件目录冲突与锁定开关，要求失败不混版本，解锁后可重试。 |
| `tests/launch/status-batch.cjs` | 全文 | 启动七个回环服务供 PowerShell 读取，验证并发重叠、各端口仅一次、错误、超时与重定向。 |
| `tests/audit-hardening.test.cjs` | 全文 | 正则核模型哈希、升级端口和写入顺序、任务释放、安装器等源码约束，另实测模拟存储和缓存函数。 |
| `tests/release-version.cjs` | 全文 | 读取产物版本展示与工作流两处版本变量，PowerShell 执行样本，另用 Bash 假函数校验报告重试。 |
| `tests/e2e/multi-page.cjs` | 全文 | 多页按平台构造合成页面，先确认滚动再填稿、核独立草稿与唯一提交，Windows 通过 PowerShell 采样工作集与句柄，负载模式检查关闭后余量。 |
| `installer/signal-tests/chat-split.test.mjs` | 全文 | 分卷导出时四种模式每次只建一个日格式器，逐条核对顺序，验证 ZIP 各项 CRC 和正文。 |
| `tests/win/panel-records.mjs` | 全文 | 提供给导入脚本的 Node 回退测试，覆盖清单、定位和退役记录的乱码，以及嵌套和同名前缀兄弟目录的删除和迁移。 |
| `tools/Precompile-AddType.ps1` | 全文 | Windows PowerShell 5.1 解析 Add-Type 常量，独立编译并逆序替换加载，缺 DLL 时沿用现场编译，重检语法并保留 BOM 状态。 |
| `tools/Update-SignalTimeZones.ps1` | 全文 | 通过 Windows ICU、Node 支持列表及五个显式别名生成本机时区表，逐项经 Intl 校验后排序，finally 清临时目录。 |

## 历史 P2 和 P3 断言复核

按 `tests/fixtures/regressions.tsv` 所指的宿主、Signal 面板、安装器和 PowerShell 等实现，逐项核对 54 条 P2、7 条 P3。下表记录源码能证明什么。单纯的说明、通过提示和产品路径不能视为自动断言。未覆盖场景不等于已经复现产品缺陷。

| 历史 ID | 记录所指路径 | 实际断言和范围 |
| --- | --- | --- |
| 746-3 | `tests/launch/BrowserProfiles.cs` | 模拟缺少总数时取两页共 101 项，准确一页时再请求即报错，超限、重复、短页、坏行都要标记不完整并保留原配置。未接真实服务。 |
| 746-4 | `tests/launch/BrowserProfiles.cs` | 列表和活动窗口解析均拒绝空行、缺 ID、重复 ID、缺列表，正例含数字 ID。没有模拟跨页循环。 |
| 746-5 | `tests/launch/BrowserProfiles.cs` | 暂扣关窗回执，分两轮执行收回与侧栏点击，再用不存在的程序触发失败，核对释放标记保留、回滚和第二轮可重试。未启动外部浏览器。 |
| 746-6 | `tests/launch/BrowserProfiles.cs` | 核带方括号的 IPv6 环回地址、裸端口回退和非本机地址拒绝，仅做地址解析。 |
| 746-7 | `tests/launch/BrowserProfiles.cs` | 模拟 AdsPower 返回 a、b，要求保留待打开项并按 fixture、a、b 排列。未枚举其它排序方式。 |
| 746-9 | `src/Core/Core.D2_Crm.cs` | 无断言锚点。台账指向生产文件，仅能追溯旧同步入口的清理，不能靠文件存在证明无旧调用者。 |
| 746-10 | `tests/launch/BrowserProfiles.cs` | 模拟 1、5、10、20 个窗口共享进程，核对进程数、内存总和、移除后的统计。进程退出行为不在该断言范围。 |
| 746-11 | `tests/launch/BrowserProfiles.cs` | 菜单请求失效后拒绝迟到的尺寸变化。真实窗口交接另由 Program.cs 的 --foreground 覆盖宿主、浏览器和外部窗口。 |
| 746-13 | `tests/launch/BrowserProfiles.cs` | 全角 12、阿拉伯数字 3、普通数字 4 合计 19，排除电话号码，并核 Signal 前缀 14。未穷举各语种数字。 |
| 746-15 | `tests/launch/Program.cs` | 两次迁移计数须为 2、0，解码后内容应相同，非法编码、坏 JSON、已保护和无关文件保持原字节，损坏配置从有效快照恢复。 |
| 746-17 | `tests/setup-close-title.ps1` | 脚本只替换 ShowDialog，默认启动时核对两个按钮。没有逐个传入开关参数，Signal 快捷方式参数另见 NativeMigration.cs。 |
| 746-18 | `tests/signal-import.ps1` | 用隔离进程模拟旧版导入，检查关闭确认、导入记录和原目录，移除后保留配置并登记退役端口。未连接真实账号。 |
| 746-37 | `tests/signal-panel-store/StabilityTests.cs` | 取消一千个等待项后验证手动优先、其余按顺序处理、最终无积压。取消后再提交另见 TranslationTests.cs。 |
| 746-41 | `tests/signal-panel-store/AccountAdminTests.cs` | 增删托管及导入账号前后核对 DesktopView、数据目录和另一面板的同名账号，未验证前端绘制。 |
| 746-42 | `tests/signal-panel-store/MediaTests.cs` | 替换同长度媒体并改变首字节，模拟前进 15001 毫秒，要求新 ETag、200 和新内容。未测不同文件系统的时间戳粒度。 |
| 746-44 | `tests/signal-panel-store/AccountTests.cs` | 在启动 Signal 后、网页桥写入运行记录前暂停，退出须清空正在启动项和队列，并拒绝后续请求。只覆盖安排的停点。 |
| 746-46 | `tests/signal-panel-store/Program.cs` | 两份连续损坏的运行记录要分别备份并恢复账号。此锚点没有单独证明完整启动顺序。 |
| 746-47 | `tests/signal-panel-store/AdultGifTests.cs` | 首次翻译失败，插入 99 项后重试同一键并继续插入，核请求计数和百项上限，避免过期失败项移除新值。 |
| 746-59 | `tests/launch/Program.cs` | 手动复查时旧探测才返回 ready，要求共两次调用且仅上报 enabled。用可控任务安排回执顺序。 |
| 746-61 | `tests/launch/Program.cs` | 十个合成采样率从 8 至 768 kHz，逐一断言一秒、32044 字节、16 kHz、有效长度和首尾样本。未采集真实声卡。 |
| 746-62 | `tests/launch/StorageSnapshots.cs` | 临时扩展清单覆盖本地化名称、目录回退、禁用和内置组件过滤，未在浏览器中安装扩展。 |
| 746-66 | `tests/dialogcover/Program.cs` | 隔离窗口验证遮罩下的显示或隐藏请求及响应时限。阻塞分支检查界面置顶、隐藏请求至多三次和隐藏结果，未强制捕获短暂重现的那一帧。 |
| 746-67 | `tests/branddialog/Program.cs` | 对短正文检查末行像素，滚动正文要求末字符在可视高度内，兼核按钮位置。原生编辑框文字截图缺失只作提示。 |
| 746-72 | `tests/signal-tray.ps1` | 锚点检查释放后的角标计数，未强制使用非 ASCII 临时路径并校验编码往返，不能单凭该断言判定路径兼容。 |
| 749-H6 | `tests/launch/Program.cs` | 恢复期间拒绝嵌套操作、手动备份、升级和关闭，失败后释放保护，待重启恢复时保持保护。没有实际重启机器。 |
| 749-H7 | `tests/launch/Program.cs` | 除忽略旧探测状态外，50 个同到期项的首批必须是可见页和前两个后台页，未断言长期调度公平性。 |
| 749-H8 | `tests/launch/BrowserProfiles.cs` | 与 746-7 共用顺序断言，校验列表的精确排列，未逐个检查前端索引查找。 |
| 749-H10 | `tests/launch/BrowserProfiles.cs` | 暂扣旧窗口读取结果，切换后才回传，检查顶栏不变及当前可见页回退。未模拟真实网络抖动。 |
| 755-W1 | `tests/launch/GoogleMini.cs` | 模拟重定向和服务错误后再以成功响应重试，验证取消后可继续。未访问第三方站点。 |
| 755-Q2 | `tests/launch/GoogleMini.cs` | 无断言锚点。小窗行为测试不能判断说明文字是否准确。 |
| 755-Q3 | `tests/launch/FinalHardening.cs` | 无断言锚点。WindowReady.cs 有局部扫描次数检查，不能证明所有宿主查询都不重复。 |
| 761-W1 | `tests/unread-card/Program.cs` | 分页一增一减而合计不变，要求预览跟随新增来源并处理来源回退。未读取实际网页角标。 |
| 761-W2 | `tests/unread-card/Program.cs` | 计数 WM_WINDOWPOSCHANGING，静止时无重复定位，移动过的回复卡才收到请求且位置恢复。 |
| 761-WT1 | `tests/unread-card/Program.cs` | STA 消息循环下正文异步增至两行再缩小，核回复卡重新排列、间距与焦点，未覆盖系统级多屏切换。 |
| 761-WT2 | `tests/launch/Program.cs` | 直接断言浏览器样本前后同步上下文是同一对象。分进程还依赖工作流分别启动 --window-ready、--files 和默认入口。 |
| 761-W3 | `tests/launch/WindowReady.cs` | 无断言锚点。窗口就绪行为用例无法证明所有无调用的旧代码均被清理。 |
| 761-W6 | `tests/signal-panel-store/EventTests.cs` | 内存流按序核对五帧事件、来电与挂断顺序及合并更新。未模拟实际客户端通话。 |
| 761-W5 | `tests/launch/BrowserProfiles.cs` | 真实隐藏窗体下后台模式零查询、零唤醒，手动模式只请求一次且目标正确。回调记录请求，没有实际改变桌面前台。 |
| 761-BT1 | `tests/signal-panel-store/AccountTests.cs` | 核网页桥收到的调试端口文件位于临时目录。未传路径的工作目录写入保护还依赖 AccountAdminTests.cs 的模拟程序分支。 |
| R12 | `tests/launch/Program.cs` | 先设置 PerMonitorV2，再运行隐藏窗口样本，检查线程上下文引用未变。未断言 DPI 设置的返回值或特定系统缩放。 |
| 769-Q1 | `tests/signal-panel-store/AppTests.cs` | 在启动诊断中放入 private 加随机标记，要求状态仅展示通用报错且没有标记。未强制临时目录本身含 private。 |
| 769-T1 | `tests/signal-panel-store/BridgeDiffTests.cs` | 台账锚点是注释。末尾带换行的偏移与去掉换行后的偏移都用修订号 0 写入并回读，只比较 Node 与 C# 结果。两端同时错误放行仍可一致。 |
| 769-K1 | `tests/key-recovery/Program.cs` | 同一密钥先配无效选项再配有效资料，检查后者仍可导入且再次导入不重复，使用模拟配置。 |
| 769-L2 | `tests/launch/Program.cs` | 8 kHz 合成样本越过 600 秒 80 个采样点，校验恰好十分钟的 WAV 长度、末样本及 CheckWave。未调用实际转写服务。 |
| 769-Q3 | `tests/launch/FinalHardening.cs` | 占用 worker.lock 时释放不得提前结束，解锁后要删除文件，旧租约不得删除新锁。释放使用专用长任务，未强制线程池仅剩一个工作线程。 |
| 769-U3 | `tests/launch/Program.cs` | 明暗主题下逐像素比对多行正文与本地平滑绘制的参照图。比较矩形只包含正文，未单独检查通知标题。 |
| 769-U6 | `tests/branddialog/Program.cs` | 核标题、标签、次按钮和菜单过渡色，切换字体和滚动条后检查原生 LOGFONT 的质量位以及选中文字。未覆盖所有 DPI。 |
| 769-U7 | `tests/launch/Program.cs` | 反射要求旧激活窗体类型不存在，能发现该类型回归，不能证明新安装首启时所有可见窗体都符合预期。 |
| 769-U9 | `tests/launch/Program.cs` | 核字形总数、组合序列单字形布局、旗帜和键帽等样本图像差异。长串 54 个表情检测下方像素，没有逐个比对换行后所有图案。 |
| 769-U10 | `tests/unread-card/Program.cs` | 检查可完整容纳的组合表情和发送者 24、预览 120 边界截断，无残缺序列。未穷举所有字素簇。 |
| 779-Z1 | `tests/signal-panel-store/BridgeDiffTests.cs` | 六个别名先加无效后缀再改正，Node 与 C# 分别校验写入成败、修订号 0 到 1 及保存名称。未覆盖夏令时切换。 |
| 779-P3 | `installer/signal-tests/chat-split.test.mjs` | 四种分卷方式各限制一个日期格式器，核对 90 条消息顺序及唯一性、ZIP 校验和正文。未切换多个会话时区对比。 |
| 794-M5 | `tests/launch/PatchBuffers.cs` | 四种尺寸逐字节核有效内容及释放，大响应在末次读取至释放之间检查同线程分配低于正文大小。无法代表全进程峰值。 |
| 794-M8 | `tests/launch/StorageSnapshots.cs` | 50 份相同快照共享对象，编辑后隔离合并，另测清空、延迟保存和重试。这里是合成快照，未打开 50 个浏览器窗口。 |
| 874-B7 | `tests/signal-panel-store/CdpTests.cs` | 模拟 WebSocket 接收 6 MiB 帧后再收小响应，强制回收并比较断开前后的存活内存，差值须小于 3 MiB。没有长时间压力验证。 |
| 874-H2 | `tests/launch/NativeMigration.cs` | STA 空闲保存时锁住主文件，要求旧备份不变，解锁重试后再轮换。回退写入时的锁另见 securefile/Interrupted.cs。 |
| 874-H3 | `tests/launch/Program.cs` | 销毁 256 个目标后只保留活动会话及其固定页检查，另测旧连接解绑和修复状态清理。未长时连接实际浏览器。 |
| 874-H4 | `tests/launch/BrowserProfiles.cs` | 核 Signal 后缀的全角数字与阿拉伯数字加号、七位上限，拒绝八位及后缀后仍有文字的标题。 |
| 874-H5 | `tests/launch/BrowserProfiles.cs` | 回环服务按响应记录请求数，明确 false 为三次，空对象、null、错误类型、缺 PID 及有效 PID 均一次，并检查成功状态。 |
| 874-H6 | `tests/launch/BrowserProfiles.cs` | 在主题准备期间移除窗口，核防激活标志和原有样式，使用真实隐藏测试窗体，未切换外部浏览器主题。 |
| 874-H7 | `tests/launch/LocalModelLifecycle.cs` | 分别暂停端口探测和健康回执，退出后不得启动，拒绝重叠卸载，旧回执不得复活已删除模型。没有下载模型或启动真实服务。 |
