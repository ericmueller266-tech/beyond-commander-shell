## 基于 67.0.505 的本地改动 · 2026-12-15（未发布）

基线为 8b1d058。以下改动仅在本地源码中，公开下载的 505 安装包不含这些改动。

### 全局壁纸和固定标签

- 在「设置 → 外观」导入壁纸，打开「全局壁纸」。未导入时保持原有显示。进入「个性化 → 壁纸、标志与桌宠」可把窗口不透明度调整到 65% 至 95%，默认 82%。
- Chrome、AdsPower、比特浏览器和 Signal 桌面端由指挥舱控制嵌入窗口透明度，网页无需适配。文字、图片也会随窗口一起变淡。已释放的窗口、无法核对归属的窗口及原本自行管理透明度的窗口不强制修改。
- 视频由指挥舱底层播放一次，切换窗口沿用同一进度。最小化、兼容显示、流畅模式或系统要求减少动效时可能暂停。关闭全局模式后保留原来的壁纸设置。
- 固定标签重新打开时优先使用最后一次有效网址，保留查询参数和定位片段。手动关闭窗口和退出指挥舱前再读取一次。空白页或读取超时保留上次有效记录。旧版本已经丢失的网址无法反推。

### 其他改动和验证边界

- 调整了窗口层级、过长菜单滚动、浏览器翻译与通知提示、WhatsApp 后台策略、桌宠闪烁和右键关闭。补充 Venice 图像服务与模型刷新。排查并修正了部分工具栏同步和密钥选择问题。
- 调整 Signal 托盘角标的归属判断、GIF 发送与中文说明拦截、桌面端导出时的记录服务检查。网页端持续等待 45 秒后尝试重连一次。网页桥仍需可用的本地 Signal 实例。
- 新增会话倒计时，可手动关闭。Signal 网页端使用原有输入状态接口，实际可见性取决于双方设置。其他接入端目前仅有本地提醒。没有通过自动打字或自动发送消息来模拟。
- 本地 Release 构建通过。55 个单元测试、120 个 Signal 网页桥测试、37 个浏览器测试脚本通过。补充外观快捷开关后重跑设置、视频、个性化、桌宠与密钥用例，均通过。固定标签配置读写和四类窗口的 Win32 模拟检查通过。
- 单独用临时 Chrome 空白窗口验证嵌入、透明度切换与释放。测试环境的独立 GPU 进程异常，该项测试使用进程内渲染，正式启动参数未加入此选项。未用真实客户账号收发消息、测试长时在线或调用付费图像服务。AdsPower、比特和 Signal 桌面端尚未实机联调。
- 本地沙箱中 Windows 当前用户数据保护接口返回错误 2，密钥恢复与常用回复涉及系统加密的完整测试未通过。分卷文件拼接另行验证通过。未逐项验证所有设置。

## 67.0.505 正式版 · 2026-12-14

基于 build-499（a633b06），包含 eaebb06、c03fa16、1da23d5、0a123d8。发布提交 2be4640。[504 自检](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49402751648) 和 [505 正式构建](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49405027179) 均通过。

- 网页端修复联系人行刷新、焦点切换时误报列表变化。桌面端悬停摘要上限由 240 字符提高至 4000，截断时保留完整代理对。
- 桌面端支持关联外部 Signal 多开资料目录。兼容带空格和引号的路径，参数异常时拒绝回退到默认账号。导入前核对完整目录、可执行文件、PID 和创建时间，只请求正常关闭。若 5 秒后仍驻留托盘，请退出对应实例再试。移除关联保留原资料。
- 本地单元、桥接、菜单、托盘、进程复用和拒绝退出模拟已通过。GitHub 覆盖 Signal 8.20.0、8.37.0 和 Windows 安装升级。尚未用真实已登录的外部账号实测导入。
- [公开安装包](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/download/build-505/BeyondCommander-Setup.exe) 已下载并核对两个仓库的 SHA-256。校验值为 `a38693245d1c850e12712df6f3fa63638267e32777a6fa6639d9f746a767a254`。

# 67.0.499 已发布：发送前检查误拦修复、点赞不跳走、信号桌面端绿色模式与主题、截断文字显示全文、桌宠进化上传生成形象

- build-499（正式提交 a633b06，自检 5d1dbb2 六项通过），两个仓库 SHA-256 均为 F727279028873E66AC16EFF41540C94C3842F4E9CDD79549912F17D4920793B3。未在用户电脑安装。
- 发送前检查：tools/japanese-send.cjs（日语译文带假名即放行写入、刚翻好的可发，BT_JAPANESE_SEND_V1，测试 tests/e2e/japanese-send.cjs）；tools/input-lock-search.cjs（保护未就绪时搜索框 Enter 不锁）；tools/assets/signal-desktop-guard.js 只拦输入框 Enter / 发送按钮 / submit，放行 FunPopover、回应面板，粤语 / 日语刚翻好的译文用 bt-verify-translated-han 放行。用户要求：英文夹全角标点照旧先走翻译，不改。
- tools/translation-keep-bottom.cjs：贴底阈值 60→8 像素，鼠标悬停的消息变高不触发贴底（客户“点赞跳走”）。
- 信号桌面端：绿色模式（inject/signal-desktop-green.js，只报到 / 心跳 / thread，applyGreen 里对 sdLinks 走 SdAction reload）；主题跟随 SdTheme（临时 Runtime.enable 找 Electron 隔离环境调 window.Events.setThemeSetting，用完 Runtime.disable；tests/patch-inject.cjs 对这一个函数开了例外；tests/e2e/signal-official.cjs 用真 Signal 验证）；悬停预览可停留滚动。
- tools/live-translate-settings.cjs（翻译设置改完网页即时生效）、tools/draft-hint-dismiss.cjs、tools/overflow-title.cjs（app.js / menu.js / 聊天网页指挥舱界面 / 信号网页端）。
- 桌宠：进化阶段「上传图片生成形象」走 generatePetPortrait；「删除形象」放到选择形象旁；CommanderPet 未读改成「未读 N」胶囊。
- 绿色模式的 ADS / 比特 / 谷歌分身启动不再带旧扩展（greenFor）。
- 未发布、已在本地 / 待推：信号网页端点联系人时同一联系人行被刷新不再提示「联系人列表发生变化」（signal-ui-fixes.cjs 改 recipient-guard.js，BT_SAME_CONTACT_CLICK_V1）。
- 待做：信号网页端翻译走密钥 SOCKS5 代理（现在网页端直连，漏洞）+「检测代理」按钮；桌宠 AI 服务商 / 模型选择扩到首页所有密钥（后端 PetPortrait 只支持 OpenAI 和 OpenAI 兼容）；WhatsApp 悬停按钮不触发扫描（用户未确认）。

---

# 67.0.491 已发布：Signal 更新后自动恢复、官方桌面快捷方式、群聊翻译开关、WhatsApp 加载修复、侧栏布局编辑器、翻译设置

- build-491（正式提交 30bad57，自检 c202524 六项通过），两个仓库 SHA-256 均为 9D7E6936418E18678B98A14715704C112690F82E552A48C59A2D54A003EF0C95。未在用户电脑安装。
- installer/SignalUpdateWatch.ps1（BT_SIGNAL_UPDATE_WATCH_V1，由 prepare-signal-node.cjs 插到面板主循环 Update-SignalParking 后）：每 4 秒记下哪些账号的 Signal / 网页端开着；Signal.exe 版本或修改时间变了，等安装程序结束、文件稳定 10 秒后，关掉更新后才出现的默认资料目录 Signal（更新前 3 分钟内用户自己就开着默认 Signal 时不关），用 Start-OfficialClient 重开更新前 3 分钟内开着的账号；原来开着网页端的账号 45 秒后还没 ready/linking 就排进 startQueue。测试 tests/signal-update-watch.ps1（$script:updClock 只给测试用）。指挥舱 SdReattach 等待从 48 秒加到约 3.5 分钟。需实机确认官方更新程序的真实行为（是否用默认目录重开、安装进程名）。
- 桌面快捷方式：用户要的是和网页端账号面板一样的官方快捷方式（指挥舱不开也能直接打开该多开账号），之前做成了经由指挥舱的 --signal-desktop= 快捷方式，是错的。SdAction("shortcut") 改为调用面板 /api/desktop-shortcut。面板快捷方式参数加了 --remote-debugging-address=127.0.0.1 和 --remote-debugging-port=0（BT_SHORTCUT_DEBUG_PORT_V1），之后指挥舱/网页端能直接接上；已有面板快捷方式在面板启动时补一次（标记文件 shortcut-debug-port.v1）。Test-RunningUpgrade.ps1 相应改了期望参数。旧的「名称 - 信号桌面端.lnk」没有删，照旧能用。
- signalPanelCall 非 2xx 时优先显示面板回的 error 文字。
- tools/group-translate.cjs（BT_GROUP_TRANSLATE_V1）：cfg.groupTranslate===false 时群聊（@g.us）不翻译收到的消息；翻译设置页可统一设置。测试 tests/e2e/group-translate.cjs。
- tools/whatsapp-repair.cjs + Core.D_Nav.cs repairWa：清 web.whatsapp.com 的 service worker 和 cache storage 后强制刷新，不动 IndexedDB/localStorage（登录保留）。
- tools/rail-layout.cjs（BT_RAIL_LAYOUT_V1）：侧栏顺序 / 显示 / 大小，存 bt:rail:layout:v1；「用到所有浏览器」走 host op railLayoutAll。
- withSharedKeys 读 config.extra 前判空（key-recovery 测试里 config 为空会崩）。
- 用户不要：媒体中心、改密钥前验证 PIN、单独浏览器上锁。待做：通知中心（历史/勿扰/只看重要/手动清角标）、草稿校对；客户图片视频归档用户未确认。

---

# 设置 → 翻译设置（全局统一）；67.0.486 已发布 Signal 动态调试端口

- build-486（8e52e46）：Signal 自己挑调试端口那一版，两个仓库 SHA-256 均为 8713C2C06DEA774618BA8484C3732DF7A8E83C13B9B39CB7A554425959D3778F。
- tools/global-channel.cjs：设置里新加「翻译设置」一页（AI 密钥那一行也挪过来）。输入翻译 / 消息翻译 / 中文回翻通道、对方语言、语气、翻译参考上下文、智能回复参考条数、回车发送方式、边打边翻译（免费 / 付费）、译文字号，每项可选「不统一」。点「应用到全部」（再点一次确认）后，Core.W_AiScan.cs 的 aiApplyChannel 遍历 PatchStore.EnvKeys() 里所有环境的翻译设置，改顶层字段和 workbench 里 defaults / defaultsByScope / 每个聊天的通道、语言、语气、上下文，broadcastStorage 让打开着的网页立即生效。
- 选择记在 config.extra.globalChannel；新环境第一次读翻译设置时（R2_Inject withSharedKeys）按它给顶层默认值。取值只认 globalTranslationValues 里的白名单；通道来源是 AI 密钥 id 或 edge / google / hymt，密钥删了会报错要求重选。
- 语言、语气列表在构建时从 wbx-translate.js 的 BT_WB_LANGUAGES / BT_TONES 读，C# 里 GT_LANGS 要和它保持一致（加语言时两处都改）。
- Signal 网页端不在范围内（它在自己的翻译设置里选）。

---

# Signal 调试端口改为 Signal 自己挑（482 之后）

用户要求一次性做好。参考了另一款 Electron 工作台的做法（每个账号由程序自己启动 Signal，--remote-debugging-port=0，从 DevToolsActivePort 读端口），只借思路，未用其代码。

- installer/SignalStartup.ps1：Get-SignalDebugPort 读账号目录 DevToolsActivePort 第一行，并核对监听该端口的进程就是这个账号的 Signal 主进程；Clear-SignalDebugPort 启动前删旧文件；Wait-ExistingSignal 不再要求固定端口，老版本固定端口启动的实例照样认；没开调试端口（从别处打开）的明确提示从托盘退出后重试。
- tools/prepare-signal-node.cjs（BT_DYNAMIC_DEBUG_PORT_V1）：启动参数改 --remote-debugging-port=0；网页端启动前不再检查 cdpPort 是否被占；等待就绪按实际端口；给网页桥传 SIGNAL_DEVTOOLS_FILE。
- installer/signal-dynamic-port.patch：网页桥 CdpClient 每次连接前读 DevToolsActivePort；每 2 秒看一眼文件，端口变了（Signal 重启/更新）就 bridge.recover() 立即重连，自动重试用完后也能恢复。tests/signal-dynamic-port.mjs 在打包时跑。
- cdpPort 仍保留在 accounts.json，只当账号编号：网页桥 contacts-v1/notes-v2/lan-data/transcription 按它分目录，/api/status 仍回报它，指挥舱和 signal-health.js 只拿它做身份核对。不要删、不要改号。
- Core.SignalDesktop.cs：SdPort 读同一个文件；SdOwner、/json/list 用实际端口；每一步写 commander.log（signal desktop step：start requested / owner / renderer found / gave up；signal desktop failed 带原因）。
- 窗口查找本来就是按进程号找主窗口（C# 不扫 WMI），没有另改。
- 需实机确认：老账号升级后第一次启动、Signal 自动更新重启、桌面端和网页端同时开、托盘退出后重开。

---

# 出海指挥舱 · 67.0.482 正式版（Signal 面板不再被堵、设置提示、绿色模式总开关、动态壁纸）

[公开下载](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/tag/build-482) · [自检 ffac969](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49307017020) · [正式构建 482](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49310256618)

正式提交 0aad1dd（只改发布说明，workflow_dispatch 构建）。两个仓库 build-482 安装包 136491598 字节，SHA-256 均为 4B893483E9ACD9B58C97235988E324221109B9499C6C13312A85D9805344A6C1。未在用户电脑安装。

依据用户 12-14 提供的 commander.log 与 panel.log。commander.log 中桌面端每次都连上了，没有报错；问题在账号面板（7790）这一层。

## Signal 桌面端打不开时网页端也加载不出来

- panel.log 多次出现「统一库响应超时，原数据保留」：面板在主循环里同步等 node（最长 10 秒），期间所有请求排队；随后成批出现「调用 Close 时发生异常：nonexistent network connection」，即请求方已超时放弃。桌面端和网页端共用这个面板，所以会一起卡住。
- tools/prepare-signal-node.cjs（BT_PANEL_RESPONSIVE_V1）：统一通道库请求改为启动 node 后立即回到主循环，由 Pump-LibraryJobs 在主循环里完成回复；同一时间只跑一个，其余排队，保持逐个写入。超时放宽到 15 秒，失败照旧写日志并回 500。
- installer/SignalDesktopStart.ps1：Get-DesktopView 3 秒内的重复查询用上次结果（扫 Win32_Process 很慢）；Start-DesktopAccount 开头清掉缓存。
- panel.log 还有「Account4 的 Signal 没有开放调试端口」（12-07、12-10）：同一账号目录已有不带 --remote-debugging-port 的 Signal 在跑，网页端连不上，须在账号面板关闭该账号再开。12-07 早于桌面端上线，来源未确认。Core.SignalDesktop.cs 的 SdWake 现在只在该目录、带调试端口的 Signal 仍在运行时才唤醒，避免另起一个不带端口的实例。
- signalPanelCall 超时的提示改为「Signal 账号面板正忙，没有及时回应，请稍后再试。」
- 未在用户电脑上复现，需实机确认：两端同时使用、频繁切换时网页端是否还会卡住；panel.log 是否不再出现成批的 Close 异常。

## 设置与外观

- tools/modal-toast.cjs：弹窗开着时，status() 的提示同时浮在弹窗上面（以前在弹窗后面，设置里点开关像没反应）。
- 绿色模式总开关：设置里一拨，清掉 greenOverrides，所有窗口跟总开关；之后个别窗口再右键单独设置。用户曾因某窗口单独设成“关”而以为总开关无效。
- 动态壁纸：用电池时仍暂停，但流畅模式手动选「关闭」时照常播放（tests/e2e/video-wallpaper.cjs 已覆盖）。

---

# 出海指挥舱 67.0.479 正式版

[公开下载](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/tag/build-479) · [全量自检 478](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49205311168) · [正式发布 479](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49207832022)

源码 03fa2a8da34874ff04dd7a59d8b485ec25e73ad0。仓库改公开后 478 重跑通过，479 由 workflow_dispatch 从同一提交构建，双仓库最新正式安装包 136484786 字节，SHA-256 为 c093707c589783ce47e1ee544fda692e28efd66976e9620be09b034e6193fd3f。

下方两组改动均包含在 479。Windows 自动化已通过真实加密、备份恢复、首次安装、运行中升级、安装向导和兼容性验证。桌面账号登录状态、第三方输入法及实际下载重定向仍需现场确认。历史记录中的 GitHub 额度阻塞和本地沙箱 DPAPI 限制不影响此次构建结论。

## Signal 账号恢复与输入

已恢复公开 build-471，安装程序的 SHA-256 与保留副本相同。471 不含以下修复。GitHub 477 重跑失败，check-run 151366035341 的注释明确为付款或消费限额问题，任务未启动。

- 侧栏、首页对启动中的 Signal 桌面账号也传递点击。SdLaunchIntent 复用同一次启动，最后一次手动选择优先，切走后不抢焦点。失效句柄从列表清理。保留进程与账号目录核验。
- Signal 8.38 表情入口兼容 aria-labelledby 与图标子元素。同一个按钮分别测试中英文，保留中文发送拦截。实机仍需验证实际客户端和输入法。
- 网页桥 media.45 区分启动等待和重连耗尽。登录页一次自动重连，之后允许手动重试，支持页面缓存恢复。不能替代官方客户端启动或处理账号失效。
- 本机日志发现通道库返回 200 却反复重试。SignalPanel 解包后直接返回库内容，新解析器兼容两种响应。避免将此错误断定为客户账号故障。
- 本地 Release、52 项基础、桌面补丁、工作台、启动选择与通道库解析、网页桥 120 项和新增重连模拟均通过。未用真实账号重现双端同时打不开。下次实机核对 Signal 安装路径、启动耗时和对应时刻 commander.log，避免采集消息与密钥。

## 471 后续改动（已包含在 479）

源码提交 7dfd487。Chrome、AdsPower、比特及重新连接的会话在 Core.R_Theme.cs 读取 Windows FOLDERID_Downloads，直接交给浏览器原生下载。遵循系统重定向，不加子目录，不迁移旧文件。历史记录中的下载加速和子目录说明已经过时。实机验收时将系统下载目录重定向到另一盘，重启各浏览器后验证落盘位置和重名处理。

常用回复和术语通过 SharedReplies.cs 合并，用当前用户加密存储。Signal 网页端通过本机同用户管道同步。桌面端调整输入焦点、表情、GIF 搜索、联系人编辑和重复扫描，保留中文发送保护。

本地 Release 编译通过，52 项基础测试及 7 组浏览器模拟通过。隔离环境无法运行 Windows DPAPI，临时测试副本验证了合并、删除、置顶与重启，生产加密未降级。GitHub Actions 49202560821 未取得步骤日志。发布前需在 Windows 复验真实加密、三种浏览器下载及桌面输入法，重新跑全量检查。公开页恢复结果见上。

# 出海指挥舱 67.0.471 交接

[公开下载](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/tag/build-471) · [全量自检 470](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49158258020) · [正式构建 471](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49159562866)

正式提交 18e218d，配套资源 954ab0eb14f46b3b1ee066d1cda60ee428f6f799。源码和下载仓库 latest 都是 build-471。安装包为 136471573 字节，SHA-256 为 6da1d38c852530e3089cbd7e677813d85f28dd5e534f211de8bcee9c798fbfb3。公开下载返回 206，文件头 MZ。

469 的测试把组合输入状态误计作桌宠字数，f84e4e0 已分开断言两类事件。470 和 471 都通过 6 组检查，含 Windows 加密、密钥恢复、授权签名、首次安装和运行中升级。Signal 兼容性使用空资料模拟，不覆盖现有真实账号。未变更仓库可见性。

### 输入法和窗口层级

- 用户报告打字时屏幕左上角出现带箭头的微软候选框。没有在真实输入法上复现，也没有证据确认系统切换了输入法。
- 有补丁的网页仅传递组合输入忙闲状态。组合期间跳过浏览器浮起、重新激活和延迟焦点恢复，失焦、页面离开和上下文断开时清理，停止更新 15 秒后保护过期。原生停靠的 Signal 桌面端继续由客户端处理输入法。绿色模式没有网页事件。
- 移除后台重试对焦点的升级，复查窗口探测前后的焦点。后台停靠布局采用 NOZORDER。AdsPower 失去前台后取消自动新建点击，发现环境不再强行激活指挥舱。
- 真实复测需覆盖切换账号、Alt+Tab、最小化还原、托盘、跨屏缩放及第三方输入法。观察候选框位置和第三方应用顺序，不能将隐藏控件测试当成实机通过。

### 密钥和聊天

- 首页添加 DeepL（仅翻译），隐藏模型选择，沿用通道库。模拟测试使用假密钥和假响应。未接入 DeepL 余额查询。
- TextNow 去广告布局中，输入框较窄时保留右侧发出消息。WhatsApp 改为定位原生气泡外层。

### 本地检查

- Release 编译通过。设备自检通过，使用隐藏 WinForms 控件模拟焦点变化和同级窗口叠放。桌面分卷测试通过。
- Node 52 项、Signal 网页资源 120 项通过。此前一轮 35 个脚本通过，含设置合并。新增 11 个域名入口 × 2 个通道，模拟收发双向译文、气泡、图标、输入翻译、防误发。DeepL 组额外用 Chromium 组合输入接口验证焦点、选字及结束状态。Signal 网页另测共享气泡组件、通道库增改删。没有发送真实消息。


# 出海指挥舱交接 · 67.0.468

[公开下载](https://github.com/ericmueller266-tech/beyond-commander-releases/releases/tag/build-468) · [全量自检 466](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49146734506) · [正式构建 468](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49150409696)

- 466 对应 5dde7e5。第一次因私库额度未启动，用户临时公开后重跑，六项通过。467 的测试环境安装超时，已取消。468 通过 workflow_dispatch 原提交重跑，对应 0ecdea6，只增加发布说明与找回记录测试的异步等待，应用代码一致。仅用 GitHub main 先 [checks-only] [preview] 后正式发布，切勿变更仓库可见性。
- tools/bubble-design.cjs 与 prepare-bubbles.cjs 在构建时将同一外观面板注入已有网页翻译补丁、Signal 双端。按各自设置存储，不自动跨站同步。默认保留原气泡。照片在本机转 WebP，最大边长 384，网页可读取显示的背景。仅对接入消息翻译的气泡适用，网页无法识别原生气泡时仅装饰译文。按钮文字、小图标和悬停模式优先同排，Signal inline 时间按实际宽度留位。预设同时覆盖双方颜色，单侧调色或导图独立。
- Signal 桌面端增加角标配色、指挥舱未读提醒、单独自启动、账号管理。不要把关闭中文保护的浏览器绿色模式迁移过来。释放独立窗口后补丁和发送保护撤除。聊天记录可按日、周、月、约 5/10/20 万字 ZIP 分卷。跨消息剪贴板只在所选正文或译文完整时署名。
- 安装升级等待真实启动，按路径、会话和进程时间识别本安装自带 Node。勿全局结束 Node。仅在隔离 CI 运行覆盖升级测试。
- 本地验证包括 Release 编译、52 项项目测试、120 项网页桥测试、ZIP 分卷、模拟页面的图片导入/移除、100/125/150% 布局、角标保存。官方版本兼容测试使用空配置。预览为模拟会话，未使用客户账号实测。上线后重点关注各网站 DOM 变化、长时间标签、图片与混合媒体、群聊署名、托盘释放后重新接入和已登录配置跨版本升级。
- 正式构建六项通过，两个仓库 build-468 安装包大小均为 136493817 字节，SHA-256 均为 2d2201e25e2fb0d4bf5c95caaa3d1be5effde8df4280aa96816a3895d547f16a。公开直链匿名请求返回 HTTP 206 和 MZ。未在客户电脑安装。

# 出海指挥舱交接 · 67.0.465

[下载首页](https://github.com/ericmueller266-tech/beyond-commander-releases) · [全量检查 464](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49137989418) · [正式构建 465](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49139208858)

## 发布记录

- 收到独立启动需求后取消了 463。464 在 ecc99ec 检查通过，465 在 9417ef8 只追加发布说明和测试注释。按用户要求先在 main 用 [checks-only] [preview] 运行全部六项检查，全部通过后再提交正式版，禁止测试版。仅 Markdown 提交不会触发构建。
- 已将 462 原安装包及校验文件补到公开下载仓库，补全了免费声明、安装和校验说明。以后只把安装包和校验文件发到下载仓库。镜像令牌缺失会跳过上传，不能只看构建成功，需核实两边的 tag、文件哈希与匿名下载。
- 465 正式构建六项全部通过，镜像自动同步，未登录访问最新版直链返回 206。安装包大小 136506747 字节，两个仓库的 SHA-256 均为 `f3276b891f3617b569b5e22c67fe76cdb53ec033a53b910f8732ad59ad019afc`。未在用户电脑安装。

## 本次改动

1. 指挥舱内的桌面端仍使用本机账号面板的认证和账号目录，独立于每个账号的网页桥。Core.SignalDesktop.cs 使用 /api/desktop-state、/api/desktop-account、/api/desktop-start。不要再把桌面就绪条件绑定到网页状态。只在用户主动打开时启动，后台恢复不自动拉起已关闭账号。
2. tools/prepare-signal-node.cjs 在构建阶段把 installer/SignalDesktopStart.ps1 和 SignalStartup.ps1 合入固定版本的 SignalPanel.ps1。桌面端复用官方启动参数，代理仅传入对应子进程，继续验证程序路径、端口所属进程、账号目录及中文保护。网页桥失败保留已就绪的客户端。若同账号的网页启动任务刚好在运行，等待或复用已确认的进程。用户手动停止整个账号仍可能关闭桌面端。
3. 单独从桌面入口创建的账号默认不会自动启动网页桥。账号面板全局自动启动仍按用户设置执行。跨端客户跟进、历史读取和部分媒体功能仍需对应的网页桥。不能承诺所有网络请求都走代理或在代理断开后阻止直连。
4. 未读预览无缓存时显示联系人列表已有摘要，不打开会话。过滤本机翻译将上下文整段输出的情况，去除上下文再试一次。回车测试关闭测试夹具的实时翻译计时器，产品默认设置未变。

## 验证与边界

- 本机 Release 编译无错误和警告。按构建顺序重新生成脚本后 52 项 Node 测试通过。另跑了 Signal 浏览器夹具、自定义快捷键、原始面板重复生成、现有进程检查和独立启动模拟。安装包升级测试新增面板接口校验。Signal 升级测试使用离线空资料，未在反馈故障的电脑上实际扫码验证，不代表未来所有官方版本都兼容。
- 如果仍有问题，先区分账号面板未就绪、官方客户端未启动、窗口归属校验失败和网页桥失败。避免删除账号、清空数据或强制结束其他翻译器的进程。不要上传用户账号、聊天、日志、密钥、临时登录配置或本机 payload。

---

# 出海指挥舱交接 · 67.0.462

[正式发布](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-462) · [全量检查 461](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49125102442) · [正式构建 462](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49126336501)

- 自检 51d87095d0bef8903f61333b32d60f63bd729226，发布 06861f41e3883bc04b3813d701c2916692b6ff55。仅发布说明和测试注释不同。460 已取消。按用户要求只发布正式版。以后先在 main 提交 [checks-only] [preview] 并核实全部 6 项通过，再发普通正式提交。
- 安装包 BeyondCommander-Setup.exe 的 SHA-256 为 2263766c63dfcb48c8e49210e668a1bc0df563f4fa3ec3a5b5a77e2ac65039aa。已核实本地 SHA-256 与 GitHub 一致，未签名。未自动安装。
- 官方 Signal 8.20 和 8.37 各用两份离线空资料升级至 8.38。Windows 实机截图是离线连接失败页，仅用来验圆角、顶栏和留白。没有用真实联系人发送、导出或修改客户资料。不能据此保证后续版本兼容或账号零风险。

## 本轮变动与复核要点

1. Core.SignalDesktop.cs 与 Core.F*、Core.K_Poll.cs 改为先恢复官方窗口再作为子窗口内嵌，保留原有账号和目录校验。后台用空区域遮住重新出现的窗口，检测已隐藏主窗口再次显示后切到对应工作区，释放后不接管。此处依赖窗口可见性变化，并非直接监听托盘点击。tests/launch/Program.cs 模拟原生隐藏、唤醒、切回和释放，验证父窗口和裁剪区。仍需已登录多账号下实际点击托盘验证，特别是最小化和快速切换。快捷方式由指挥舱按账号标识打开，已验证临时 .lnk 文件与单实例测试。
2. tools/assets/signal-desktop-guard.js 和 tools/signal-desktop-bundle.cjs 支持 plaintext-only、嵌套会话、Esc、中文手动确认和媒体连接。独立守卫健在、翻译不可用时只放行明确的手动外语发送，混排仍拦。首次保护未加载不允许嵌入。整个脚本失效到主机发现前存在时间差，释放后官方窗口不受保护。普通网页不能假设脚本未注入时仍能拦截。没有添加图片、语音或拼音内容识别。
3. tools/compact-channels.cjs 的通用聊天侧栏可右键取消固定，全部固定后隐藏更多，保留原有固定选项。记录工具只在 Signal 桌面端提供。tests/e2e/signal-desktop.cjs 和 listen-pane.cjs 使用模拟页面和服务验证交互，未测试真实外部媒体服务、在线翻译、实际录音和真人收发。
4. Core.SignalTranscript.cs 和 tools/signal-ui-fixes.cjs 使用本机对应账号桥接。悬停未读行仅取最多五条缓存，复制带发言人和时间。导出全部会手动触发逐页读取，受设备历史范围限制。切换会话、读取异常或翻页停滞取消保存。TXT 和剪贴板均为明文。临时测试验证了端口、跨会话、远端请求拒绝和过期、撤回、单次查看过滤。未实测超长聊天。
5. Core.SignalFollowup.cs 对当前会话约每四秒按账号和 UUID 合并共享字段与记录，桌面备注和站点字段独立，不传播整卡删除。临时数据验证过双向追加、同名隔离、版本冲突。Core.H_Ads.cs 处理 Signal 未读后缀与网页端合计去重，以及 Google Voice 消息与语音信箱的角标区分。

---

# 出海指挥舱交接 · 67.0.451

[正式版](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-451) · [全量检查 450](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49086412766) · [正式构建 451](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49113750743)

- 自检 d83642e462feeaad838bbfdbf5c9dda0cc4e9121，正式提交 87bdeba13c19828d19f6fc6c5c00add46ca2f18a。两次构建间仅修改发布说明和测试成功日志。
- BeyondCommander-Setup.exe 未签名。SHA-256 为 7d7f1ea8111ff9ee2fa6c6a739e70758a62dc83f7d5670dffe9f96b78ca76032。
- 449 安装器第一页首次读取缺少「欢迎反馈」，450 在 installer/Test-Wizard.ps1 加入最长 5 秒的完整单页文字等待，仍逐条校验。安装使用后可从原入口打开已有账号，无需为本次更新手动迁移资料。

## 本轮排障和后续验证

- 用户在 67.0.444 反馈已有账号绿色状态但内容空白，新账号能显示扫码页。[443 自检](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49075785140) 和 [444 发布](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49076774261) 已通过，但空资料不能代表已登录账号。444 提交为 7f04e04c5850fdfc227b59e685462de0a884464a。
- 444 的 SdContent 只检查渲染页面中是否有内容，可能跳过托盘唤醒，预览则始终调用 SdWake。446 和 447 的回归测试暴露了原窗口仍隐藏、稳定帧误计的问题。448 起预览和生产共用 SdRestoreWindow。复用账号时通过官方单实例唤醒，必要时恢复该进程的隐藏窗口，连续三次确认可见并核对内容与补丁。仍白屏时查 commander.log 中 signal desktop attach / restored 的 reuse、hidden、content、changed 与切换时间，不清空数据库、不重建账号。网页端桥接仍使用 7790。
- Windows 测试覆盖官方 Signal 8.20.0 和 8.37.0 升级到 8.38.0。带 [preview] 的 8.20 路径还用同一进程重复唤醒、停靠与释放。测试机 Signal 离线，独立空目录，未扫码、未发送、未上传私人资料。截图从设置导入项目 alpine.jpg。内容顶部仍有约 26 像素浅色带，16 像素裁剪参数不能证明所有外角视觉效果。未改真实客户端的屏幕安全设置。已登录账号、真实自动更新、未来版本须另验。
- 信号桌面端右侧工具栏只在会话中显示。独立释放后不提供中文拦截。GV 的 Esc 仅尝试当前账号消息入口，不刷新或后退，保护草稿、输入法和弹窗。自动化覆盖模拟页面，未在真实登录会话中验证。保留 WhatsApp 不自动定位及不自动发送的约束。
- tools/prepare-video-wallpaper.cjs 修改生成的 personalize.js、personalize.css。切换工作区沿用同一视频，窗口隐藏、用电池、减少动画、兼容显示与流畅模式时暂停。背景只在指挥舱露出区域可见。删除壁纸态 .scope 上的完整深色圆圈和隐藏 .arc 的覆盖样式。按当前裁切的 32×32 缩略图主色计算弧线和渐变柔光。视频仅取海报帧，低饱和壁纸会呈灰调，未读组保留提醒色。tests/e2e/video-wallpaper.cjs 验证冷暖换色、同一视频进度、暂停恢复和重载。
- 仅在 GitHub main 发布正式包。先用 [checks-only] 跑全量检查，全部通过再触发正式构建。只改 Markdown 不触发打包。不要提交本机 payload、用户日志、账号目录、私人壁纸或登录凭据。

# 出海指挥舱交接 · 67.0.429

[正式版](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-429) · [自检 428](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49067909647) · [发布 429](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49068879531)

自检提交 4200729802e073d520fcbfb24bed87ba57311644，发布提交 4df590f4a522e3a734c2c5ffe04426ec68d6e8e0。第 426 次发布按用户要求取消，已将后续 GV 需求合入本版。

## Google Voice 会话退出

- 在已打开的短信会话里按 Esc，指挥舱点击当前账号左侧的「消息」入口。移除原先的浏览器后退和重载逻辑。找不到唯一可用入口时留在原会话。
- 有草稿、附件预览、弹窗、通话或正在选字时保留原有操作。

## 信号桌面端与网页端共用账号

- 工作台原入口改名为「信号网页端」。点击加号 → 信号桌面端，选择指挥舱已有的账号，或者扫码添加新账号。请先安装官方 Signal Desktop。指挥舱调用本机客户端，不附带或改写 Signal 安装文件。
- 右侧栏提供翻译、回复、客户、录音和更多工具。嵌入时拦截中文草稿发送，翻译后由用户确认发送。补丁检查未通过时暂停操作或退出嵌入。
- 在空白输入框按 Esc 关闭当前会话并返回列表。有草稿、正在翻译、选字或使用弹窗时保留原操作。
- 右键桌面入口可以重新载入补丁、关闭桌面视图并保留网页端，或释放成独立窗口。独立窗口脱离指挥舱后不再提供中文拦截。移除桌面入口会保留网页端账号。
- 官方更新后尝试重新连接同一账号。若窗口没有自动恢复，可从原入口重新打开。若新版界面不兼容，可先使用信号网页端。请保留原资料目录，避免重复新建账号。

## 后续维护重点

- GV 源文件在 tools/assets/gv-layout.js。保留两阶段按键检查，只匹配当前账号同源、无参数的唯一可见消息导航链接。由页面路由处理 click，阻止浏览器默认导航。不要恢复 history.back 或 location.replace。tests/e2e/gv-layout.cjs 检查切换、错误账号、缺失入口、网页不接管、弹窗和草稿。使用模拟 DOM，未登录用户 GV。
- 桌面端运行逻辑在 src/Core/Core.SignalDesktop.cs，沿用 SignalPanel 账号目录和端口，连接前检查进程、路径和所属账号。窗口消失后短期尝试重连同一实例。升级若未保留启动参数，需通过原账号入口重开。严禁接管不明实例。独立窗口没有拦截。
- tools/signal-desktop-bundle.cjs、tools/assets/signal-desktop-guard.js、tools/signal-desktop-ui.cjs 和 Core.R2_Inject.cs 负责适配、发送保护、入口与密钥通知。Esc 在空草稿且没有弹层时调用 Signal 的 Ctrl+Shift+C 关闭会话操作。保留官方客户端，不随包分发 Signal。不可加入自动点开联系人、自动发送或 WhatsApp 未读跳转。
- tests/e2e/signal-official.cjs 在隔离 Windows runner 上用签名安装程序从 8.20.0、8.37.0 分别覆盖升级到 8.38.0，每条路径两个空资料目录。仅在一次性测试机让客户端离线，避免自动更新提前退出。检查数据库存在、补丁握手、UI、心跳、释放和退出。此测试直接对接官方渲染窗口，不覆盖真实已登录会话、扫码状态、真实收发消息、桌面内嵌与网页桥并行切换或在线自动更新全流程。tests/e2e/signal-desktop.cjs 用模拟 DOM 和模拟翻译响应验证气泡、拦截与 Esc。未来版本需要继续验证。
- 用户要求 GitHub main 正式版，先 [checks-only] 全量通过再正式发布，更新交接报告，避免额外按钮和提示。


# 出海指挥舱交接 · 67.0.413 已正式发布

[正式版](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-413) · [完整自检 412](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49057421312) · [正式发布 413](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49058486032)

自检提交 7a28a8a8c3110351414114f299a9c04bb8dc49e4。正式提交 9e6b3ddd0ed57fcb469336b5dd663264d744a752。两轮四项作业均通过，包括首次安装及运行中覆盖升级。主仓库 Latest 和安装包摘要验证通过，安装包未签名，未配置 RELEASES_TOKEN，独立镜像未同步。

[下载 BeyondCommander-Setup.exe](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/download/build-413/BeyondCommander-Setup.exe)，136353725 字节，sha256:8db6d3125501ecf09cf8c8a1cefef7a72e0a75f16e574109accb49c685496863。

## 恢复浏览器原生下载

- 删除指挥舱的下载链接拦截、分片请求和主进程分片调度，取消强制开启浏览器并行下载的启动参数。保留指挥舱统一下载目录。升级后请完全退出并重新打开原有浏览器窗口，使旧注入脚本和启动参数失效。

## Google Voice 短信页布局与快捷键

- 拖动联系人列表右边缘调整宽度，浏览器本地记忆。双击分隔线恢复默认，也可聚焦分隔线后按方向键调整、Home 复位。
- 宽屏下聊天记录利用可用宽度，气泡容器最大宽度为消息行的 65%。窗口过窄或无法识别双栏结构时沿用网页布局。
- 在已打开的短信会话中按 Esc 返回当前账号短信列表。输入框有文字、正在使用输入法或有可识别的弹窗时，保留原有操作。无法直接后退到短信列表时会重新加载列表页。
- 保留之前的拨号栏处理和翻译通道，不会自动打开联系人或发送消息。

### 维护和验证

- 用户要求移除影响正常下载的加速引擎，勿重新加入 Neat、分段拦截或强制并行参数。已删除 tools/assets/parallel-download.js、Core.Downloads.cs 及其入口。tests/e2e/native-download.cjs 在本机 HTTP 服务验证带补丁的 Chromium 下载文件名和内容，单次 GET 且无 Range。第三方站点登录下载、AdsPower 和比特的真实环境尚未逐个验证。
- tools/assets/gv-layout.js 由 tools/comfort.cjs 注入，tests/e2e/gv-layout.cjs 覆盖拖动、复位、缩放、窄窗口、路由、刷新、草稿和弹窗。仅在模拟页面做 Chrome 测试，未登录真实账号或发消息。真实 DOM 变化、未识别的附件及弹窗、浏览器快捷键冲突需实机观察。没有使用参考翻译器代码或上传客户材料。
- 409 在发布前取消。第 412 次完整自检通过后，正式构建仅更新说明与注释。用户坚持 GitHub main、自检通过后发布正式版，避免多余入口和提示。不要主动点击聊天或自动发送。
- 用户询问性能设置和开始菜单额外图标，本次仅解释，未修改。节能强制精简显示，兼容显示重启生效，极光偏好可能被覆盖。轻量启动和回退到 67.0.401 是恢复快捷方式，回退仍指向经校验的 401，未改成 406。


---

# 出海指挥舱交接 · 67.0.406 已正式发布

[正式版](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-406) · [完整自检 405](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49051862438) · [正式发布 406](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49052936304)

自检提交 485fd2abda069dc04352b1e7d7ca4d182d00eae5。正式提交 4ffc9b3cc8ed4324211ad7de8c9c44b66caffe65。两轮四项作业均通过，包括安装向导、首次安装、运行中覆盖升级。主仓库 Latest 和安装包摘要验证通过，安装包未签名，未配置 RELEASES_TOKEN，独立镜像未同步。

[下载 BeyondCommander-Setup.exe](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/download/build-406/BeyondCommander-Setup.exe)，136373949 字节，sha256:ada59c5456ecf61507a7f34744ace13b551c83f70d0165b33268f71659eb3866。

## 本次交接事项

## Google Voice 消息翻译、窗口流畅度与桌宠进化

- 修复 Google Voice 部分可见气泡因无障碍标记被跳过的问题。支持动态追加的消息，切换会话或回到页面时复查漏译。保留 401 的拨号栏行为。
- 网页翻译缓存区分通道和上下文，改进输入法、切换聊天时的草稿保护和译文展开后的滚动位置。在已有速度信息上可查看近期统计。
- 调整多窗口恢复节奏、拖动和缩放时的布局，减少最小化后的后台检查。增加可选的自动调节模式。
- 桌宠图集满 16 行时，可以在「右键菜单和动作 → 图集动作」选旧行，用模板或 AI 替换，也可确认删除后腾出空间。仅删除菜单项会保留图集。第 10、11 行可能用于视线跟随，请先核对。
- 桌宠可按阶段设置动作和活跃时长条件，支持依次生成缺失的阶段形象。AI 生成可能产生服务商费用。优化跨屏漫游和停留位置。
- 增加配置备份、连续启动失败后的轻量启动及开始菜单里的版本回退入口。回退需要关闭指挥舱并运行上一版安装程序。

### 验证范围和注意事项

- 用户要求在 GitHub main 上完整自检后只发布正式版，同时保留旧版拨号栏行为，不加聊天按钮、自动跳转或代发。不要把用户的页面结构、真实短信、日志或密钥提交到公开仓库。
- Google Voice 的可见文字可能有 aria-hidden 标记。tools/comfort.cjs 在消息区按实际渲染与正文节点识别，过滤隐藏副本、附件说明和时间。保持 401 的拨号栏 CSS。用户取消了短信首页额外隐藏要求。不要把放宽无障碍标记的逻辑套到所有网站。
- 本地用脱敏结构重建 1167 个节点、填入替代文本，连接本机混元，22 条均出现译文。GitHub 另测了动态追加、隐藏副本和附件场景。没有在用户登录的会话中实测，导出结构没有完整运行状态，不能断言所有漏译都只有一个原因。
- 图集管理在 tools/assets/pet-motions.js 和 tools/prepare-pet-actions.cjs。前 9 行固定，第 10、11 行可能是方向帧，界面已提示。删除菜单不会释放图片行。图集删除需要二次确认再保存，后续行的引用跟随移动。模板与 AI 共用写入逻辑。tests/e2e/pet-actions.cjs 覆盖满 16 行替换、中间删除、待机引用移动和恢复。图像服务测试用模拟响应，未实际付费调用。
- 402 和 403 的上下文及气泡提取测试兼容性问题已经修复。404 动态壁纸重载超时一次，未能稳定复现，保留检查。后续观察低配一体机、多屏与高 DPI 实机。
- 回退脚本锁定 401 安装程序摘要，运行前需退出应用，回退不会自动恢复旧配置。下次发版如调整回退目标，记得同时更新安装脚本的版本、链接、摘要和快捷方式。没有对用户电脑执行安装、降级或配置恢复。


---

# 出海指挥舱交接 · 67.0.401 已正式发布

[正式包](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-401) · [完整自检 400](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49045477972) · [正式发布 401](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49046484243)

发布提交 71cccd4f11dd07e3b8a85dbedc1698b7c8c97146。四项 GitHub Actions 作业通过，包括 e2e、ffmpeg、wizard、build。普通用户首次安装、运行中覆盖升级、安装器五步文字检查、Release 最新版本及摘要验证通过。下载 BeyondCommander-Setup.exe 共 136332526 字节，SHA-256 为 1b4818d8291b05d317e7ec0022239b058b5481cfb1cde9274b14fe3022cd778e。Authenticode 未签名。未配置 RELEASES_TOKEN，独立下载镜像跳过，使用主仓库。用户要求仅走 main 正式发布，先 [checks-only] 完整通过，确认提交后仅改发布说明和工作流注释触发正式发布，不走测试版。不要改仓库可见性。

已在本地交付聊天侧栏「18禁」媒体抽屉源代码摘取，不含独立后台和素材。源文件来自 payload 954ab0eb14f46b3b1ee066d1cda60ee428f6f799 及 tools/media-drawer-clip.cjs、tools/signal-media-clip.cjs 和 installer/signal-adult-gif-search.patch。没有改变发布版本的媒体功能。

## 本轮实现与复查

- GitHub 公开后 395 重跑分配到执行器，发现桌宠测试在 Playwright 1.49 的 waitForFunction 遇到 CSP。改为在 Node 端等待并调用 page.evaluate，没有放宽页面策略。
- Google Voice 在 tools/comfort.cjs 仅对含 gv-message-entry 的会话区域收起空闲拨号栏。依赖当前 Google Voice 的 DOM，实际来电、外拨、通话中及异常页面应手工再测。Core.H_Ads.cs 读导航中的短信角标，排除电话区号，沿用现有未读提醒。没有新系统弹窗，不主动进入聊天。没有导航或连接时无法保证收到提醒。
- 固定标签逻辑在 src/Config.cs 和 src/Core/Core.D_Nav.cs、Tab.cs。连接变化后重新绑定，按最后网址、原网址精确匹配。页面尚未绑定时点击会延迟 350 毫秒再确认。多个候选同网址不强制合并，不主动关闭页面。真实浏览器极慢恢复仍可能重复。tests/pin-restore.ps1 覆盖 6 种匹配。
- 安装界面以打包后的 Inno 窗口为准。旧的 370 网页效果稿仅供参考，禁止当作正式安装截图。安装器保留 Windows 标题栏、路径框、辅助按钮。通过 workflow 的 wizard 作业提前验证前三步。build 使用实际 EXE，先做普通用户首次安装和运行中升级，再在托管 Windows 上检查五步窗口。截图见 installer-window。检查高 DPI、旧系统中文字体、显示缩放和小屏时需另测。
- 用户偏好简洁。不要增加首页或聊天侧栏常驻按钮、原文恢复按钮或例行弹窗。用户后续明确要求加入固定标签去重。不自动进入会话、不自动点击未读、不代发或自动回复、不增加聊天列表扫描。未改变用户原先主动配置的发送方式。不得声称绝对没有封号风险。
- 补丁缺失只尝试恢复注册，不在巡检、迁移、绿色模式切换或崩溃后自动刷新聊天页。用户确认后才允许修复中心和侧栏重载。限制本机错误页恢复，减少 WhatsApp 未读扫描，不遍历每行。无汇总数字的布局可能少报。延迟重绘复查窗口归属、位置和选择状态。切换时不缓存前一个客户的聊天截图。深度静默跳过识别出的聊天站点。仍需真实低配设备、AdsPower 和比特回归。
- 设置 → 流畅与省电新增档位。指挥舱体检 → 故障修复中心提供本地布局复检、明确确认的重载、摘要导出和按用户选择调用预设模型列表检测链路。摘要只导出检查项状态等，不替换原始完整诊断包。网页扩展 Ctrl+Z 安全检查、AI 称呼和提示词回显检查。地址识别仍依赖站点会话标识。Signal 保留原有行为。桌宠独立计数、进度、进化预览和 AI 阶段图，迁移时第一个激活的资产继承旧累计字数。未调用真实付费生成服务。漫游状态下接收侧栏已有未读行坐标，不操作网站。
- Google Voice 真实结构为 gv-message-list → gv-message-item → .message-row.outgoing → .bubble-container → .subject-content-container.bubble → div[dir=auto] → gv-annotation.content。旧流程按输入框宽度筛掉右侧短信，也可能排除无布局框的正文。tools/comfort.cjs 在 prepare-experience 和 draft-shortcut 后处理最终脚本。tests/e2e/gv-layout.cjs 使用合成数据和模拟服务，覆盖收发三条、排除侧栏和隐藏说明、无重复请求。用户导出的原始结构没有上传。用户后来补充的第三方 google-voice-translation-ui.cjs 只负责渲染与预览，未上传。后续自检增加译文禁止二次翻译、长文本折行、收发方向统一的回归。
- 本地 Windows Release 编译 -warnaserror、桌宠原生测试、模拟网页快捷键、桌宠设置和修复中心、Google Voice 测试及 681 节点匿名重放通过。未用客户账号实测。


## 历史记录（以下版本状态以当时为准）

## 已发布版本 392 的交接

**当前正式版 [67.0.392](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-392)** · [下载安装包](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/download/build-392/BeyondCommander-Setup.exe) · 136327769 字节 · sha256:a9e85f0019757ad89b24c73b4d1cc1f7b6712c85668d087f236ee069251511f9

- 正式发布提交 3a48229b71f83da3313c07e7b8bc024ef967e9a5。[GitHub 正式构建](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49037858405) 三个作业均通过，上传文件的摘要核对成功。未设置 RELEASES_TOKEN，独立公开下载镜像跳过同步。
- 390 先验证了安装器。[391 合并后完整自检](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49036915747) 提交 2546efd0c9b96f67c221943336dda64275d84df7 全绿后才发版。相对 391 只改了发版说明与一行工作流注释。后续沿用 main、[checks-only] 预检和只发正式版的流程。更新交接文档不会触发重新打包。

## 安装向导与桌宠成长

- 安装器换用出海指挥舱品牌插图和分步标题，常驻显示免费使用、个人制作和反馈说明。沿用 Windows 原生安装控件及安全确认框。
- 在「个性化 → 我的桌宠 → 右键菜单和动作 → 成长与进化」中设置阶段名称、累计输入字数、形象和进化动画。使用内置桌宠时，请先复制成自己的桌宠。
- 含初始形象最多 6 个阶段。默认按 1,000、5,000、20,000 字进化。可选星光绽放、光环扩散或关闭动画。自定义静态图片有浮动与特效，不包含整套动作图集。
- 右键桌宠选择「显示外观」，可固定以前的形象或恢复「跟随成长」。沿用本机累计字数。桌宠包携带阶段设置和图片，不会带走本机的成长进度。
- 升级前建议先保存工作和聊天草稿。

## 这次需要特别注意

- 389 仅有安装向导 HTML 和 PDF 预览，用户安装后反馈仍是旧界面。这次调整 installer/BeyondCommander.iss、installer/Build-WizardArt.ps1 和构建步骤，生成品牌 BMP、蓝色步骤标题、全程免费提示面板及完成页插图。安装器使用 Inno 原生控件，保留原生系统同意框，和 HTML 预览的圆角、按钮、特殊确认页会有差别。installer/Test-Wizard.ps1 启动真正的成品，读取首屏可见控件并上传 installer-window 截图。没有人工逐页复核客户机器的缩放布局，不能以静默安装通过代替视觉验收。
- 桌宠每个自定义资产保存 stages，每阶段存累计字数、名称、动画和可选 96×104 RGBA 图。最多 5 个升级门槛，严格递增，pet.json 上限 384 KiB。tools/prepare-pet-actions.cjs 负责界面、导入与清理，tools/prepare-experience.cjs 沿用清理后的元数据导出。选择形象时建议用透明 PNG。新静态图使用浮动与特效，不能自动生成整套动作帧。默认形象沿用动作图集。星光和光环持续 1.6 秒，升级触发，不会每次启动重播。
- src/Core/Core.S_Maint.cs 将 assetId 传给 src/Host/CommanderPet.cs。沿用本机 pet-state.json 的 Typed 计数，不记录文字内容。Looks 按资产 ID 保存固定外观，0 为初始，跟随时移除键。固定后继续累计，升级时保持外观。分享包不带本机解锁状态和固定选择。测试见 tests/pet/Program.cs 与 tests/e2e/pet-actions.cjs。
- 用户明确说固定标签重启后重复暂不处理，没有改标签逻辑。若重启排查，先看 src/Config.cs 的 PinnedTabs.Compose 和 src/Core/Core.D_Nav.cs 的 openPinnedTab，注意不能把同站不同会话合并。上次主界面美化稿不实施。客户低配一体机、第三方浏览器窗口层级和真实账号仍需实机验证。
- 以下 389 及更早的安装向导状态仅为历史记录。

---

## 历史记录 · 389

**当时的正式版 [67.0.389](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-389) 已发布**。[安装包](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/download/build-389/BeyondCommander-Setup.exe) 共 136245133 字节，sha256:f606e6f8e37d94a2722780c356c7c39f14b253fdd7aa4bc6483c8b63f38ba267。发布提交 cc69a9ef1fb1f068e044f3d21647a1fb238774c9。 三个作业通过，上传包 SHA-256 已核对。未配置 RELEASES_TOKEN，跳过公共下载镜像。

## 输入框翻译快捷键

- 保留原有默认行为。网页右侧「翻译 → 发送 → 回车」，Signal 输入框翻译栏「回车」，改选「快捷键翻译，点击发送」。点击「快捷键 F8」后按新组合。支持 F2、F4、F7、F8、F9 或 Alt 加字母或数字，可叠加 Ctrl 或 Shift，排除 AltGraph。
- 开启后普通回车在已接入的聊天输入框内不发送，Shift+Enter 换行，快捷键只替换草稿。用户确认后点击发送。切换会话、输入法组字、按键重复、译文返回前继续打字、翻译失败和手动点击发送都应列入回归。外观维持原样。
- 实现和接入见 tools/draft-shortcut.cjs、tools/prepare-workspace-ui.cjs。tests/e2e/draft-shortcut.cjs 使用模拟 WhatsApp、Signal 和翻译响应。未验证客户机的真实账号、插件冲突及系统快捷键占用。
- [387 全量预检](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49029575860) 通过。388 在运行中升级步骤超过 10 分钟仍无结果，随后取消，原因未确认。仅调整工作流注释后[重新构建 389](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49032684217)，保留安装和覆盖升级检查。若复发先检查执行器和最后一个安装测试阶段的日志。

## 下一位开发者先看这里

- 只走 GitHub main 正式版。开发提交用 `[checks-only]`。最后一次完整绿灯后，再用普通提交发版，不能跳过安装升级检查。构建使用工作流固定的 payload 提交，编辑 tools 下转换脚本，别直接改 stage 或下载包里的生成代码。
- 首页「AI 密钥」统一管理通道、名称、模型、代理和余额。预设模型来自网页翻译的 MODEL_LISTS，点刷新才向固定服务端发请求。候选项不保证账号权限。AiModels.cs 读取文本模型，AiBalance.cs 按通道查额度，沿用代理配置且禁重定向。余额手动刷新，内存缓存上次结果，改密钥后失效。DeepSeek、Venice 为账户级，OpenRouter 为密钥限额。自定义仅支持同源 HTTPS GET、点分 JSON 字段和用户填写的单位。没有统一余额接口的服务明确提示查后台。不得记录原始响应或密钥。
- Signal 和网页的密钥编辑表单及统一通道库入口已移除。旧配置保留，免费选项包括谷歌、微软和本地混元，另保留关闭。注意 Signal 微软 ID 为 local，网页为 edge。tools/compact-channels.cjs 在 prepare-workspace-ui.cjs 两条构建路径中生效。网页聊天侧栏顺序为翻译、回复、客户、录音、更多，POF 原本不显示客户。偏好只管提示词、上下文和缓存。首页服务正常状态弱化，固定标签右键第一项仍是导出当前页面结构，管理操作在子菜单里。
- 新网页首次读取和已打开网页刷新全局配置见 Core.R2_Inject.cs。Signal 面板离线时由健康轮询恢复同步。既有单独密钥优先。网页与 Signal 都要按聊天保存语言，只有明确要求才改默认。优先回归新聊天默认、会话切换时草稿取消和异步写入。网页识别依赖 URL、WhatsApp 标题或稳定会话属性，未提供独立标识的网站仍可能串用设置。
- 网页翻译并发上限 3，后台 2，本地混元串行。减少上下文重复计算及存储等待，混元带背景时回显指令在原时限内精简重试，普通 AI 检测指令回显。错误译文仍需拦截，保留切换服务前的同意流程。没有真实付费 API 压测，勿承诺延迟数字。
- 修复补丁读取和环境就绪重试、旧消息循环退出以及重复注册。侧栏右键「重新载入补丁」会提示保存输入后刷新当前标签，要求当前窗口、指挥舱导航、目标标签与会话一致，绿色模式不注入。AdsPower 和比特设置可以唤起客户端，ADS 无界面服务仍需先退出。保留内置下载引擎，移除两个 Neat 入口。仅符合条件的同源 HTTPS 下载走分段，不承诺所有链接提速。
- 桌宠形象和动作按服务选择模型，允许手填 ID，显式选择后不切换模型。安装向导十页设计及免费声明本轮仅预览，未替换正式安装器。作者名是「超越3」，个人制作。
- 验证覆盖浏览器模拟数据、配置、密钥恢复、Windows 安装和升级。没有客户低配一体机、真实 AdsPower/比特托盘、真实聊天账号和各家密钥，仍需现场回归。临时核对 Signal 包内原始 UI 的检查步骤已从最终流程移除。历史日志与测试资料不要复制进安装包。


## 以下为历史版本 370 及以前

**最新正式版 [67.0.370](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-370) 已发布**。发布提交 3a2ecafe443f472932f282e5c09c665a3d952a26。[GitHub Actions](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49014533075) 三项作业成功。与 369 相比仅修改一行工作流注释。安装包 136197242 字节，GitHub 返回的摘要与构建产物一致。工作流使用 GitHub Release 资产元数据比对，不是另行下载后计算哈希。独立公开仓库缺少 RELEASES_TOKEN，未同步。

[下载正式安装包](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/download/build-370/BeyondCommander-Setup.exe) · SHA-256 `fc8800c2dfdb7d1be30882bb058b99d9ae4852729332ab85c3c384fa11a8e1c2`

## 370 时的交接（历史）

- 用户指定 GitHub main、只发正式包，先自检修复再发布。代码提交保留 [checks-only]，确认完整工作流通过后才提交只改注释的普通提交发布。只改 .md 不重新打包。
- [369 发布前全量验证](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49013329613) 对应 29780468e3181bdf9b191958b93d4af36b6fa067。77 个步骤成功，包含 30 个 e2e 作业步骤、9 个媒体作业步骤、38 个 Windows 构建步骤。数字按 Actions 步骤统计，包含准备与清理。366 在确认恢复备份写入风险后取消，367、368 被后续自检取代。
- 代码检查覆盖 main 应用、构建、安装、辅助工具、测试及评估脚本。检查时按 Git blob SHA 核对了 232 个文件（换行统一后），包含 89 个 C# 文件、103 个 JS 系列文件和 19 个 PowerShell 文件。未逐行人工审阅所有文件及上游 payload。锁定的 payload 为 954ab0eb14f46b3b1ee066d1cda60ee428f6f799。
- 本地 Release 主程序、签发工具、桌宠、密钥恢复和加密测试项目均以 -warnaserror 重编通过。Directory.Build.targets 仅在非 WPF 的 WinForms 项目移除不使用的 WebView2 WPF 引用，避免 WindowsBase 冲突。单独开启 AnalysisMode=All 的 368 源码检查为 0 错误、1,874 条警告，包含 MSB3277（369 常规编译已消除）和大量 CA2007、CA1031、CA2201、CA5392 等规则提示。没有把全规则警告当成已清零。新增代码已改用私有锁，备份继续执行时明确界面线程上下文。
- 脚本生成位于 tools/prepare-experience.cjs、prepare-pet-actions.cjs、prepare-ai-keys.cjs 和 assets/settings-controls.css。保持 setrow 开关和选择框，支持 base-select 的 WebView2 使用主题选项，旧内核回退，按 Esc 不连带关闭弹窗。tests/e2e/pet-actions.cjs 复测浅色、深色、窄屏、控件样式、提示区和键盘行为。新设置请使用指挥舱已有组件，检查完整弹窗及展开的选项，避免仅凭源代码判断外观。
- AiKeys.cs 不将读取失败当作空列表，未自动启用历史备份，Signal 同步也受保护。恢复前先异步检查，再在 finishExit 最终确认 PatchStore 写入结果。DurableFile.PendingWrites 防止分身删除后旧队列写回。tests/key-recovery 和 tests/securefile 覆盖对应回归。未使用真实用户数据或 API 凭据。本机 DPAPI 测试受沙箱限制，加密与恢复以 GitHub Windows 日志为准。
- 另以本机模拟窗口连续停靠 100 次，检查前台、上下层级与最小化状态。回环 WebSocket 12 轮验证关闭帧，模拟同名快捷方式、备份恢复第二个文件被锁时的回滚、HTTPS 登录页回退。实际 ADS、比特、客户集显设备、真实 Google Voice 和外部图像服务仍需实机复测。实际下载加速有文件类型、同源、大小等限制，不含 Neat 源码。

## 从 67.0.356 升级的变化

### 新增功能

- 下载。受管理的浏览器使用当前用户的 Downloads/出海指挥舱 文件夹。内置分段引擎复用登录会话，支持部分同源 HTTPS 文件。有限内存或内存未知时走两路、8–64 MiB，其余设备最多四路、8–128 MiB。不符合条件的文件走浏览器原生下载。下载期间请保留来源标签页。Neat 仅有可选入口，无需安装即可使用内置引擎。
- 桌宠。支持填写形象效果、选择兼容图像接口、设置待机、左键和拖动动作，可选固定位置或空闲漫游。自定义动作名称含“绕屏”或“喷火”能触发对应特效。桌宠图集、动作和菜单可以一起导出 ZIP。累计输入达到 1,000、5,000、20,000 字会分阶段变大并增加装饰，不会重新生成全套造型。
- API 与网站适配。统一密钥支持配置 SOCKS5 主机、端口、账号和密码。当前网页标签右键可导出结构 JSON，便于分析网站布局。提供给他人前仍应检查其中的站点标识。

### 修复与体验改进

- 窗口。调整拖动、切换账号、停靠、时区菜单和主题切换时的层级及焦点处理。浏览器顶栏测量异常时可重试。弱化边框，按实际文字高度布局授权页，尝试抑制受管理浏览器的翻译提示。
- 翻译和下载。Google Voice 保留可见正文、换行和图注，过滤隐藏说明、附件标签、时间等。聊天在底部时跟随分批变高的译文。修复部分登录下载取到未登录版本、过期链接把登录页保存成压缩包的问题。
- 设置。统一下拉框、漫游开关、工作场景勾选、取色按钮、滑块和代理表单。预览提示不再盖住设置。切换服务保留照片和效果。支持新版 WebView2 展开菜单主题样式，旧内核保留系统展开列表。
- 数据和稳定性。密钥文件异常时阻止误写与同步删除。关闭浏览器连接时只清理一次。恢复备份前确认翻译及跟进资料已经写盘，失败或超时则取消恢复。避免删除分身后排队写入重建文件，创建快捷方式时避免覆盖同名文件，卸载时按分身实际位置确认归属。
- 仍需客户实机验证不同集显、缩放比例、外部浏览器版本、Google Voice 实际页面及自定义图像供应商。

---

## 历史交接记录

## 发布前自检

用户要求先自检到没有已知问题再推包。提交消息含 [checks-only] 时 main 工作流完整跑测试、编译、安装、升级，不执行发布、发布校验或公开同步。不要用未带标记的修复提交试跑。360 已在发布前取消；361 仅自检发现 translation-bottom.cjs 的底部偏差 234 px。改为按滚动容器合并同批变化，通过上次位置区分滞后滚动事件与用户向上翻。新增连续多帧变高测试并保留原断言。已增加生成后 GV 消息初筛和二次筛选联测，及 Chrome 中文组合输入紧跟标点的测试，避免仅测试辅助函数。

## 359 后第二轮修复（优先于下方旧记录）

- tools/assets/parallel-download.js 回退时区分文件与网页。只有原链接指定 download 且服务器确认文件类型时才沿用下载名。检测到重定向、HTML 或错误时以普通链接打开。已在本机 HTTPS 验证普通链接、显式下载、302 跳转到登录页及普通小文件的原指定文件名。仍需客户环境复测登录态、代理和下载站点差异。
- Core.B_Win32、Core.F1_Tabs 和 Core.R_Theme 调整浏览器停靠、切换与遮罩的 NOOWNERZORDER；跨窗口切换先检查双方 owner，跳过自身定位和借用置顶窗口层级。重点在多应用叠放、快速切换账号、时区菜单和跨屏拖动时验证，尤其关注一体机。
- tools/prepare-experience.cjs 的 voiceBody 读取实际 DOM 的可见文本，按块元素和 br 换行，附件内保留 caption、figcaption。compositionFilter 在 30ms 内按同一编辑器交叉事件与短时内容指纹去重，不保存正文。tests/e2e/parallel-download.cjs 有对应回归场景。GV 仍需用客户实际 DOM 验证。

## 正式版 67.0.359

[GitHub Actions 359](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49001828387) 全部通过，包括普通用户首次安装、运行中升级和发布摘要校验。[正式发布页](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-359) 对应源码 8125a8136a34cf7e921864752250a5d11f2c7d08，安装包 SHA-256 为 9e2a60d3a46a340258b79ef3a1369203cf55c2885e701d1ef4d1f73af370e81d。本次 RELEASES_TOKEN 仍未配置，独立公开仓库跳过同步。

- Core.O_Lift 将手势与起始账号绑定，结束时同步清理，并用序号阻止旧回调影响下一次拖动。Core.D_Nav 在隐藏测量失败时保留 3 秒冷却，常规轮询仍继续，后续重新显示可重试。复测拖动中切账号、连续两次拖动、弹窗焦点，以及启动时切账号。
- 下载改成仅同源并沿用浏览器登录状态，低内存或未报告内存的设备同一时间一个加速任务、两路、8–64 MiB，其他设备最多两任务、每个四路、8–128 MiB。超出范围走原生下载。旧版“不带 Cookie、512 MiB”已失效。tests/e2e/parallel-download.cjs 覆盖同一 URL 按会话返回不同文件、超限回退、乱序合并与实体变更、IME 提交去重、GV 图文正文。
- 桌宠漫游位置读写均使用当前显示器工作区。tests/pet 增加拖动后隐藏再显示位置断言。输入法去重仅针对同一编辑器 30ms 内两类等长交叉提交事件，不保存正文。GV 测试使用模拟页面结构，请在客户实机复测实际 DOM。
- 工作流链接见 [正式构建](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/workflows/build.yml)。注意独立公开仓库需要 RELEASES_TOKEN。

## 正式版 67.0.358 已发布

[构建 358](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/48996790076) 的 ffmpeg、e2e、Windows build 全部成功。正式源码提交 5bd3f5e1fa6eaea834dce10a2a7fc779eaf08ae1。[正式发布页](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-358) 的 BeyondCommander-Setup.exe 为 136226603 字节，SHA-256 为 8199806e8842440d1288de0fad78c1ca47e8c0d6bb3bf57daea0121eb814ea79。安装和运行中升级、上传后摘要校验均通过。**独立公开仓库没有同步**，日志明确提示 RELEASES_TOKEN 未设置。下次公开分发前先处理凭据，不要直接重跑已发布的同名标签。

GitHub 的 Windows 加密测试通过。受限本地环境曾出现 DPAPI 错误码 2，代理测试改用内存中的虚拟密钥和本机模拟 SOCKS5 服务，认证、域名传递、拒绝连接、不同 API 隔离均通过。尚未使用真实服务计费或在客户一体机上验证。下载引擎直接由项目源码实现，不依赖 aria2、Neat 或外部下载进程。下载测试验证文件一致性，未测试公网提速倍数。

## 开发方式

用户指定直接在 main 推进正式版，用 GitHub Actions 验证并发布。不要另开测试版。基线 build-356、702885c7，界面基于工作流锁定的 payload 954ab0eb。改界面请改 tools 的生成步骤，不能只改临时生成的 JS。正式构建编号以 Actions 的 run_number 为准。日志和客户截图保留在本地，不要提交。

## 窗口问题优先回归

诊断包 20261211-0949 和 commander.log 对应美东 09:48:38.990，出现 own bar measure timeout ads switched away。原本在开始测量时就记成测完。Core.D_Nav、F1_Tabs、Tab 现在区分测量进行中与完成，切走后重新测。需在 150% DPI 下连续开多个 AdsPower 环境，刚出加载动画就切账号，再切回。检查原生标签栏、窗口边缘、白屏、焦点及中文输入法。日志只能证实测量中断，尚不能证明所有露框原因相同。

Core.O_Lift 先降为子窗口再隐藏，定位时保留所有者层级。Core.T_Menu 收起前检查前台归属。复测时区菜单后点击网页、外部应用、拖动、最大化和跨屏，检查其他应用的最小化状态。低配一体机和笔记本分别跑 100/125/150/175% 缩放，验证授权页和玻璃边。未关闭 Windows 全局功能。

## 功能范围

- 托管 Chrome、AdsPower、比特启动参数启用 ParallelDownloading 并请求禁用浏览器翻译提示。仅重新启动的兼容内核有效。Core.R_Theme 在浏览器连接时指定用户目录下 Downloads/出海指挥舱。验证并发重名、需登录附件、无法分段和各自代理。Neat 仅提供官网及扩展入口，没有捆绑、提取或自动安装第三方程序。若需默认 Neat，先确认厂商集成方式和再分发授权。
- tools/prepare-experience.cjs 在已有生成步骤之后处理 GV 文本筛选、标签右键结构导出、玻璃边、桌宠。用户提供的 GV 参考是展示层，没有真实消息 DOM。需要在英语、西语界面验证纯文字、纯图片、图文混合、本人消息和读屏文本。结构报告排除正文、输入值、完整 URL，保留主机名和部分 class，分享前检查。仅当前顶层页面和开放的 shadow root。
- AI 密钥编辑器提供 SOCKS5，凭据随密钥经 SecureFile 存储。按请求内实际 API key 识别，重名密钥存在代理时拒绝歧义。覆盖主程序转发的翻译、桌宠、AI 排查。未覆盖独立 Signal 网桥直连及不经过主程序的接口。用自有测试端点实测认证、错误密码、无代理通道和请求出口。禁止记录真实客户密钥或代理密码。
- 自定义桌宠接口选择首页已存的 OpenAI 兼容自定义服务，需 HTTPS、图像编辑接口和 b64_json PNG 返回。选服务后再选照片。空描述沿用 Q 版，图像固定四格，AI 动作八帧。ZIP 仅含 pet.json 和 spritesheet.png。点击、待机、拖动和漫游随动作导出。角色成长计数存在本机 pet-state.json，跨桌宠共享，不随包导出。受支持页面只上报输入事件字数，不保存原文，粘贴不计。1000、5000、20000 字变化体型和装饰。不是重新生成多套角色。动作名包含“绕屏”或“全屏飞”触发约八秒沿所在屏工作区飞行，“喷火”触发独立透明特效层。尚无通用粒子编辑器。复测拖动中断、锁屏、休眠、低配机器负载和中文输入法计数。

## 验证

本地对选定源码运行 dotnet build、tests/pet，使用固定 payload 执行 prepare-wa-contacts、prepare-workspace-ui 和 build-patch-bundle。tests/e2e/pet-actions.cjs 用本机 Chrome 运行，增加 ZIP 导出后重读并验证动作、预设和不带密钥。完整正式版结果查本次提交的 GitHub Actions 与 Releases。优先处理失败的 job，再继续实机回归。不要把构建成功当作实机复现通过。

## 内置下载引擎与构建记录

357 因 tests/e2e/personalization.cjs 仍查找原来的 Q 版按钮而中止，未发布。随后同步测试标签。用户明确要求下载引擎源码内置，不附带第三方下载进程。Core.Downloads.cs 调度每个任务最多四路、整机最多两任务，tools/assets/parallel-download.js 在浏览器隔离上下文走原浏览器网络，按 4 MiB 分段，核对强 ETag、Content-Range、长度和顺序。适用正常注入的顶层 HTTPS 页面、同源无参数链接，明确 download 的受支持文件和直接压缩包链接，8–512 MiB。探测不带 Cookie。其他下载由浏览器处理。绿色模式不注入。关闭源标签会中断合并前的下载，暂不支持跨重启续传。测试 tests/e2e/parallel-download.cjs 用真实浏览器和模拟调度验证乱序分段、版本变化回退、临时链接绕过，仍需实机验证大文件、断网、取消、登录和代理。
