# 聊天适配、发送防护和翻译复核

## 范围和结论

以 `build-749` 为基线，核对 `build-746..adecf65` 的实现与回归，逐项复核后选用。保留 749 的 Google Voice 专用附件识别、单图测试、安全框布局、WhatsApp 焦点交接、Telegram 两版行高适配。未直接合并旧分支。

清单覆盖注册表、适配器、发送和翻译核心、注入入口、兼容脚本及相关测试。静态项检查了职责、调用、选择器、状态或测试断言，风险路径另做构建产物验证。除下述独立实测，其他入口的实际执行状态以整仓验证记录为准。**不能凭这些结果发布**。合成站点无法证明实际账户页面、远端上传或真实回执可靠。

### 旧项逐条处置

表中实现路径省略 `frontend/`，网页脚本位于 `patch/contentscript/`。测试短名位于 `tests/e2e/`，扩展名为 `.cjs`。表内编号沿用旧清单。主工作台和 Signal 网页桥分工交界处可在对应报告查看另一侧。

|旧号|级别|749 的根因和本轮采用方式|回归证据|
|---|---|---|---|
|23|P0|POF 刷新器在翻译器单实例之外，只看到原生框。将 `adapters/pof-page.js` 的观察器通过 `pof.js` 接入就绪后的翻译器，刷新前问 `core/safe-composer.js` 是否仍有草稿、选字、待发或已切走会话。读不到时保留页面。|两个 POF 域名在 `sites-send-safety` 均通过。合成隐藏事件、调用构建包真实五分钟回调，当前、暂存、原生草稿均阻止重载，空闲时真实导航。没有等待五分钟。|
|24|P0|工具栏消失时 `wbx-translate.js.in` 的 `ensureUI` 重建组件，遗失闭合安全框内容并叠加样式。恢复原组件和样式，由 `safe-composer.suspend` 停止未完成操作。另补子节点被拆除的情况。|旧包恢复为空，预期为 Reply in B。`safe-composer` 通过切换、拆分重挂、单份样式和恢复发送。|
|25|P0|WhatsApp 的预览只比较视频本体地址，复用视频节点、替换子资源或根附件编号后，旧配文仍可确认。`adapters/whatsapp.js` 改用 `secondary.js` 的共享观察，保留相册按钮中的缩略图，并保留 749 的 `watchStaged` 优先级。|`wa-send-safety` 覆盖视频子资源、附件编号、选中项及原图不变时仅发一次。|
|26|P2|联系人栏换容器后拖动手柄仍绑定旧节点，重复创建监听和样式。复用同一个手柄和样式，`ResizeObserver` 换绑当前容器。删除重复的首次延迟安装和手柄定位计时。|`wa-language` 验证 310→350 像素、换容器保留 350、换手柄后拖至 390，以及中途失去捕获后的页面交互。|
|27|P2|通用历史去重在各候选间逐对做包含判断。`core/translation-scan.js`、`adapters/messages.js` 和 `pof.js` 利用集合沿祖先链过滤，保留最外层候选的原顺序。|`tests/translation-pipeline.cjs` 及浏览器基准验证先遇到后代、长列表、随机嵌套和对象身份。数据见下。|
|31|P2|`tests/translation-review.cjs` 提取函数时缺失边界，截断文件会无限循环。增加函数定位、长度上限和明确的缺失、未闭合报错。|缺失、截断断言以及正常的空译文判定均通过。|
|32|P1|`wbx-media-draft.js` 异步等待预览时可能复用其他会话的编辑器。打开媒体栏时绑定会话、地址、代际和编辑器，每个原生事件交接前重新核验，切换即终止。|749 在首个 input 切换后仍向新会话派发八个事件。`sites-send-safety` 用内存 File 和 DataTransfer 触发 input、change、焦点、粘贴、拖放等切换，修后未越界。证据限于附件进入草稿。|
|35|P0|可信写入两次全选失败后仍向当前焦点发退格，可能误删搜索框内容。由宿主通信模块移除无确认的退格清空，复核焦点和会话。补 `wa-send-safety` 真实按键场景。|旧包在合成搜索框发出 18 次退格。修后切换焦点、第二次成功、确认发送和失败保留均通过。|
|36|P1|HTTP 200 的部分输出可带顶层或候选内的截断标志。旧请求和诊断判定不一致。由 `bt-translate-core.js` 统一 `incompleteOutput`，网页请求、通道探测、HyMT 和 Signal 桥共用，非字符串不再转成正文。|`tests/translation-dialogue.cjs` 旧包复现，新包 13 项通过。`tests/translate-core.test.cjs` 验证可恢复的后续完整输出。未联系真实模型。|
|65|P3|主工作台残余检查窗口没有入口及对应宿主方法。主工作台移除孤立逻辑，`tests/patch-inject.cjs` 验证实际调用对应宿主桥。|构建产物接口核对通过。|
|68|P3|`signal-picker-focus` 在打包阶段失败或进程退出后会留下临时目录。先注册清理，限定在测试独占目录。|实际选择器、翻译和窄框通过。正常退出后未残留目录。强行终止进程无法保证退出回调。|
|69|P2|`wa-bubble-style` 对页面脚本异常只打印日志。收集并断言未处理异常为空。|深层包装气泡、前景色、背景和时间通过。|
|70|P2|`signal-desktop` 预览行点击仅在页面抛异常，可能漏报。保留元素状态并显式断言未误选。|检查构建包对应选择器和断言。桌面整套在隔离窗口站运行，结果见总表。|
|71|P2|`tests/patch-inject.cjs` 旧 VM 的窗口与全局不一致，仅检查 chrome。统一窗口和全局对象，比较前后所有自有属性。|MAIN 无新增全局属性、私有 globalThis、源码标记、清单与构建检查通过。|

### 在旧修复之外发现的问题

|级别|复现与根因|修改位置、行为和回归|
|---|---|---|
|P0|相同会话 DOM 编号在 Google Voice 不同账号、不同条目或 TextNow 不同页面复用。编号优先于地址，旧草稿跟随到新会话。仅修草稿后，原先选择的中文目标仍会被新账号继承。TextNow 的 `conversationId` 和 `/messaging/conversations/id` 还会恢复上一条无关草稿。|`adapters/messages.js` 的 `sessionKey` 联合已有标识和站点地址，仅供草稿和 `core/translation-contacts.js` 的会话偏好等使用。`google-voice.js` 加入账号路径和条目，`textnow.js` 补查询及路径。`sites-send-safety` 的共享编号、无编号、中文原稿、切回恢复、目标语言和非会话显示参数均通过。|
|P0|旧的整栏恢复依赖子节点完好。先移除标签，再卸载整栏，仍会丢草稿。|`wbx-translate.js.in` 保存组件引用，只重挂无父节点的原部件，保留弹窗正在使用的输入区。部分拆卸、重建和跨聊天原文恢复均通过。|
|P0|相册按钮在换图时只改变选中属性或 `srcset`。最初修复仅检查资源子节点和附件 ID，仍把核验过的旧视频配文发出。|`adapters/secondary.js` 快照加入选中、当前项及候选资源。换图后保留原稿，正常确认仍只发一次。|
|P1|即使会话仍正确，向上扫描文件控件也可能先找到同页另一聊天或已有草稿的上传入口。合成样例显示另一聊天的文件框被写入 clip.mp4。|`wbx-media-draft.js` 仅用同属输入区、空闲、类型匹配的文件框，交接时再核归属，跨区及占用场景回归通过。脱离表单的上传入口需由网页可接受的粘贴、拖放或手动添加处理。|
|P2|Signal 桌面标准组在引用变化处超时。`tests/e2e/signal-desktop.cjs` 一次心跳跨越多组表情和输入，间隔受机器负载影响。`src/Core/Core.SignalDesktop.cs` 的 `SdWatch` 正常每 950 毫秒续约，`inject/signal-desktop-guard.js` 在 12 秒后拒绝未续约的操作。|正常原序列在距上次模拟心跳约 5.4 秒时正确拦截引用。独立回推一次心跳后，提示变为连接已断开，原引用提示不会出现。现在各组分别断言已连接，并额外验证断线、回连后变更引用均不发送。原有 6.5 秒等待上限及正常正文断言保留。定向原序列通过。原失败日志未记录心跳，不能断言这是当次唯一原因。|
|P2|拖动 WhatsApp 侧栏时手柄被拆除，页面永久留下禁止选字和调整宽度的光标。|`adapters/whatsapp.js` 只在拖动期间监听，失去捕获、取消、抬起或失焦时撤销，并恢复仍由手柄管理的原样式。修前实测 none、col-resize，修后回到 text、auto。|

### 资料兼容性

未改 `getContactKey`、`stamp`、`crmThreadKey`、提醒键或 CRM 文件。原有 CRM 按联系人号合并的语义保留，Google Voice 的同一号码仍能看到同一份历史客户资料。在两个平台的合成页面中分别录入两份旧键资料，连续切换四次。Google Voice 的 first、second、另一账号 first、原账号 first 和 TextNow 的 query room4、路径 room6、单数路径 room4、原 query room4 都显示对应旧跟进，原备注未变，语言依次为中、英、英、中，模拟提交数为零。旧记录如果只有 DOM 编号，无法判断对应账号，不自动迁移到新地址。原数据仍保留，但个别会话需重选语言、发送模式或重新指定修订。若没有稳定编号，平台改写 URL 或标题仍可能导致偏好不能自动恢复。

## 逐平台适配与验证矩阵

`frontend/adapters/registry.json` 列出 11 个 ID，即十个网页适配器和一个桌面入口。Telegram 的 A 和 K 分列，Signal 网页桥在本地单独运行。以下为适配器约束和本地用例的覆盖范围，列出的测试入口并非每一项都在本专项重跑。

表中“通用弹窗”指 `secondary.js` 在对应站点容器存在、单一编辑器有明确配文标签且存在预览，或明确标识编辑消息时，才接管专属发送或保存按钮。表情从站点选择器或通用表情面板读入安全框，排除消息、贴纸、GIF 和普通页面操作。通用会话标识优先读 DOM 会话编号，只有明确聊天路由才可作为草稿恢复的后备证据。站点上传、移动端和账号灰度版本的差异需要另外验证。

|平台|页面、编辑器和最终发送|附件、表情、会话归属|重点回归入口|
|---|---|---|---|
|WhatsApp|`#main` 脚部 Lexical，编辑确认和正常发送分开。正文同时检查原生可见值及模型。|媒体区、相册缩略图、GIF 和独立配文，表情选择后恢复焦点。稳定号码或隐私编号，待识别时不凭同名恢复。|`safe-composer`、`wa-send-safety`、`wa-language`、`wa-login-guard`、`wa-bubble-style`、`wa-bare-ids`、`crm-no-loss`|
|Signal 桌面|主 Quill 和独立配文 Quill 分离，依赖选中会话及 `__sdGate.threadRevision`，普通发送与编辑另判。|附件轨和弹层快照，FunPanel、Radix 焦点归还。旧带姓名标识迁移到稳定会话号。|`signal-desktop`、`signal-picker-focus`、`signal-contact-click`、`signal-escape`，官方版本仅隔离 CI|
|Signal 网页桥|本地桥自己的编辑器、发送处理和翻译流程，独立于浏览器注册表。|按桥内账号与活动会话定位。媒体、引用、草稿及同步见 Signal 专项。|`signal-entry`、`signal-translation-panels`、`signal-history`、`signal-recovery` 等，见 Signal 专项|
|Telegram Web A|`#MiddleColumn .Composer` 的 message-input 和 composer-main-button，编辑态单判。|Modal 的 caption-input 与 attachment-send，SymbolMenu，哈希会话、标题与引用快照。|`telegram` 联合 `sites-send-safety` 的独立启动锁，核查 A 版行高|
|Telegram Web K|`.chat.active .chat-input-main` 的 Tiptap，发送按钮和编辑确认按钮分离，核对模型选区。|popup-new-media 独立输入和确认键，emoji-dropdown，哈希会话、顶部用户名和 reply-wrapper。|`telegram` 联合 `sites-send-safety` 的独立启动锁，核查 K 版行高|
|Messenger|messages_table、Lexical 或 textbox，可信写入与可用发送按钮。|通用弹窗、原生表情、独立图片。会话编号及普通或 e2ee 私聊路径。|`sites-send-safety`、`sites-bubbles`、`crm-no-loss`|
|Facebook|messages 页的 ChatTab、Draft 富文本和按钮。首页悬浮对话与非消息表单单独保护。|通用弹窗和表情，messages 下普通及 e2ee 路由，普通首页不套用整页翻译。|`sites-send-safety` 覆盖 messages 与根路径，另有 `sites-bubbles`|
|Instagram|私信页支持 Slate、ProseMirror、textbox 及按钮，区分居中提示和正文。|通用弹窗、表情与独立图片，DOM 编号或 direct/t 路径。|`sites-send-safety` 包括 www、裸域与首页，另有 `sites-bubbles`|
|Google Voice|gv-message-entry、gv-message-compose 下 textarea 等，单张图片保留专用 MMS 入口。|缩略图由 `watchStaged` 优先监视，gv-emoji-picker，账号路径、itemId 或消息路径与稳定编号联合定位。|`sites-send-safety`、`gv-layout`、`native-download`，另验跨账号同编号|
|TextNow|会话输入区、textarea、发送按钮和独立布局。|通用弹窗、表情与图片，路径、conversationId、哈希 chat 和 chatId。|`sites-send-safety`、`sites-bubbles`，另验旧资料恢复|
|Snapchat|两个主机的 React 编辑器。有按钮时走按钮，无按钮时仅在唯一活动编辑器且无禁用、疑似按钮或弹层冲突时才允许回车。|通用弹窗和表情，不把配文当普通回车输入。会话编号或 UUID 路径。|`sites-send-safety` 覆盖 www/web 与 web 子域各自按钮及无按钮入口、重放和嵌套|
|POF|消息列表之后且横向范围相交的 textarea 或 text input，按钮发送。|通用弹窗、表情，inbox 或 messages 数字会话路径。后台刷新检查所有暂存草稿。|`sites-send-safety` 分别覆盖 www 和裸域，另有 `sites-bubbles`|
|Badoo|csms 聊天表单的 textarea，末位 active 操作为发送，首位附件按钮放行。|通用弹窗与表情，含语言前缀的 messages 路径。|`badoo` 和 `sites-send-safety` 覆盖裸域、子域和本地化地址|

`sites-send-safety` 使用 12 条聊天路由，另覆盖两条无按钮路径、首页、WhatsApp 及 Telegram 启动保护。各主路由验证编辑器模型、中文、英文、IME、连续输入或确认、点击与回车、原生表情、会话切换、编辑与附件弹层、残留正文和焦点，按实际入口执行。其他专项补充混合语言、纯表情、日语、粤语、中文目标、撤销、换行、引用、媒体、登录及搜索。不能据此推定每个平台均已验证定时发送、转发、多图、贴纸、语音和完整文件传输。

## 测量和回归记录

### 历史消息扫描

`tests/e2e/history-scan-benchmark.cjs` 从两个本地可信构建提取实际的通用扫描及辅助函数。复测命令为 `node tests/e2e/history-scan-benchmark.cjs <旧版patch目录> <新版patch目录>`。本机 Chromium 131.0.6778.33，无外部网络，同页相同节点。先在种子 749 下比较 60 组嵌套 DOM 的节点身份和顺序，全部一致。每个规模先预热一次，交替顺序各测五次，记录中位数。对照用 749 和完成扫描优化后的中间构建，后续改动未触及该扫描函数。

|同层消息数|749 毫秒|优化后毫秒|五次原始值，旧 → 新，单位毫秒|
|---:|---:|---:|---|
|100|1.2|0.4|1.2、1.1、1.4、1.4、1.2 → 0.3、0.4、0.5、0.5、0.4|
|1,000|69.5|3.1|69.5、70.6、72、55.6、68 → 4、2.9、3.1、3.1、2.9|
|5,000|1,948.8|23.0|2358.1、2029.6、1948.8、1719.1、1836.7 → 22.1、17.4、23.4、29.8、23|

耗时只度量 `genericTexts`，不包含构建、初始布局、网络翻译及宿主。实际开销仍取决于树深和样式查询。在 5,000 行的局部测试中仍可能超出单帧预算。多页的任务、内存和响应指标另见整仓记录。

### 本专项执行

独立目录按 `node tools/build-patch-bundle.cjs <隔离patch目录>` 生成双世界及兼容脚本。用无头 Chromium、模拟宿主、内存存储和合成事件，未使用真实账号、系统剪贴板、真实翻译或真实发信。对自动化的输入结果、模拟提交数组和可见元素分别断言。媒体交接只加速夹具的预览轮询，未放宽产品时限或判定。

|运行范围|结果|
|---|---|
|749 基线与定向反例|原生附件越界、工具栏丢草稿、可信写入误删、翻译截断皆复现。逐步补测发现相册选中变化、拖动中断、同编号跨账号偏好和 TextNow 查询地址问题。|
|中间构建 v2|`sites-send-safety`、`safe-composer`、`wa-send-safety` 全套通过。后续改动为拖动中断与会话隔离，登录抽屉另由主审复核。|
|中间构建 v3|`wa-language` 通过，包含语言切换、429 后恢复、连续草稿和拖动丢失指针。翻译核心及管线 18 项通过。|
|中间构建 v4|`crm-no-loss`、`crm-city` 和兼容包 `translation-dialogue` 13 项通过。新加 TextNow 查询地址用例在此版检出残留误恢复。|
|专项构建 v5|两平台完整定向场景、两平台旧资料各四次切换、`multi-page --fixed` 12 页滚动下 60 次独立切换、`wa-bubble-style`、`signal-picker-focus` 均通过。完整 `sites-send-safety` 输出 133 条通过记录，进程正常退出。此构建先于 WhatsApp 登录抽屉样式修正，最终验证见整仓记录。|
|Node|运行 `node --test tests/translation-review.cjs tests/patch-inject.cjs tests/translate-core.test.cjs tests/translation-*.cjs`，共 49 项，通过 49 项，无跳过。载入仓库生成的兼容包，注入测试自行构建临时包。|
|提交前检查|本模块 `git diff --check`、新增基准脚本语法检查通过。最终分支验证记录另列。|

### 清理依据和未覆盖风险

- 复核构建后的兼容扩展、网页隔离入口和桌面入口。POF 在站点工厂入口注册后不再另起登录轮询。WhatsApp 移除重复预览比较和延迟定位，已由共享快照及尺寸观察器接管。通用扫描去除重复候选数组。模型响应由共同函数核验。未删除旧扩展、宿主输入锁、双世界隔离、宿主最终核对或必要的兼容读取。
- 编辑器、媒体和会话都依赖第三方页面可观察的结构。当真实站点换框架、采用跨文档上传或复用节点且不暴露选中变化时，仍需隔离的授权账号和可回收测试数据复核。模拟媒体断言仅证明领取、预览和提交判断，不证明远端接收。
- 账号无法从地址或 DOM 识别、同一地址不公开会话编号、登录态被站点内部更换时，无法只靠前端断言完全隔离。CRM 旧键与会话翻译键不同，真实迁移应先备份并核对账号隔离需求。
- 本专项无头浏览器不能验证真实系统输入法、剪贴板、跨屏焦点、Signal 多版本客户端和安装升级。正式合并必须依照仓库门禁复跑全部必需检查。
