# 宿主及安装目录分段复核记录

覆盖以 build-874 至本轮独立分支实际读到的代码为准，首轮修复和对应云端证据见 [宿主专项](host.md)。全文表示两轮累计按代码段读完。只追过部分段落的记录起止行或函数，不能从这里推断其他代码或任何实测通过。阅读中没有执行本地测试、编译、安装或访问用户数据。

| 文件 | 已读范围 | 核对内容和异常边界 |
| --- | --- | --- |
| `Program.cs` | 全文 | 安装后等待退出、守护进程、命令行角色和主程序分派，启动异常路径。 |
| `frontend/adapters/composer/controls.js` | 全文 | 特殊按钮、对话框边界、外部表单关联和编辑器范围。 |
| `frontend/adapters/composer/media.js` | 全文 | 原生媒体分派、预览筛选、隐藏表单和文件切换。已反馈无媒体编号相册按钮可能缺少身份校验。 |
| `frontend/adapters/editor/native.js` | 全文 | 文件按钮仅在不存在文字、值、编辑器角色和额外元素时视作无配文。对照宿主读取器。 |
| `frontend/adapters/media-identity.js` | 全文 | 比较节点、附属属性、File 对象与来源，需保证选择集包含实际切换元素。 |
| `frontend/adapters/secondary.js` | 全文 | 编辑框与资料框区分、表情和换行引用、配文预览、选中态位于按钮上的场景。 |
| `frontend/adapters/signal-desktop.js` | 全文 | 暂存附件、图片加载、编辑路径与弹窗隔离、消息识别、对话可见性与延迟提示。 |
| `frontend/workspace/updates.js` | 全文 | 与宿主 releaseProgress 对照响应晚到及首次轮询，复核进行中任务重新查询及已准备包的版本比较。 |
| `installer/BeyondCommander.iss` | 全文 | 首次安装和覆盖安装、WebView2 依赖、现有链接识别及恢复、升级失败回退、静默卸载默认保留数据、用户确认后的清理范围。 |
| `installer/Build-WizardArt.ps1` | 全文 | 向导位图生成、尺寸、输出位置和 GDI 对象释放。 |
| `installer/Check-NativeSignalUpgrade.ps1` | 全文 | 进程路径匹配、只探测删除共享权限及失败后句柄释放。 |
| `installer/Close-CommanderForSetup.ps1` | 全文 | 程序路径、会话和角色筛选、退出等待。 |
| `installer/Prepare-SignalBridge.ps1` | 全文 | 对照 Node 准备、补丁应用先后、公共翻译脚本依赖、预渲染、失败退出码和临时目录边界。 |
| `installer/Restore-Previous.ps1` | 全文 | 手动回退固定 Build 401，不能等同于自动恢复上一版。 |
| `installer/Save-UpgradeFiles.ps1` | 全文 | 旧程序文件清单、路径和占用预检，文件级恢复不保证中途断电事务。 |
| `installer/ShortcutAppearance.ps1` | 全文 | 图标编码、临时文件、同名冲突、桌面和任务栏快捷方式目标匹配。 |
| `installer/SignalDesktopStart.ps1` | 全文 | 检查启动参数插槽、代理变量、运行状态缓存与账号冲突拒绝。 |
| `installer/SignalImport.ps1` | 全文 | 识别多个目录开关歧义、重复账号、用户确认后才尝试正常退出外部客户端。 |
| `installer/SignalLocations.ps1` | 全文 | 旧候选和扩展安装目录查找、签名检查差异。 |
| `installer/SignalNodeRepair.ps1` | 全文 | 兼容副本核验、临时文件原子替换及冲突处理。 |
| `installer/SignalStartup.ps1` | 全文 | 动态端口、进程归属和准备超时，异常时报错退出。 |
| `installer/SignalStatusBatch.cs` | 全文 | 八路并发以内、单秒本机只读查询，非法端口或请求失败留空。 |
| `installer/SignalTrayPresenter.cs` | 全文 | PowerShell 兼容托盘与 C# 版本对照，检查图标识别、绘制资源回收、窗口销毁后消息投递。 |
| `installer/SignalUpdateIndex.cs` | 全文 | 主进程目录参数分组与账号引用，兼容旧无引号路径，未做真实进程试验。 |
| `installer/SignalUpdateWatch.ps1` | 全文 | 旧版 PowerShell 轮询、三分钟活动窗口、安装器退出后稳定期、默认目录保留和重连。 |
| `installer/Test-FirstInstall.ps1` | 全文 | 公开目录中的普通用户安装、分发散列及排除文件、主窗口和 WebView2、限定 SID 的进程树善后。 |
| `installer/Test-FirstInstallRunner.ps1` | 全文 | 仅托管 runner，清点 stage 与额外脚本，核对首次启动、面板释放、临时用户和目录删除。 |
| `installer/Test-RunningUpgrade.ps1` | 全文 | 运行中升级与中断回滚、独占旧文件、保留配置和账号路径、快捷方式、卸载与重装，以及面板二次覆盖。 |
| `installer/Test-Wizard.ps1` | 全文 | 页面文字和截图须取自同一页，逐页有等待上限，完成时回收安装进程。 |
| `installer/Update-RunningBridge.ps1` | 全文 | 升级日志写盘后停进程，恢复前核对旧账号名、dataDir 和端口，不明面板或存储迁移时中止。 |
| `installer/Update-SignalTrayTiming.ps1` | 全文 | 唯一锚点替换、版本重复应用和原始内容校验。 |
| `installer/Verify-WebView2.ps1` | 全文 | 持有只读文件到签名验证和安装进程退出后，安装器退出码上报。 |
| `installer/install-voice-runtime.ps1` | 全文 | 检查本地候选与下载回退、签发组织、是否需要重启和临时文件清理。 |
| `installer/lang/ChineseSimplified-minimal.isl` | 全文 | 中文区域与代码页声明，缺少文案依赖编译期默认值。 |
| `installer/lang/ChineseSimplified-partial.isl` | 全文 | 核对中文向导、安装卸载提示、变量和换行占位符。 |
| `installer/media-format.js` | 全文 | 帧数判断、片段长度和大小上限、编码器回退、临时目录及并发标记释放。 |
| `installer/media-result.patch` | 全文 | 区分素材来源、占用、大小和不支持的动图，响应不含转换器诊断原文。 |
| `installer/panel-services.mjs` | 全文 | 只转发清单内服务，按请求长度和并发限制，管道关闭与客户端取消后清理。 |
| `installer/signal-adult-gif-search.patch` | 全文 | 检索词、译文及候选名单过滤，404 和未知布局的处理，嵌套列表与回归桩。仅阅读代码。 |
| `installer/signal-branding.patch` | 全文 | 标题、登录页、导航和诊断报表文案。校对失败说明和当前通道重试策略。 |
| `installer/signal-draft-recovery.patch` | 全文 | 未确认草稿独立排队、附件读取计数及编辑中禁发、单次查看约束和转发附件不完整时整条失败。 |
| `installer/signal-durable-writes.patch` | 全文 | JSON 重复键筛查、UTF-8 严格读取、联系人版本检查和备注写前验证与刷盘。 |
| `installer/signal-dynamic-port.patch` | 全文 | 每次连接前读取实际端口，端口变化触发恢复、关闭时清定时器。 |
| `installer/signal-followup-layout.patch` | 全文 | 根据窗口宽度调整资料栏占位，引用气泡最小宽度和样式版本。 |
| `installer/signal-image-names.patch` | 全文 | 仅处理外发副本名称，区分图片与其他文件并检查正文及附件名断言。 |
| `installer/signal-isolated-context.patch` | 全文 | 页面路径与调试端口、隔离环境排序、已确认候选和重载失效。对照原生 CdpClient 的实现。 |
| `installer/signal-local-info.js` | 全文 | 城市输入、并发上限、缓存失效、第三方查询失败的部分结果，未调用外部接口。 |
| `installer/signal-message-kinds.patch` | 全文 | 新消息类型格式化、名片隐私、投票计票、过期置顶、贴纸 ready 与失败回退、路由缓存和合成测试。 |
| `installer/signal-message-window.patch` | 全文 | 150 条初始窗口、100 条扩展、查找历史无上限参数及对应模拟断言。 |
| `installer/signal-overlay.patch` | 全文 | 包版本与界面版本一致，旧入口移除项和安装准备阶段的文件清理对照。 |
| `installer/signal-quote-chinese.patch` | 全文 | 排除原引用，正文、附件配文和预览仍独立判断，复核对应原生队列测试。 |
| `installer/signal-recent.patch` | 全文 | 常用列表本地与共享隔离、并发写锁、损坏文件保留和删除失败重试。旧 Node 进程异常退出后残留锁未见超期清理。 |
| `installer/signal-tests/chat-split.test.mjs` | 全文 | 逐条顺序和次数、分卷方式、格式化器复用、ZIP 中央目录计数和各卷数据校验。 |
| `installer/signal-translation-accuracy.patch` | 全文 | 通道提示与仅同通道重试、混元排队和中止解锁、错误链及输出清洗、前后端时限和模拟请求。 |
| `installer/signal-window-input.patch` | 全文 | 指针拖动、失焦、键盘组合和重复按键、通话事件的顺序及通知关闭、未读总数。 |
| `installer/start-panel.vbs` | 全文 | 程序和标志同时存在才启动原生面板，否则启动兼容脚本。 |
| `src/Cdp.cs` | 全文 | 管道和 WebSocket 生命周期、等待字典、回调移除和大帧内存复用。单条大小限制不等于整个队列有界。 |
| `src/Config.cs` | 全文 | 读取配置与备份、坏值、默认设置、未知字段兼容。 |
| `src/Core/Core.A_Base.cs` | 全文 | 配置保存代次、最近打开清单、剪贴板和外部调用。 |
| `src/Core/Core.B_Win32.cs` | 全文 | 进程组、输入目标、枚举、嵌入、停靠与还原。异步关闭仅发请求，不能据此判断进程已退出。 |
| `src/Core/Core.BrowserGestures.cs` | 全文 | 前台和编辑意图复核、钩子窗口清单同步、发送队列、进程重启及守护进程意外退出时的拖动收尾。 |
| `src/Core/Core.C_Engines.cs` | 全文 | 本地请求与网络代理分离、Signal 巡检批次、Ads 串行请求和短页删除边界，面板启动回退。 |
| `src/Core/Core.D2_Crm.cs` | 全文 | 修订合并、并发更新、刷新与关机前写入，沿共享写队列追踪。 |
| `src/Core/Core.D3_Ext.cs` | 全文 | 配置目录与后台页合并，扩展弹窗后台打开、临时页重试及 finally 关闭。 |
| `src/Core/Core.D_Nav.cs` | 全文 | 连接重试、跨页面测量判定、会话缓存、固定标签检查、主题探测。 |
| `src/Core/Core.Downloads.cs` | 全文 | 按连接区分下载、同名文件、取消与打开已丢失文件。 |
| `src/Core/Core.DraftVerification.cs` | 全文 | 复核主体、隐藏字段、模型与正文一致性及文件按钮例外。与前端逐项核对 uploadOnly 必须只含一个可用文件输入且无文字、按钮值或编辑器标记。 |
| `src/Core/Core.E_Signal.cs` | 全文 | 桥同步版本判断与逆序回退、面板读合并、启动重试、去重及混元启动入口。 |
| `src/Core/Core.EditorReader.cs` | 全文 | 缓存远程函数，失败释放句柄，本次不能切换上下文后再放行。 |
| `src/Core/Core.F1_Tabs.cs` | 全文 | 启动快照、锁定内容、选择和按槽位复核标签。 |
| `src/Core/Core.F2_Layout.cs` | 全文 | 焦点、重试、停放和重新嵌入、忙窗口退避、禁止激活恢复、外部窗口移交。 |
| `src/Core/Core.F3_Cover.cs` | 全文 | 弹窗遮挡、受管窗口筛选和监视停用。 |
| `src/Core/Core.F4_Hold.cs` | 全文 | 窗口就绪、异步页面探测与切换期间覆盖解除。 |
| `src/Core/Core.G_Chrome.cs` | 全文 | 首次启动、普通和绿色模式、私有管道、旧进程、失败提示。受保护窗口拒绝按 PID 接管。 |
| `src/Core/Core.GoogleTranslate.cs` | 全文 | 独立工具窗状态、多页面按钮同步、窗口归属及外部应用在前台时不调整顺序。 |
| `src/Core/Core.GreenMode.cs` | 全文 | 单窗口例外和全局设置、连接与刷新行为。 |
| `src/Core/Core.H_Ads.cs` | 全文 | 去重、开窗、查 PID、调试连接和重试、编辑器与新环境监听。空调试地址的实际情况仍待核实。 |
| `src/Core/Core.I_Caption.cs` | 全文 | DC、位图、区域句柄所有权，异步采样回写前验证焦点、DPI、坐标与主题。 |
| `src/Core/Core.InputWake.cs` | 全文 | 输入焦点复核、切换输入法、定时恢复和有限次退避。 |
| `src/Core/Core.J_AdsProc.cs` | 全文 | 隐藏进程启动参数和存活校验。 |
| `src/Core/Core.K_Poll.cs` | 全文 | 轮询降频、窗口查找和超时。Ads、比特与自启动 Chrome 退出处理有别。 |
| `src/Core/Core.L_Window.cs` | 全文 | 显示参数、WebView 重建、焦点、DPI、退出、安装前保存及失败回退。 |
| `src/Core/Core.LocalModel.cs` | 全文 | 宿主安装升级、散列、取消、子进程与日志回收。独立端口探测及健康检查的迟到回写和并发卸载见下文。 |
| `src/Core/Core.M_Ipc.cs` | 全文 | 绿色设置持久化和失败回滚，创建 Chrome 及通知设置和后台策略。 |
| `src/Core/Core.N_ResourceGate.cs` | 全文 | 多开提醒的内存阈值、CPU 连续采样、用户拒绝及时间回拨后重问。 |
| `src/Core/Core.NavActions.cs` | 全文 | 固定页恢复、停留 URL 采集、forgetNavTarget 与其他关页路径对比。 |
| `src/Core/Core.NavIcons.cs` | 全文 | 并发上限、大小约束和 CDP 流释放。 |
| `src/Core/Core.NotificationCard.cs` | 全文 | 静默、锁定、错误弹窗和重复告警控制。 |
| `src/Core/Core.O_Lift.cs` | 全文 | 切换窗口归属失败时原位回退、状态变更和非激活恢复。 |
| `src/Core/Core.P_Res.cs` | 全文 | 共享进程内存去重、聊天与回环地址保护、深度冻结中断恢复、低内存节流。 |
| `src/Core/Core.PageRecovery.cs` | 全文 | 仅本地错误页、监听端口、刷新上限，异步查询后再次检查实际 URL。 |
| `src/Core/Core.PatchDocuments.cs` | 全文 | 文档识别、补丁注册和已注入脚本处理。 |
| `src/Core/Core.PatchHealth.cs` | 全文 | 聊天站点判定、补丁双重就绪、重连、重注入和手动刷新边界。 |
| `src/Core/Core.PatchMessages.cs` | 全文 | 宿主消息路由、对应会话和区域检查，沿正文核验追踪调用。 |
| `src/Core/Core.PatchMigration.cs` | 全文 | 旧扩展迁移、缺失存储与迁移状态写入。存储异常仍有现场风险。 |
| `src/Core/Core.PatchStorage.cs` | 全文 | 设置白名单、每个环境密钥覆盖、送达时页面归属和代次复核、站点气泡缓存订阅。 |
| `src/Core/Core.Q_Ipc2.cs` | 全文 | 分组、图标、目录、接入接口、按窗口句柄添加外部标签，任务栏图标释放。 |
| `src/Core/Core.R2_Inject.cs` | 全文 | 页面生命周期、执行上下文切换、注入与连接断开的退出条件。 |
| `src/Core/Core.R_Theme.cs` | 全文 | 连接监听、目标销毁清理、重设主题、延迟任务、设置页关闭。目标销毁和会话脱离不能等同。 |
| `src/Core/Core.Release.cs` | 全文 | 自动更新资产、安装凭据、取消及校验、退出等待、缓存删除范围。 |
| `src/Core/Core.ReleaseCheck.cs` | 全文 | 最新与固定版本地址、API 限流、公开发布页回退和摘要来源。 |
| `src/Core/Core.ReplyReminder.cs` | 全文 | 提醒分组、重复通知控制与配置联动。 |
| `src/Core/Core.S_Maint.cs` | 全文 | 备份保护和更新 IPC，外部下载使用公开仓库最新地址。 |
| `src/Core/Core.SignalDesktop.cs` | 全文 | 账号路径绑定、面板导入与新建、Electron 独立环境唯一性、页面重载、健康失联时交还与快捷方式。 |
| `src/Core/Core.SignalFollowup.cs` | 全文 | 账户及会话绑定、备注和跟进记录三方合并、字节容量、版本冲突和本地改变时丢弃迟到回写。 |
| `src/Core/Core.SignalLaunch.cs` | 全文 | 再连接只认已有窗口，调试目标路径、进程和账号核验，托盘遮罩、恢复显示及绿色模式。 |
| `src/Core/Core.SignalTranscript.cs` | 全文 | 预览与主动读取分离，消息去重、过期及删除过滤、游标防重、账号和会话复核、分卷、临时文件发布。 |
| `src/Core/Core.SignalWallpaper.cs` | 全文 | 图像格式与长度、透明窗口归属、页面对象绑定及释放。相同帧并发解码时潜在重复 Bitmap 分配未实测。 |
| `src/Core/Core.T_Menu.cs` | 全文 | 右键窗口失焦与恢复、请求号过滤、多显示器尺寸、WebView2 来源核验、超时回退。 |
| `src/Core/Core.TabLifecycle.cs` | 全文 | 选择、候选、登记和移除。复核两个移除入口归还临时主题样式，按 PID 复核，不清除原有禁止激活属性。 |
| `src/Core/Core.ThemePresentation.cs` | 全文 | 主题激活保护的保存和恢复、确认回执与事务终止。窗口先被移除时不再依赖晚到的通知。 |
| `src/Core/Core.U_Bit.cs` | 全文 | 客户端预热、登录提醒、窗口去重与参数降级。只允许明确业务拒绝触发重试。 |
| `src/Core/Core.Unread.cs` | 全文 | 计数聚合、标题前后缀、Signal 多窗口去重及非 ASCII 十进制数字处理。 |
| `src/Core/Core.UnreadCard.cs` | 全文 | 卡片镜像端口去重、静音、摘要归属、联系人长度和失效保护，悬停计时与对象回收。 |
| `src/Core/Core.UnreadSample.cs` | 全文 | 按页面统计基线，下降待二次采样，同总数但分布发生变化时更新。 |
| `src/Core/Core.V_Main.cs` | 全文 | 实例占用、初始化顺序、就绪后启动与退出控制。 |
| `src/Core/Core.W2_Shortcut.cs` | 全文 | 分身目录身份、浏览器存在检查和快捷方式异常返回。 |
| `src/Core/Core.W3_SignalKeys.cs` | 全文 | 通道库版本与响应解析、来源指纹、代理配置排除、串行写及下次健康重试。 |
| `src/Core/Core.W4_Release.cs` | 全文 | 按工作区互斥释放、端口和引用绑定、收回前关闭独立进程及补开标签边界。 |
| `src/Core/Core.W6_Listen.cs` | 全文 | 录音启动、静音和中断、依赖安装验签、作业取消与过期结果隔离。没有实际录音。 |
| `src/Core/Core.W_AiKeys.cs` | 全文 | 全局通道冲突对齐、保留联系人选择、Signal 字段独立版本、写盘与页面确认。 |
| `src/Core/Core.WorkspaceLifecycle.cs` | 全文 | 分身删除、手动与自动启动、会话恢复和释放记录。 |
| `src/Core/NotificationText.cs` | 全文 | 表情索引和字体摘要校验、字素边界、每批 32 区域测量、裁剪与图像释放。 |
| `src/Core/Tab.cs` | 全文 | 窗口所有权同时依赖非零句柄、初始 PID 和当前窗口 PID。 |
| `src/CrashInfo.cs` | 全文 | 运行标识、事件筛选时限、扫描数量、渲染缓冲和句柄释放。未读取系统日志。 |
| `src/DiagnosticPrivacy.cs` | 全文 | 面板事件类型白名单，正文仅统计长度和中文提示。 |
| `src/Friendly.cs` | 全文 | 聚合异常解包、中文和本地化系统错误、权限与超时边界。 |
| `src/Guard.cs` | 全文 | 进程退出确认、正常与异常退出差异、窗口恢复样式、无响应跳过。异常强制终止中的草稿未现场核实。 |
| `src/Host/BrandControls.cs` | 全文 | 主题选取、控件抗锯齿、字体后备、WM_SETFONT 句柄替换和销毁、路径画刷回收。 |
| `src/Host/BrandDialog.cs` | 全文 | 原生弹窗线程、长文滚动、默认与取消按键、父窗失效、系统后备与菜单绘制。 |
| `src/Host/Bridge.cs` | 全文 | 检查文档 ID、等待队列、非当前页面回执不复用。 |
| `src/Host/BrowserRegion.cs` | 全文 | 视口与标题栏边界、圆角区域和 GDI 回退。 |
| `src/Host/GoogleTranslateWindow.cs` | 全文 | 独立 WebView2、私人目录、来源限制、导航重试、解绑和关闭。 |
| `src/Host/GuardClient.cs` | 全文 | NativeAOT 组件加载、资源编号、版本匹配和失败处理。 |
| `src/Host/MainForm.Messages.cs` | 全文 | 输入焦点归属、网页消息源与文档标识、页面替换后的回执隔离。 |
| `src/Host/MainForm.Web.cs` | 全文 | 导航限制、就绪超时、进程故障、控件重建与旧资源释放。 |
| `src/Host/MainForm.cs` | 全文 | 窗口样式、消息处理、缩放、遮罩、最小化、托盘与会话关闭。 |
| `src/Host/ThemeCurtain.cs` | 全文 | 主题遮罩定位、异步代次、超时、裁剪恢复和销毁。 |
| `src/Host/TrustedUi.cs` | 全文 | 虚拟主机来源、资源清单与完整性检查。 |
| `src/Host/WindowIntent.cs` | 全文 | 前后台归属、输入焦点一致和停靠标记。 |
| `src/IdleConfigSaver.cs` | 全文 | 先写临时文件，代次过期即放弃，保留主文件被占用时的上一版备份。复核 Flush 有界重试。 |
| `src/Js.cs` | 全文 | 消息派发、定时器、UI 调度、JSON 兼容，核对 IsTrue 和 IsFalse 都按布尔类型判定。 |
| `src/Log.cs` | 全文 | 摘要脱敏、内存上限、异常去重、批次刷新互斥、滚动和启动前失败提示。 |
| `src/Modules/AiBalance.cs` | 全文 | 同站路径及格式验证、并发上限、超时和限额响应分支。 |
| `src/Modules/AiKeys.cs` | 全文 | 缓存与原文件一致性、损坏即停写、跨站变更加凭据、代理路由池生命周期、旧页面回写时剥离覆盖键。 |
| `src/Modules/AiModels.cs` | 全文 | 旧配置及代理选择、模型清单字段和非文本过滤、异常状态与响应容量上限。 |
| `src/Modules/AppLock.cs` | 全文 | 锁配置读取提交、失败处理、锁定状态与输入边界。 |
| `src/Modules/BackgroundSaver.cs` | 全文 | 环境内存归属、活动窗口与后台策略。 |
| `src/Modules/BitBrowser.cs` | 全文 | 本机地址、POST 回执、分页完整性、关闭确认、路径发现。空对象不再视作可重试业务错误。 |
| `src/Modules/CrmBaselines.cs` | 全文 | 客户资料基线生命周期和保留限制。 |
| `src/Modules/CrmWriter.cs` | 全文 | 串行化提交、失败回执和同步收尾。 |
| `src/Modules/CurrentSystemProxy.cs` | 全文 | 环境代理优先、回环旁路、手动列表和自动脚本、WinHTTP 字符串释放。 |
| `src/Modules/DesktopShortcut.cs` | 全文 | Unicode COM 调用、路径末尾处理、临时文件覆盖或无冲突另存、COM 释放。 |
| `src/Modules/DialogCover.cs` | 全文 | 窗口层级变化、异步隐藏、监视器过滤和计时器停止。 |
| `src/Modules/DownloadFiles.cs` | 全文 | 下载目录、文件名、同名冲突和临时文件交付。 |
| `src/Modules/DragGuard.cs` | 全文 | 输入法前台观察、快捷键、鼠标路由、宿主离开后清理。 |
| `src/Modules/DurableFile.cs` | 全文 | 落盘、原子替换、旧备份保留及失败回退，核对同步和异步回退分支。 |
| `src/Modules/ExtensionManifests.cs` | 全文 | 配置与磁盘回退、禁用记录、语言目录校验及本地化名称选择。 |
| `src/Modules/FastDownloader.cs` | 全文 | 单流、分段与断点元数据、请求时限、取消和完整性回调。新增用例核对同大小残损分块。 |
| `src/Modules/LoopbackRecorder.cs` | 全文 | WASAPI 设备初始化、格式检查、无声采样、混音与相位、内存上限、设备移除及 COM 回收。异常帧数路径在缓冲释放块之前，设备异常时未实测。 |
| `src/Modules/Maintenance.Diagnostics.cs` | 全文 | 日志尾部限长、旧日志事件白名单、版本与状态字段筛选，未接触真实诊断材料。 |
| `src/Modules/Maintenance.cs` | 全文 | 备份、恢复清单、路径链接、轮换和异常恢复日志。 |
| `src/Modules/MsRuntime.cs` | 全文 | 依赖下载下限、系统验签与组织核验、非托管资源释放。未运行安装器。 |
| `src/Modules/NavIconCache.cs` | 全文 | 缓存容量、失败负缓存和按主机标识缓存。 |
| `src/Modules/PatchMonitor.cs` | 全文 | 弱引用记录、重检查使旧回执无效、告警阈值、前台优先和后台跳过。 |
| `src/Modules/PatchStore.cs` | 全文 | 迁移、读写、删除和错误退让，文件锁定下同名重建仍需验证。 |
| `src/Modules/PatchTransport.cs` | 全文 | 按通道排队、参数兼容与 429 重试、重定向后的请求头和响应大小限制、内存缓冲回收。 |
| `src/Modules/SecureFile.cs` | 全文 | 存储格式兼容、无效内容与备份处理。 |
| `src/Modules/SharedReads.cs` | 全文 | 重复读取合并和失效路径。 |
| `src/Modules/SharedReplies.cs` | 全文 | 共享回复离线迁移、冲突合并与管道传输。 |
| `src/Modules/ShortcutAppearance.cs` | 全文 | 多大小 ICO、快捷方式路径和参数匹配、重名保护及 STA 后台任务。 |
| `src/Modules/Small.cs` | 全文 | 任务并发和取消、工作目录检验、文件身份和批量创建。 |
| `src/Modules/SpeechArchive.cs` | 全文 | 私有阶段目录、组件和完整性固定、重解析点拒绝、不覆盖已有目录。 |
| `src/Modules/ThemeCoordinator.cs` | 全文 | 主题串行调度、请求失效、超时、最终释放。 |
| `src/Modules/ThemeJs.cs` | 全文 | 主题策略限制、不同 Chromium 回调布局、超时移除监听及兼容读回检查。 |
| `src/Modules/WindowGroup.cs` | 全文 | 手势坐标转换、窗口摆放请求合并、按代次丢弃已失效回调。 |
| `src/Modules/WorkspaceTray.cs` | 全文 | 托盘先建立再隐藏、标题截断和失败恢复、窗口关闭后释放菜单与图标。 |
| `src/Native.cs` | 全文 | 核对进程命令行归属、扩展样式常量及 Win32 读写。 |
| `src/NativeGuard/BeyondGuard.csproj` | 全文 | 构建资源清单、NativeAOT 编译目标与 ABI 输入。 |
| `src/NativeGuard/Exports.cs` | 全文 | 资源编号、长度限制、无效输入与异常返回约束。 |
| `src/Paths.cs` | 全文 | ROOT 跟随可执行程序目录，数据目录和 WebView2 路径有独立回退。模型回归据此隔离测试进程。 |
| `src/Perf.cs` | 全文 | 消息队列、计时器、CDP 与 IPC 聚合阈值、每轮清空和上下文派发计时。 |
| `src/PinnedTabs.cs` | 全文 | 固定页恢复 URL、登录跳转过滤、同址多页歧义、图标白名单、移动和取消。 |
| `src/SignalBridge/BridgeAdultGifs.Matching.cs` | 全文 | 来源、类型和文件头对应关系、文本归一化、数值和文件名边界。 |
| `src/SignalBridge/BridgeAdultGifs.Media.cs` | 全文 | 文件大小和类型、跨进程锁内重读、损坏历史不覆盖和发送结果独立。 |
| `src/SignalBridge/BridgeAdultGifs.Providers.cs` | 全文 | 令牌时效、结果匹配与分页、搜索响应限额、元数据查询与预览备选。 |
| `src/SignalBridge/BridgeAdultGifs.cs` | 全文 | 来源跳转、受限词拦截、局域网缓存隔离、配文和引用检查、换号拦截。 |
| `src/SignalBridge/BridgeAttachmentWriter.cs` | 全文 | 写入接口引用唯一性、作用域次数限制、安装确认和 finally 清理 CDP 对象组。 |
| `src/SignalBridge/BridgeEvents.cs` | 全文 | 事件按账号广播、订阅缓冲上限、慢读断开、心跳与关闭取消顺序。 |
| `src/SignalBridge/BridgeFollowup.cs` | 全文 | 桌面和网页资料绑定、读后重新确认账号和联系人、备注冲突和变更通知。 |
| `src/SignalBridge/BridgeGiphy.cs` | 全文 | 密钥格式和写锁、响应上限、分段搜索、附件格式和发出前上下文复核。 |
| `src/SignalBridge/BridgeHost.cs` | 全文 | 环境参数、预编译脚本准备、账号端口归属、主循环退出及连接清理。 |
| `src/SignalBridge/BridgeHttp.cs` | 全文 | 并发与事件槽位、请求中止、静态文件边界、上限响应与停机。 |
| `src/SignalBridge/BridgeIdioms.json` | 全文 | 对照术语消费者核对输入规则、中文目标映射、语言线索和数字语境。未验证逐项语言质量。 |
| `src/SignalBridge/BridgeLan.Requests.cs` | 全文 | 连接与握手生命周期、来源校验、会话容量与撤销、登录限流及本机专属操作边界。 |
| `src/SignalBridge/BridgeLan.Setup.cs` | 全文 | 证书可读性、有效期和绑定地址、旧元数据迁移、设置子进程超时回收。 |
| `src/SignalBridge/BridgeLan.cs` | 全文 | 初始化与重配并发、会话过期与撤销、口令记录互通、证书引用及关停。 |
| `src/SignalBridge/BridgeLibraries.cs` | 全文 | 本机来源、面板请求及共享回复管道分帧、容量和超时，LAN 拒绝。 |
| `src/SignalBridge/BridgeLink.cs` | 全文 | 关联设备登录流程表单格式、提交互斥、断连阶段和错误文案。 |
| `src/SignalBridge/BridgeLocalApi.cs` | 全文 | 本地与已验证局域网分流、扩展媒体路由限制、状态改变失效及诊断码脱敏。 |
| `src/SignalBridge/BridgeLocalInfo.cs` | 全文 | 城市查询并发与缓存、局部数据失败容忍、数值转换、RSS 限制、新闻及天气字段。未查询外部服务。 |
| `src/SignalBridge/BridgeLoginWindow.cs` | 全文 | 登录阶段检测、重复显示保护、重试间隔、展示进程超时与释放。 |
| `src/SignalBridge/BridgeMedia.cs` | 全文 | 取件前后校验、临时件不缓存、同一请求合并和失效、ETag 与范围响应。 |
| `src/SignalBridge/BridgeMediaFormat.cs` | 全文 | 裁剪边界、多帧识别、编码回退共用超时、占用标记及暂存清理。 |
| `src/SignalBridge/BridgeModels.cs` | 全文 | Venice 模型返回格式、禁用和非文本过滤、请求时限及手动回退提示。 |
| `src/SignalBridge/BridgePreview.cs` | 全文 | 逐次重定向、类型和长度限制、分段请求、断流和响应释放。 |
| `src/SignalBridge/BridgeReactions.cs` | 全文 | 检查单码位分段和 32 个 UTF-16 单元上限，多码位表按码点编号和重复肤色组合分组通读，未重跑 Node 生成器。 |
| `src/SignalBridge/BridgeReadApi.cs` | 全文 | 状态、备注预览、分页上限、导出时账号及会话一致性检查、过期删除标记。 |
| `src/SignalBridge/BridgeSendApi.cs` | 全文 | 手动确认按账号会话正文及上下文单次消费，附件数和长度、语音、阅后即焚、引用、编辑与反应校验。 |
| `src/SignalBridge/BridgeSpeech.Install.cs` | 全文 | 下载限制、解压、暂存目录检查、安装失败后旧版本回位和锁释放。 |
| `src/SignalBridge/BridgeSpeech.Jobs.cs` | 全文 | 鉴别消息与附件、临时音频转写、WAV 格式和长度、缓存写入与失效。 |
| `src/SignalBridge/BridgeSpeech.Media.cs` | 全文 | 关闭中断、调用方取消和转码故障传递。 |
| `src/SignalBridge/BridgeSpeech.cs` | 全文 | 任务锁与子进程回收、组件目录和清单检查、缓存失效、备用版本回退。 |
| `src/SignalBridge/BridgeThumbnail.cs` | 全文 | 视频编号识别、预热许可、缩略图加载失败及取消传播。 |
| `src/SignalBridge/BridgeTranslation.Ai.cs` | 全文 | 各路参数、首条候选和结束状态、拒绝时严格重试、参数精简后限流。 |
| `src/SignalBridge/BridgeTranslation.Custom.cs` | 全文 | 自定义地址校验和拼接、请求头映射、解析后建连与取消。 |
| `src/SignalBridge/BridgeTranslation.Diagnostic.cs` | 全文 | 内置与自定义通道配置、探测超时、认证和额度分类、模型不匹配提示。 |
| `src/SignalBridge/BridgeTranslation.Hy.cs` | 全文 | 本地排队、截止时间、术语提示、上下文重试、截断和重复输出处理。 |
| `src/SignalBridge/BridgeTranslation.Prompts.cs` | 全文 | 角色与正文分隔、不同模型的上下文、严格重试和偏好字串替换。 |
| `src/SignalBridge/BridgeTranslation.Quality.cs` | 全文 | 区分拒答与原意、清理标签和解释、回复三条约束及对话回显。 |
| `src/SignalBridge/BridgeTranslation.Terms.cs` | 全文 | 正文链接隔离及唯一恢复、术语候选、表情完整性和数字匹配。 |
| `src/SignalBridge/BridgeTranslation.cs` | 全文 | 手动与批量入口、上下文、请求预算、限流和选项降级、语言与译文恢复、错误脱敏。 |
| `src/SignalBridge/BridgeWriteApi.cs` | 全文 | 本地重连、手机号及用户名校验、昵称长度、备注版本冲突、联系人动作白名单和请求体上限。 |
| `src/SignalBridge/CdpClient.Context.cs` | 全文 | 断帧累计上限 64 MiB，完整消息先解码再缩容，连接和候选版本按代核对。清空环境会拒绝已有命令。 |
| `src/SignalBridge/CdpClient.cs` | 全文 | 排他发送、超时断开、只读重试和调试端口匹配。WhenReady 返回和再次读取上下文之间仍可能重载，此窗口的实际结果未验证。 |
| `src/SignalBridge/ContactStore.cs` | 全文 | 稳定身份与旧版迁移、时区索引、版本和字段检查、备注联合提交锁序。 |
| `src/SignalBridge/JsCompat.Reader.cs` | 全文 | JSON 深度预算、字面量、转义、数字解析、磁盘快照拒绝同名字段。 |
| `src/SignalBridge/JsCompat.cs` | 全文 | JS 数字与字符串、孤立代理项和字素处理、真假值与空白、磁盘刷新和替换。旧资料迁移检查与发布之间的跨进程抢写未实测。 |
| `src/SignalBridge/JsLowerMap.Lookup.cs` | 全文 | 字典构建、码点查找及不变值的 null 约定。 |
| `src/SignalBridge/JsLowerMap.cs` | 全文 | 按十六进制源和目标码位对顺读生成表，核对 U+0130 双码位映射及增补字符，未运行生成器。 |
| `src/SignalBridge/LanHttp.cs` | 全文 | 报头、体积、传输方式、断连与长连接、HEAD 及无正文响应。 |
| `src/SignalBridge/MediaAddressPolicy.cs` | 全文 | 来源域名识别、直连解析地址与代理分流、套接字异常清理。 |
| `src/SignalBridge/NotesStore.cs` | 全文 | 旧版兼容、预览与正文严格解码、版本冲突、联合提交失败回滚与遗留临时文件限定。 |
| `src/SignalBridge/PanelServices.cs` | 全文 | 匿名管道帧、允许路由、任务容量、取消与回包串行化。 |
| `src/SignalBridge/SignalBridge.cs` | 全文 | 按会话队列、注入上下文校对、恢复退避、通知顺序、只读重试列表和发送前附件准备。 |
| `src/SignalBridge/TimeZoneNames.Check.cs` | 全文 | 时区名大小写、偏移量小时分钟和末尾换行。 |
| `src/SignalBridge/TimeZoneNames.cs` | 全文 | 按地区和旧别名读取生成列表，版本号按文件头，未在本地生成或比对 ICU。 |
| `src/SignalBridge/TranslationQueue.cs` | 全文 | 跨进程槽位、交互优先、取消出队、限流冷却、路由空闲回收。 |
| `src/SignalBridge/TranslationVault.cs` | 全文 | 按账号与消息识别气泡、排除临时消息、受保护文件、清空代次、读写锁和容量清理。 |
| `src/SignalBridge/WebAudio.cs` | 全文 | 语音数据容量、消息身份、任务去重、一次性读出及清空、取消与过期。 |
| `src/SignalBridge/native-link-view.js` | 全文 | 表单范围、可见性、标签与输入数量一致性、关联设备二维码和过渡状态。 |
| `src/SignalPanel/AccountTray.cs` | 全文 | 托盘归属、读取最新未读标记、图标与窗口回退、DPI 恢复、图标句柄和 COM 释放。 |
| `src/SignalPanel/ChannelLibrary.cs` | 全文 | 统一通道输入、Venice 双向转换、逐条 revision 冲突、2 MiB 文件上限，目录锁和失效锁清理。复制 last-good 后再改名，文件被锁时副本轮换行为待核验。 |
| `src/SignalPanel/PanelAccounts.Bundle.cs` | 全文 | 阶段解压、清单路径与哈希、新旧网页桥切换、联系人和备注拷贝及异常回滚。 |
| `src/SignalPanel/PanelAccounts.cs` | 全文 | 检查账号身份、启动队列取消、按微秒记录进程时间、启动失败清理和保留已运行的桌面端。 |
| `src/SignalPanel/PanelApp.Accounts.cs` | 全文 | 从台账和遗留目录避开旧资料编号，导入只移出，删除前核对数据归属和运行状态。检查桌面状态快照版本、启动与导入请求。 |
| `src/SignalPanel/PanelApp.Background.cs` | 全文 | 账号更新前状态跟踪、用户显式停止与后台恢复互斥、工作台退出联动、停靠和托盘清理。 |
| `src/SignalPanel/PanelApp.Extras.cs` | 全文 | 工作区与账号绑定、可用桥列表、翻译库和音频请求长度、超时及共享目录同步。 |
| `src/SignalPanel/PanelApp.Storage.cs` | 全文 | 录音锁、启动队列和工作进程占用检查，切换存储后刷新面板目录和快捷方式。 |
| `src/SignalPanel/PanelApp.cs` | 全文 | 确认账号快照、代理掩码、转写检测、批量启动和停止。Targets 以缺省名字代表全部，畸形请求是否应拒绝需区分旧客户端约定。 |
| `src/SignalPanel/PanelData.cs` | 全文 | 迁移前后两次清单与来源比对、账号目录改写和新副本回读、发布指针后清理旧数据。外部在读取账号表和生成初始清单之间改写时仍需验证一致性。 |
| `src/SignalPanel/PanelHost.cs` | 全文 | 启动互斥、面板会话标记、自动启动快照、后台任务和退出清理。 |
| `src/SignalPanel/PanelHttp.cs` | 全文 | 访问来源和请求头核对、容量及并发限制、存储迁移排空读请求和互斥写入。 |
| `src/SignalPanel/PanelLocators.cs` | 全文 | 程序候选枚举与附加安装位置签名，Node 版本缓存、指纹副本修复及超时。 |
| `src/SignalPanel/PanelProcess.cs` | 全文 | 进程与调试端口映射、本机状态读取重试、网页桥归档定位及启动快捷方式。 |
| `src/SignalPanel/PanelStore.cs` | 全文 | 损坏文件留样、last-good 归属与删除台账检查、文件锁和账号身份唯一性、运行表重建。 |
| `src/SignalPanel/SignalTrayPresenter.cs` | 全文 | 独立 STA 线程、重绑资源管理器、轮询与事件钩子、最后一个账号移除时清理。 |
| `src/SignalPanel/StartQueue.cs` | 全文 | 去重、取消和超时收尾串行，真正启动前重新核对 AccountProfile。 |
| `src/SignalPanel/TrayParking.cs` | 全文 | 登录恢复按启动时间和目录校验，旧版离屏窗口复位及更新索引。 |
| `tests/launch/DataPageOwnership.cs` | 全文 | 指定目标、过期目标、参数不完整与默认入口的分派。 |
| `tests/launch/LocalModelLifecycle.cs` | 全文 | 隔离进程、空组件占位及回环端口，依次走停止、健康检查、重复卸载和迟到应答。 |
| `tests/launch/Program.cs` | 第 1708–1709 行及首轮所列函数 | 确认单项 --model-lifecycle 及 --window-ready 的正常入口都执行模型竞态用例。 |
| `tests/launch/WindowReady.cs` | CheckGestureWhenBusy、CheckInterruptedDrag、CheckWindowReady、CheckExternalRelease | 拖动中止、停泵与恢复、旧进程退出隔离和前台归属。 |

## 第二轮缺陷与云端证据

### 874-H7 P2　卸载后本机翻译仍显示运行

端口探测期间停止服务，原有 `hyStart` 返回后仍会尝试启动。健康检查期间卸载，迟到的成功响应还会重新设置运行标记。重复卸载也能并发进入。[Windows 复现任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093037438/job/164408747069) 同时记录三项失败。启动现在保留当次序号，停止时旧序号失效。探测、健康检查及子进程等待结束后检查请求归属，卸载期间不接受第二次卸载、安装或升级。

Windows 上构建 `tests/launch/LaunchSmoke.csproj` 后执行 `LaunchSmoke.exe --model-lifecycle`，窗口组也调用相同用例。复制测试程序到独立目录，只用空的不可执行文件和指定逻辑长度的模型占位。独占回环端口后模拟无监听、正常响应、卸载重叠和迟到应答。[修复后单项](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093449750/job/164410039830) 已通过，[窗口组复核](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095496715/job/164416431529) 已通过。没有下载或运行真实模型，未覆盖低内存、实时扫描或运行库安装权限。

### 874-H9 P1　拖动守护退出后窗口无法正常恢复

保护拖动依赖结束通知，`Core.O_Lift.cs` 会跳过鼠标松开的轮询。此前 `onGuardExit` 只取消窗口组动作，遗漏 `hostGestureEnd`。[Windows 复现任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093474022/job/164410115935) 在本机模型用例通过后报告 `active=True hidden=True owner=True hwnd=True`。修复后仅结束已由该守护接手的拖动，清除句柄并走现有布局恢复，忽略旧进程晚到的事件。

`LaunchSmoke.exe --window-ready` 保留普通拖动结束行为，另在 Win32 窗口恢复响应并进入遮挡状态后，以两个立即退出的隔离子进程分别代表旧守护和当前守护。旧退出回调不得打断拖动，当前退出回调须重置四个标记，同时检查后续布局和前台不变。[修复后窗口组](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095496715/job/164416431529) 已通过。测试未注册全局钩子，真实钩子线程中断、重启及退出前已排队的事件只做代码复核。

## 交叉复核与未覆盖的风险点

- 首轮比特打开次数及主题窗口回收用例在[后续宿主组](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092448817/job/164406868943)通过。874-H8 另外核对右键菜单传递窗口号和分身键，宿主严格匹配，只有无参设置入口可以按默认窗口选取。授权失效、窗口被删除或不再能选中时必须停止。
- 未编号相册在按钮上标记选中，单看图片和附件编号不能覆盖这种变化。[相册复现](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092707236/job/164407698840)及[13 条路径复查](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092842308/job/164408131823)对应已加入的识别和最终确认路径。未覆盖任意未来页面结构或第三方浏览器扩展干扰。
- 启动进度请求若先于新版检查发出、后于检查返回，过期的进行中回执会触发重新查询。先查出新版再发出首次进度请求时，工作台拒绝其他版本的已准备安装包。宿主现有取消和出错结果没有版本字段，不会替换可安装版本。跨进程安装中断仍需结合升级组证据判断。
- 联系人迁移的同进程锁不能证明外部进程在最后检查和改名之间另建目标时仍安全。账号迁移前后的外部写入、旧版 Node 最近记录锁在断电后的恢复也未做故障注入。未将这些条件当作已复现的用户数据丢失。
