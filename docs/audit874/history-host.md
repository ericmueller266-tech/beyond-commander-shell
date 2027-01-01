# 宿主、安装与 Signal 历史 P0/P1 断言复核

依据 `tests/fixtures/regressions.tsv` 的关联入口逐项回到测试正文及产品实现。行号对应 `d66070c`，后续提交可以按编号和断言查找。静态核对只说明现有断言能识别哪些退化，是否执行及结果以相应提交的云端任务为准。末尾另列 874 本轮登记的三个 P0/P1。

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-1、749-H1 | `src/Modules/Maintenance.cs` | `tests/launch/StorageSnapshots.cs` 150–186 行。坏补丁结构、键错配、嵌套重复字段或坏配置副本须同时被 CheckBackup 和 restoreBackup 拒绝，现场配置文本须保留。没有模拟预览完成后文件被替换。 |
| 746-2 | `src/Core/Core.G_Chrome.cs` | `tests/launch/BrowserProfiles.cs` 548–559 行。含空格与中文的分身路径精确匹配，邻近同名前缀、重复进程、渲染器和重复参数不能误选。输入是构造的命令行。 |
| 746-8 | `src/Modules/Small.cs` | `tests/launch/BrowserProfiles.cs` 16–30 行。独立读取 Win32 卷号及文件索引核对 DirId。此定位点只证明目录身份识别，没有直接断言真正删除时的固定项清理。 |
| 746-12 | `src/Core/Core.J_AdsProc.cs` | `tests/launch/BrowserProfiles.cs` 571–584 行。缺列表、坏行、缺编号或重复编号使 ReadAdsList 和 ActiveAdsIds 抛错，合法空列表与正常列表另验。未实际停止第三方进程。 |
| 746-14 | `src/Core/Core.BrowserGestures.cs` | `tests/launch/BrowserProfiles.cs` 81–93 行。真实短命子进程退出后才注册 ObserveProcessExit，要求五秒内返回同一对象。未复现多个 PID 高频重用。 |
| 746-16 | `installer/Close-CommanderForSetup.ps1` | `tests/setup-close-title.ps1` 42–66 行。自定义标题按字面识别，带未读数的隐藏窗收到退出消息，固定对话框、伪匹配和非法标记被排除。未跑跨会话授权。 |
| 746-36 | `src/SignalBridge/BridgeTranslation.Ai.cs` | `tests/signal-panel-store/TranslationTests.cs` 62–94 行。四类合成截断响应须报未完成、无正文，诊断为 invalid-output 且无预览，两入口共八次调用。未验证实时供应商字段变化。 |
| 746-39 | `src/SignalPanel/PanelStore.cs` | `tests/signal-panel-store/Program.cs` 138–158 行。坏结构用正常副本恢复，双坏时不进入修改回调且两文件原样保留，旧单对象与嵌套数组仍可读。未模拟恢复中掉电。 |
| 746-40 | `src/SignalPanel/PanelAccounts.cs` | `tests/signal-panel-store/AccountTests.cs` 183–197 行。同资料已有的隔离 Signal 只复用一次，回环端口占用须给出清楚错误且不残留新客户端。未连接真实账号。 |
| 746-43 | `src/SignalPanel/ChannelLibrary.cs` | `tests/signal-panel-store/ExtrasTests.cs` 11–26、154 行。167 个通道各写入 4096 个中文字符，要求读写成功、返回体相等、条数正确且文件不超过 2 MiB。未测低磁盘空间。 |
| 746-48 | `src/SignalBridge/BridgeTranslation.Ai.cs` | `tests/signal-panel-store/TranslationTests.cs` 176–180、241–290、383–409 行。首候选为空、次候选被截断，翻译及诊断的状态、结果与调用同 Node 基准比对。该组依赖基准，不能单独发现两端共同错误。 |
| 746-51、749-H4 | `src/Modules/SharedReplies.cs` | `tests/launch/Program.cs` 785–811 行。新来源离线修改同号回复时保留共享正文并另立编号，重复提交、另一来源首次删除、重建对象不改变已迁移结果。未模拟多机同时改同一共享文件。 |
| 746-52、761-D09 | `src/Config.cs` | `tests/launch/StorageSnapshots.cs` 342–353 行。六种环境集合误写成字符串时拒绝备份，启动读取旧副本并保留 unreadable 文件。未逐一覆盖每个集合内部元素类型。 |
| 746-53 | `src/Modules/Maintenance.cs` | `tests/launch/StorageSnapshots.cs` 188–193 行。共享库根结构错误、术语集合类型错误、话术项为 null 或来源重名均拒绝预览及还原。换回有效库后可预览。无真实旧库迁移耗时证据。 |
| 746-54 | `installer/Save-UpgradeFiles.ps1` | `tests/upgrade-panel-flag.ps1` 21–43 行。最后一个备份损坏时回退报错，较早 DLL 和页面均保留新版本，修正副本可重试。未模拟回退写到一半掉电。 |
| 746-60、769-S1、779-D5 | `src/SignalPanel/PanelStore.cs` | `tests/signal-panel-store/StabilityTests.cs` 208–268 行。相同资料号、网页端口、忽略大小写重名、同目录、父子目录及导入受管目录，各在读取、写入、恢复时须拒绝且两文件字节不变。无效变更也拒绝，独立资料可恢复。未覆盖卷别名全部形式。 |
| 749-R5 | `src/Core/Core.D_Nav.cs` | `tests/launch/BrowserProfiles.cs` 206–229 行。扣住旧窗口回执时当前可见页可立刻返回，迟到回执不改变顶栏，首选隐藏后改选可见页。使用合成 CDP 回执。 |
| 749-H2 | `src/Core/Core.D2_Crm.cs` | `tests/launch/Program.cs` 2384–2400 行。独占锁使读取抛 IOException，主文件和坏件归档数量不变，解锁后从旧副本恢复并隔离损坏主表。未覆盖持续读写争用。 |
| 749-H3 | `src/Config.cs` | `tests/launch/Program.cs` 2334–2357 行。旧明文含重复属性、损坏编码或错误类型时读取副本，保留原字节、未知字段和表情，坏快照不得还原。不代表所有历史格式均可修复。 |
| 749-H5、761-I1 | `installer/Save-UpgradeFiles.ps1` | `tests/upgrade-panel-flag.ps1` 45–62 行。允许读但不允许替换的文件锁须在任何回退前拦住，DLL 和页面都不变，解锁后完整恢复。未覆盖预检后新增锁。 |
| 749-S1 | `src/SignalPanel/PanelStore.cs` | `tests/signal-panel-store/Program.cs` 109–130 行。缺主表时先恢复再添加，副本损坏不建主表且禁编辑，错配资料目录也不能复原。未模拟外部并发改副本。 |
| 749-S2 | `src/SignalPanel/PanelData.cs` | `tests/signal-panel-store/DataTests.cs` 298–317 行。迁移并清理后删除新主表，再从副本读取独立导入账号，要求导入行、外部标记原样保留并清除旧受管根目录。未实际跨物理磁盘迁移。 |
| 755-W2、761-W4 | `src/Core/Core.O_Lift.cs` | `tests/launch/WindowReady.cs` 231–256 行。停泵时拖动须在一秒内返回且不动前台或归属，恢复后收回并遮挡，结束后清理状态和布局。Windows 辅助窗口无法覆盖真实客户端输入法组合。 |
| 761-D05 | `src/Modules/Maintenance.cs` | `tests/launch/StorageSnapshots.cs` 164–184 行。客户表为 null 或数组、单条跟进为 null、同号跟进重复时拒绝恢复，原配置保持，合法空表仍能过。未穷举字段的业务语义。 |
| 761-D06 | `src/Modules/PatchStore.cs` | `tests/launch/StorageSnapshots.cs` 304–321 行。MergeLegacy 拒绝坏行且不落入旁支字段，同号异文合并保留两版跟进和旧名称，重跑结果一致。未走真实扩展存储读取。 |
| 761-D13 | `src/SignalPanel/PanelApp.Background.cs` | `tests/signal-panel-store/BackgroundTests.cs` 74–111 行。分别在更新前、等待、扫描中和桌面恢复后停止，比较重启清单和待开桥队列，随后更新仍能恢复两个账号。时钟与安装状态受控。 |
| 761-D12 | `src/Core/Core.SignalFollowup.cs` | `tests/launch/Program.cs` 920–938 行。空客户、坏来源或基线拒绝合并，缺项仍与坏行区分，网页桥原记录不动，明确清空仍可删除。未连接真实双端会话。 |
| 761-B1 | `src/SignalBridge/ContactStore.cs` | `tests/signal-panel-store/BridgeDiffTests.cs` 450–477 行。损坏联系人和待迁移旧标识在 Node 与 C# 两端均须失败，坏输入不能清除其他联系人的已有姓名。未运行真实资料迁移。 |
| 761-B2 | `src/SignalBridge/NotesStore.cs` | `tests/signal-panel-store/BridgeDiffTests.cs` 469–477 行。损坏、重名和坏文件头的备注双方返回 409，合法 BOM 和正文替代字符仍保留。该组主要比回执，原始字节另见 779-D3。 |
| R02 | `src/Modules/PatchStore.cs` | `tests/launch/StorageSnapshots.cs` 261–284 行。另一页先保存语言偏好后，旧整包修订的撤销和导入都抛错且当前快照不变。顺序交错可控，未覆盖进程中断。 |
| R03 | `src/Core/Core.W4_Release.cs` | `tests/launch/BrowserProfiles.cs` 313–356 行。释放在途时右键和侧栏不能消费 releasedKeys，模拟外开失败后复位并可重试。没有真实独立浏览器接管。 |
| R06 | `src/Core/Core.W4_Release.cs` | `tests/launch/BrowserProfiles.cs` 280–305 行。正常只补缺页，端口移除后迟到列表不补开，端口复用且列表换代时只完成首项。以替身观察 Open 调用。 |
| 769-W1 | `src/Core/Core.GoogleTranslate.cs` | `tests/launch/GoogleMini.cs` 118–157 行。重叠窗口交替激活及主动置前共十二轮，检查翻译窗层级、非全局置顶、前台及文本框焦点。窗口是真实 WinForms，非第三方浏览器进程。 |
| 769-S2 | `src/SignalPanel/PanelData.cs` | `tests/signal-panel-store/StabilityTests.cs` 278–310 行。存在嵌套账号时禁止删除和迁移，检查子目录标记、删除登记、迁移目标和位置指针。名称相似的独立兄弟目录可单独清理。未模拟清理中途移动资料。 |
| 769-I1 | `installer/Save-UpgradeFiles.ps1` | `tests/upgrade-panel-flag.ps1` 64–92 行。文件位置出现目录、父目录位置出现文件，分别阻止覆盖，早先 DLL 和冲突文件保留，解除冲突后可重试。未穷举特殊卷行为。 |
| 769-H2 | `src/Core/Core.J_AdsProc.cs` | `tests/launch/BrowserProfiles.cs` 95–122 行。同名两个隔离进程，只终止登记的实例，重复结束也不伤另一个。未验证第三方客户端多进程树结构。 |
| 769-G4 | `src/Core/Core.M_Ipc.cs` | `tests/launch/Program.cs` 333–351 行。注入持久化错误后全局与单窗口开关还原，序列化结果和 greenFor 保持，成功重试才生效。该段没有打开真实站点检查注入。 |
| 769-S3 | `src/SignalPanel/PanelApp.Background.cs` | `tests/signal-panel-store/BackgroundTests.cs` 266–285 行。模拟安装仍在运行及文件稳定期，既有账号按目录重开，已关账号不重开，更新器默认进程退出而手动启动者保留。未执行真实 Signal 更新。 |
| 769-D4 | `src/Modules/Maintenance.cs` | `tests/launch/Program.cs` 2214–2233 行。临时目录联接下轮转须抛错，外部旧副本不得被改写或列出。未在轮转中途切换目录。 |
| 769-S5 | `src/SignalPanel/PanelAccounts.cs` | `tests/signal-panel-store/AccountTests.cs` 109–129 行。同账号名但工作目录不同，即使运行表登记对方 PID 与启动时间，停止单进程和 StopOne 后对方仍存活并持有端口。使用测试服务进程。 |
| 769-H3 | `src/Core/Core.Downloads.cs` | `tests/launch/Program.cs` 1629–1686 行。模拟同名双下载和重复回执，验证窗口无模态阻塞、进度与落盘名、连接隔离、锁屏拒选、解锁定位、已移走文件和活跃任务保留。未打开真实文件管理器。 |
| 769-S6 | `src/SignalBridge/BridgeAdultGifs.cs` | `tests/signal-panel-store/AdultGifTests.cs` 91–107 行。受限原词和译后词均阻止外部请求，翻译只调用一次，建议结果须只保留允许项。使用固定样本，未证明词表完备。 |
| 769-Q4 | `src/SignalBridge/BridgeLan.cs` | `tests/signal-panel-store/LanTests.cs` 69–76、104、236–241 行。初启和移除证书后重启均检查系统监听端点只有 IPv4 回环地址。仅约束 loopbackOnly 测试模式，未开启正式共享或修改防火墙。 |
| 779-D1 | `src/Core/Core.D2_Crm.cs` | `tests/launch/StorageSnapshots.cs` 68–110 行。损坏窗口的基线被隔离，空表不能删客户，健康窗口仍区分字段缺失和明确清空。复读修复数据稳定，未同时驱动真实多窗口写入。 |
| 779-W2 | `src/Core/Core.F1_Tabs.cs` | `tests/launch/WindowReady.cs` 136–228、310–326、445–460 行。有无刚完成下载均遍历巡检、直接显隐、停放、停靠、恢复显示、快速切换、主题七路。停泵计时、恢复后的显隐及前台需满足断言。未覆盖真实多屏焦点竞争。 |
| 779-W3 | `src/Core/Core.GoogleTranslate.cs` | `tests/launch/GoogleMini.cs` 83–116、158–167 行。外部最大化窗应遮住工具，主窗最小化时工具仍独立可见，反复对齐后不抢前。未覆盖跨桌面或多屏缩放差异。 |
| 779-W4 | `src/Host/Bridge.cs` | `tests/launch/WorkspaceReplies.cs` 23–29、55–87 行。同一 WebView 重载后旧结果到达仍为 pending，新结果 current 才生效。同页逆序回执也各归其位。未模拟 WebView 进程崩溃重建。 |
| 779-D3 | `src/SignalBridge/ContactStore.cs` | `tests/signal-panel-store/StabilityTests.cs` 317–357 行。转义后同名的记录键、重复姓名字段、旧备注重名和备注头重复版本均须拒绝覆盖，核对原字节和新目标是否存在。修好后验证 Adopt、写入及表情预览。备注还涉及 NotesStore.cs，未模拟外部换文件。 |
| 779-D4 | `src/SignalPanel/PanelApp.Accounts.cs` | `tests/signal-panel-store/StabilityTests.cs` 364–407 行。恢复早期空表后新建账号，不可复用旧名称或编号，不可读到原联系人与备注，旧五种目录标记均应保留。译文、转写和共享数据只以文件标记验证隔离。 |
| 779-W5 | `src/Core/Core.NavActions.cs` | `tests/launch/WindowReady.cs` 368–384 行。并发及重复关闭只有首项成功，待消失的页不能充作保留页，最后一页和切走后的旧页不能关闭，明确拒绝后可重试。浏览器命令由替身应答。 |
| 779-W6 | `src/Core/Core.N_ResourceGate.cs` | `tests/launch/WindowReady.cs` 421–435 行。两次拒绝须两次弹窗，明确同意后一分钟内复用，模拟过期再次询问，同时检查重入和默认按钮。未施加实际内存压力。 |
| 779-I1 | `installer/Save-UpgradeFiles.ps1` | `tests/upgrade-panel-flag.ps1` 94–127 行。两种共享方式锁住面板标记及单独锁住页面时，程序、页面和面板选择不混写，释放后可恢复旧面板。未调用真实安装器。 |
| 779-D8 | `src/SignalPanel/StartQueue.cs` | `tests/signal-panel-store/BackgroundTests.cs` 74–90、112–121 行。替换资料路径或编号后旧更新恢复不得继续，排队中的网页桥在执行前再次核对身份并报资料变化。未在真实客户端初始化中途换目录。 |
| 779-D9 | `src/SignalPanel/PanelAccounts.cs` | `tests/signal-panel-store/StabilityTests.cs` 416–432 行。七种坏资料号均在选客户端之前返回指定错误，合法整数与旧数字字符串可到达选择函数。选择器为替身，不启动客户端。 |
| 779-D10 | `src/SignalPanel/ChannelLibrary.cs` | `tests/signal-panel-store/BridgeDiffTests.cs` 53–75 行。无效 UTF-8 或重名字段时两端读写均 409，核对主副本字节和文件数量，修复后可写入并推进修订。未模拟写入过程中外部修改。 |
| 779-W7 | `src/IdleConfigSaver.cs` | `tests/launch/NativeMigration.cs` 119–155 行。刷盘等待控件应答不占界面线程，一秒内完成应答，取消旧写入并保存新版后检查主副本及临时文件数量。采用受控刷盘回调，非实际慢盘数据。 |
| 779-D11 | `src/SignalPanel/PanelStore.cs` | `tests/signal-panel-store/StabilityTests.cs` 139–198 行。含或不含 BOM 的坏 UTF-8 阻止修改、迁移及坏副本恢复，修正后可重试。截断中文时仅允许与备份严格同前缀的碎片隔离恢复。未模拟双盘同时损坏。 |
| 779-I2 | `src/Core/Core.E_Signal.cs` | `tests/launch/NativeMigration.cs` 187–207 行。目标锁定时不得留下新增页或混合新旧资源，解锁后同步三项、旧页保存在副本、无临时文件，再同步零变化。未在正式相邻安装目录运行。 |
| 779-D15 | `src/SignalBridge/BridgeAdultGifs.cs` | `tests/signal-panel-store/AdultGifTests.cs` 263–298 行。共享入口看不到本机历史且不能删除，模拟发送后仅该账号内存中可见，另一共享账号及本机文件不变。以 lanAuth 调入口，未建立真实局域网链路。 |
| 779-D16 | `src/SignalBridge/BridgeAdultGifs.Media.cs` | `tests/signal-panel-store/AdultGifTests.cs` 299–315 行。锁住历史文件时删除返回 409 且列表保留，解锁重试后磁盘和另一桥均为空，损坏文件不得覆盖。独立实例未覆盖双进程同时写。 |
| 794-D1 | `src/Modules/DurableFile.cs` | `tests/securefile/Interrupted.cs` 47–70 行。共享冲突、只读、取消、模拟空间不足和中断后主副本均逐字节不变，暂存清除，重试后轮换正确。未实际写满磁盘。空闲保存另由 874-H2 补测。 |
| 794-D3 | `src/Core/Core.R_Theme.cs` | `tests/launch/DownloadBubble.cs` 7–32 行。已有和新建资料只关闭自动下载气泡，其他提醒与安全设置保留，未变文件被占用时无需重写。同名定位另见 769-H3，此段不检查真实气泡显示。 |
| 794-W6 | `src/Core/Core.EditorReader.cs` | `tests/launch/EditorReader.cs` 119–137 行。核对不同标签与提交状态、调用不含正文，句柄失效报错并释放，另一次核验可独立读取，导航切换上下文后再次释放。CDP 回执为合成。 |
| 794-G5 | `src/Core/Core.R2_Inject.cs` | `tests/launch/Program.cs` 669–685 行。合法 HTTPS 子域和会话路径可命中，裸域、协议变化、域后缀伪装和错误路径拒绝。此处按 URI 测匹配函数，未导航网站。 |
| 794-G7 | `src/Modules/PatchMonitor.cs` | `tests/launch/Program.cs` 485–494 行。50 个到期任务中末位可见页先检查，首批仅再加两个后台页。未覆盖持续过载下后台最长等待。 |
| 794-C5 | `src/SignalBridge/NotesStore.cs` | `tests/signal-panel-store/ReadDiffTests.cs` 298–318 行。跟进与备注任一被锁均检查旧值、修订和事件数，两者解锁后一次成功，模拟写入失败不能残留新备注。未覆盖回滚时再次介质故障。 |
| 794-S1 | `src/SignalBridge/BridgeSendApi.cs` | `tests/signal-panel-store/ReadDiffTests.cs` 239–255 行。三种残缺代理项在发送、编辑、中文复核及预览入口均 400 且桥调用为零，合法表情正常发送一次，翻译入口另拒坏串。未发真实消息。 |
| 874-H1 | `src/Core/Core.G_Chrome.cs` | `tests/launch/BrowserProfiles.cs` 359–419 行。隔离程序带真实分身参数，保护模式无注入管道不能接管，绿色可接管且切换前有归属限制。未跑 Chrome 单实例交接。 |
| 874-H8 | `src/Core/Core.S_Maint.cs` | `tests/launch/DataPageOwnership.cs` 7–42 行。无参默认当前分身，过期、键号不合、空号或漏参都无开页命令，合法指定仅对应连接创建目标。用合成 CDP 观察连接，未打开真实账号资料。 |
| 874-H9 | `src/Core/Core.BrowserGestures.cs` | `tests/launch/WindowReady.cs` 231–256、270–294 行。旧守护退出不影响当前拖动，当前进程退出清除四项状态并验证后续布局和前台，未安装真正的全局钩子。 |
