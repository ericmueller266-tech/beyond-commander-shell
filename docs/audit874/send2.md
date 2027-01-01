# Build 874 发送与交叉复核补充清单

逐行列明本轮实际阅读范围。“全文”表示已阅读本地源码或补丁文件全部段落，并核对表中的行为。未覆盖的外部服务、现场版本、真实数据及运行时组合不能据此判定通过。首轮证据见 [发送审查](send.md)。

## Signal 网页桥和 CRM 变更二次复核

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `tools/signal-input-gate.cjs` | 全文 | beforeSend 先取出并清除许可，再核验会话、编辑对象、正文和配置。编辑失败允许用原快照重新核对，旧授权不能重放。 |
| `tools/signal-caption.cjs` | 全文 | protectCaption 独立绑定弹窗、按键与翻译版本，空配文也要匹配原始会话及引用。编辑中拒绝动图。 |
| `tools/signal-draft-evidence.cjs` | 全文 | 原型读值与公开值比较，可信输入前后的绑定，bindSignalPress 消费本次按下并在移出、取消时撤销。 |
| `tools/signal-web-send.cjs` | 全文 | 交叉核对输入锁、状态代次、主草稿暂存、submitEdit 回执、编辑中选择 GIF、附件归属、手动中文回执失效条件和发送入口。 |
| `tools/send-safety.cjs` | 全文 | 核对拼入顺序，确认 bindSignalPress 与调用方同处桥接页面闭包。两种动图选择器分别接入 protectCaption。 |
| `installer/signal-draft-recovery.patch` | 全文 | 核对整条转发、失败队列、文件读取和异步图片编码、活动草稿与编辑草稿分离、单次查看限制。失败队列按会话保留未确认内容，未测试反复失败且不恢复时的大文件堆积。 |
| `src/SignalBridge/CdpClient.Context.cs` | 全文 | ReceiveLoop 解码并清空长度后才释放超过 1 MiB 的缓冲。核对 64 MiB 分片限制，失效连接、上下文重选、候选探测和挂起请求撤销。未测大量连续大帧的重新分配成本。 |
| `tests/e2e/signal-translation.mjs` | 约 159–210 行和 700 行起新增用例 | 同步许可、重放、重试、编辑目标改变、空配文、按住时译文返回、图片编码及停放草稿。VM 假事件必须与真实按键集成测试对照。 |
| `tests/e2e/signal-translation-panels.cjs` | 本轮全部差异，约 121、593–642、725–751、845 及 901–970 行 | 真实按键与指针和打包工作台交互，完整应用核对编辑 URL 和目标、旧回执、错误后重试、动图拦截、图片字节只使用新版本。 |
| `frontend/crm/boot.js` | 全文 | 外部刷新、隐藏、重现和退出均核对忙碌状态。DOM 观察器过滤侧栏、输入区和插件自身。 |
| `frontend/crm/panel-state.js` | 全文 | 打开、收起、异步重绘、前台恢复共用计时器，stopTimer 复位为 null。 |
| `frontend/crm/contact-directory.js` | 全文 | crmSessionBusy 涵盖新增和逐行写入。在恢复、合并、删除前后检查会话，核对回收站、同站筛选和详情入口。 |
| `frontend/crm/contact-editor.js` | 全文 | refresh 的版本号和主编辑器所有权，新增记录按保存前的修订号清理输入，重建后只访问新视图。 |
| `frontend/crm/contact/records.js` | 全文 | 逐行 pending、同一行重复保存、删除与回执、跨行重建、组合输入开始至提交期间延迟重绘，冲突记录采用版本前核对活动客户。 |
| `frontend/crm/contact/profile.js` | 全文 | 个人资料失焦保存、立即保存、导出草稿和重新载入。写入中不能放弃仍待回执的跟进记录。 |
| `frontend/crm/contact-session.js` | 全文 | 保存串行化、修改字段确认和 rememberRecord 只合并当前记录，保留其他待核对行的基线。 |
| `frontend/crm/contact-storage.js` | 全文 | 合并与增量写入、删除后的忙碌状态复核和异常路径。 |
| `tests/e2e/crm-no-loss.cjs` | 本轮新增的约 191–358 行 | 重建前后同值与异值草稿、迟到的新增/修改/删除、跨行选字、隔离世界计时器探针。探针依赖函数名，需结合打包后实际执行结果。 |

## 配置写回、手动选择与预览

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/settings-sync.js` | 全文 | settingsTail 串行排队，structuredClone 固定写入时快照。liveSig 与 adoptLive 合并后台配置后触发失效。 |
| `frontend/core/smart-reply.js` | 全文 | pickReply 最多列三条中文建议，绑定消息气泡、编辑器、epoch、配置与草稿。点击只执行填入或追加。 |
| `frontend/core/storage-events.js` | 全文 | 按监听器与键过滤后分发变更副本。监听器列表快照可容忍回调中退订。 |
| `frontend/core/storage-listen.js` | 全文 | 有按键监听能力时优先 addKeyListener，其余环境通过扩展 addListener 过滤。 |
| `frontend/core/live-preview.js` | 全文 | 检查打字通道付费同意、选字、不可见与超长草稿。预览复用需核对来源、变体和编辑状态。 |
| `frontend/core/preview-job.js` | 全文 | 450ms 合并预览任务，转正前撤销旧任务持有权。旧 finally 不得注销新的任务。 |
| `frontend/core/translate/quick-replies.js` | 全文 | 优先经安全输入框插入固定短语。原生回落路径核查 forceSetText、gate.remember 和 andSend 的调用顺序。 |
| `frontend/core/translate/rail-actions.js` | 全文 | 截图与导出使用原始输入、chatRevision 和联系人标识验证目标，桌面导出另核线程。 |
| `frontend/core/translate/reverse.js` | 全文 | 750ms 后启动回译，reverseKey 含会话、编辑、配置与文本。令牌变更后丢弃过期结果。 |
| `frontend/core/translate/undo.js` | 全文 | 撤销前核对可见编辑器、当前译文未被修改，再按原稿写回并检查结果。 |

## 气泡、上下文与后台工作

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/bubble-lookup.js` | 全文 | getBubbleCacheKey 按提供方、目标、语气和所需上下文分键，手改译文优先，拒绝回显。 |
| `frontend/core/bubble-storage.js` | 全文 | cacheEpoch 与 cacheGeneration 使旧合并失效，dirtyCache 逐对象删除。复核并行 pagehide 与导入情况下的 cacheWrite 复用。 |
| `frontend/core/hymt-queue.js` | 全文 | hyRun 按优先级出队，过滤 done 任务。release 自身幂等，避免旧回调释放新任务。 |
| `frontend/core/message-context.js` | 全文 | 方向按显式标记、位置和 RTL 推断，消息列表可复用 1.5 秒。复核输入与回复上下文的截取和过滤条件，位置推断仍可能误判方向。 |
| `frontend/core/term-match.js` | 全文 | prodContains 限定 Unicode 词边界检查到邻近两个 UTF-16 单位，避免对每次匹配复制整段文本。 |
| `frontend/core/translation-render.js` | 全文 | 复核 clearBubbles、watchBubble、startBubbleJob、translateBubble 与 scan。消息 ID、范围、时间和源文本共同复核，分离订阅者，待排孤立任务上限 40，原文警示不入译文。 |
| `frontend/core/translation-scan.js` | 全文 | genericTexts 通过 takeRecords 同步失效，IntersectionObserver 限制布局测量。移除元素后 350ms 清除失联记录、列表及监听目标。 |

## 适配器注册与正文取证（含首轮逐文件记录）

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/adapters/registry.json` | 全文 | 11 个注册项，允许的域名、路径和站点标识与适配器名称相符。 |
| `frontend/adapters/registry.js` | 全文 | resolveAdapter 分派注册项，安全输入节点用 WeakSet 记身份。 |
| `frontend/adapters/match.js` | 全文 | 核对主机和路径匹配入口及复用的清单匹配逻辑。 |
| `frontend/adapters/manifest-match.js` | 全文 | 核对清单 URL 规则的子域与路径处理，避免以部分字符串匹配域名。 |
| `frontend/adapters/caller.js` | 全文 | 核对调用端取得适配器及回调的入口。 |
| `frontend/adapters/messages.js` | 全文 | defaultContactKey 与 scanMessages，消息节点与组的失效条件，mayNeedWarning 与不一致收件人地址的联合分区。 |
| `frontend/adapters/recipient.js` | 全文 | 识别声明的收件人地址，核对尾斜线与非会话片段。 |
| `frontend/adapters/draft-context.js` | 全文 | watchComposer 监听引用、内容及表情属性，复核前 takeRecords。原地变化同样撤销旧许可。 |
| `frontend/adapters/controls.js` | 全文 | 活动菜单、认证字段、联系人和聊天按钮的分流。 |
| `frontend/adapters/composer.js` | 全文 | 组装编辑器、按钮和路由能力，复核 Adapter 的入口和作用域。 |
| `frontend/adapters/composer/action.js` | 全文 | 发送与保存区分，核对事件目标与唯一可操作控件。 |
| `frontend/adapters/composer/buttons.js` | 全文 | 发送按钮图标与标签、关联编辑区和歧义候选。 |
| `frontend/adapters/composer/candidates.js` | 全文 | 候选列表复用和失效，DOM 更新后重选。 |
| `frontend/adapters/composer/controls.js` | 全文 | 按钮所属表单与聊天区域，剔除非消息操作。 |
| `frontend/adapters/composer/editors.js` | 全文 | 可写输入候选和多编辑器冲突时的取舍。 |
| `frontend/adapters/composer/visibility.js` | 全文 | 遮挡、弹出菜单与不可见输入的判定。 |
| `frontend/adapters/composer/route.js` | 全文 | 事件目标归属及站点专用路由。 |
| `frontend/adapters/composer/media.js` | 全文 | nativeAction 与 watchMedia，纯媒体区域是否含正文、可疑附件及选中态。无稳定编号的按钮包裹缩略图需额外验证。 |
| `frontend/adapters/media-identity.js` | 全文 | bindMediaIdentity 比较节点、源、元数据、选中状态与逐个文件对象。看不到内部像素替换。 |
| `frontend/adapters/secondary.js` | 全文 | attachSecondary、watchPreviewMedia、editPreviewKey，忽略时间，剔除嵌套包装层的重复表情值，保留独立精灵。 |
| `frontend/adapters/editor.js` | 全文 | 汇合原生、DOM 和框架值，区分不明正文和确认为空。 |
| `frontend/adapters/editor/native.js` | 全文 | 配文和纯媒体区域检查，空上传按钮仅允许直接可用文件控件且无独立正文、值或编辑特征。对应宿主复制段需保持同步。 |
| `frontend/adapters/editor/bindings.js` | 全文 | 可选编辑器绑定与节点之间的对应条件。 |
| `frontend/adapters/editor/dom.js` | 全文 | 正文树遍历、换行、隐藏内容和内嵌元素处理。 |
| `frontend/adapters/editor/form.js` | 全文 | 表单关联、外部镜像字段与所见正文差异。 |
| `frontend/adapters/editor/mentions.js` | 全文 | 提及节点的可见文本和语义值。 |
| `frontend/adapters/editor/models.js` | 全文 | 第三方编辑器状态读取与模型不可用时的处理。 |
| `frontend/adapters/editor/react.js` | 全文 | React 受控值读取、值和 DOM 差异判断。 |
| `frontend/adapters/editor/verify.js` | 全文 | 最终核对正文、模型和宿主证据，歧义时阻断。 |

## 平台契约（含首轮逐文件记录）

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/adapters/whatsapp.js` | 全文 | 正文与页脚编辑、门户和独立附件入口，未确定联系人与可安全首次发送的区别。 |
| `frontend/adapters/whatsapp/caption.js` | 全文 | 图片、GIF 和配文输入区与后方正文分离，复核纯媒体入口。 |
| `frontend/adapters/whatsapp/contacts.js` | 全文 | 改名及联系人资料输入豁免条件，复核与聊天正文的边界。 |
| `frontend/adapters/whatsapp/edit.js` | 全文 | editDialog、editRowSave、editSave、nativeEdit，图标、中文和英文标签及多候选歧义，旧页脚和新弹窗均需锁定保存。 |
| `frontend/adapters/whatsapp/edit-watch.js` | 全文 | 原消息标识、编辑区域重建、引用节点与保存前的有效性。 |
| `frontend/adapters/whatsapp/message-layout.js` | 全文 | 消息行与正文挂载关系、译文布局。 |
| `frontend/adapters/whatsapp/open-reminder.js` | 全文 | 按原会话定位提醒，核对定位失败和取消路径。 |
| `frontend/adapters/whatsapp/reminders.js` | 全文 | waStamp 及已见编号、同名和改名、暂缺编号条件。持续无编号且同名仍缺区分证据。 |
| `frontend/adapters/whatsapp/sidebar.js` | 全文 | 空白和实际控件的区分，左右及逻辑边框和侧栏宽度恢复。 |
| `frontend/adapters/whatsapp/viewer.js` | 全文 | 媒体查看器与编辑弹窗的分流，遮挡时禁止误送后台输入区。 |
| `frontend/adapters/messenger.js` | 全文 | 独立消息路径、输入区、配文与按钮入口。 |
| `frontend/adapters/facebook.js` | 全文 | 聊天路径与嵌入页面边界，核对复用入口。 |
| `frontend/adapters/instagram.js` | 全文 | 私信路径、编辑及附件入口，排除非聊天交互。 |
| `frontend/adapters/google-voice.js` | 全文 | 账号、地址、会话切换和独立聊天区域。 |
| `frontend/adapters/google-voice/attachments.js` | 全文 | 暂存附件与可见输入框的范围。 |
| `frontend/adapters/google-voice/escape.js` | 全文 | 退出、清空与附件相关的 Escape 键处理。 |
| `frontend/adapters/google-voice/observers.js` | 全文 | 监听站点变化并过滤无关变更。 |
| `frontend/adapters/google-voice/message-body.js` | 全文 | voiceBody 对文本、图片、配文及已有译文的分离。 |
| `frontend/adapters/google-voice/message-rows.js` | 全文 | 可见行和消息内容选择器，核对行重用。 |
| `frontend/adapters/google-voice/threads-width.js` | 全文 | 拖动宽度、重建后旧 ResizeObserver 的解除。 |
| `frontend/adapters/textnow.js` | 全文 | 号码和路径、候选消息区域、发送与附件分流。 |
| `frontend/adapters/telegram.js` | 全文 | 线程标识、输入和回复区域与切换。 |
| `frontend/adapters/signal-desktop.js` | 全文 | Quill、独立暂存栏、附件身份以及暂存配文确认与纯附件发送的取证。 |
| `frontend/adapters/badoo.js` | 全文 | 多语言路径与末段收件人标识、消息和输入选择。 |
| `frontend/adapters/snapchat.js` | 全文 | UUID 路径及回车入口，核对路由变更。 |
| `frontend/adapters/pof.js` | 全文 | 消息、收件箱、会员控件和聊天内容识别。 |
| `frontend/adapters/pof-page.js` | 全文 | 后台刷新计时器，待发文字、图片表情、附件列表与仅有编号的暂存项。 |

## 注入和输入锁（含首轮逐文件记录）

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/inject/chat-credentials.js` | 全文 | 凭据操作作用域。普通密码及验证码用原生入口，未操作实际凭据。 |
| `frontend/inject/wa-typing.js` | 全文 | 按原会话 ID 核对，来源分别续期及释放，8 秒租期，pagehide 结束。 |
| `frontend/inject/signal-desktop-green.js` | 全文 | 就绪与普通模式隔离，检查绿色模式不加普通发送钩子。 |
| `frontend/inject/signal-desktop-guard.js` | 全文 | 桌面保护初始化、WeakRef、AbortSignal 和定时器释放，thread 和 Escape 行为。 |
| `frontend/inject/signal-desktop-guard/copy.js` | 全文 | 整条与部分选择的署名、直属译文，未触碰实际剪贴板。 |
| `frontend/inject/signal-desktop-guard/guard.js` | 全文 | 输入和事件转发门禁，普通入口与豁免。 |
| `frontend/inject/signal-desktop-guard/surfaces.js` | 全文 | 媒体拾取、搜索和联系人编辑分流。 |
| `frontend/inject/signal-desktop-guard/thread.js` | 全文 | 同名、虚拟行和标题中的图片对线程身份的影响。 |
| `frontend/inject/signal-desktop-guard/unread.js` | 全文 | 异步结果按行和代次核验、12 秒过期和悬停结束。 |
| `frontend/send-guard/manifest.json` | 全文 | 独立输入锁的匹配范围和文档起始时机。 |
| `frontend/send-guard/wbx-input-lock.js.in` | 全文 | 兼容入口展开依赖。 |
| `frontend/patch/contentscript/wbx-input-lock.js.in` | 全文 | 核对补丁与独立输入锁共用的代码入口。 |
| `frontend/patch/contentscript/wbx-main-send-guard.js.in` | 全文 | 主世界事件守卫的引入与依赖顺序。 |
| `frontend/patch/contentscript/wbx-media-draft.js.in` | 全文 | 媒体抽屉清理和对象 URL 生命周期。 |
| `frontend/patch/contentscript/bt-media-return.js` | 全文 | 返回票据与窗口归属。 |
| `frontend/media/attachment.js` | 全文 | 选择、粘贴和拖放交付前再次识别原会话，交付不等于发送。 |
| `frontend/media/draft-target.js` | 全文 | 草稿目标和 WhatsApp 会话锚点，页面切换后拒绝使用原目标。 |

## 安全框与事件（含首轮逐文件记录）

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/safe-composer.js` | 全文 | 初始化、输入接管、原生按住按钮事件出口和生命周期。 |
| `frontend/core/composer-delivery.js` | 全文 | 检查送出前的受众、正文和媒体证据，核验、焦点借还、失败恢复与第二条输入分离。 |
| `frontend/core/composer-drafts.js` | 全文 | 停放只留 draft 和 held，超 100 项按插入顺序逐出。 |
| `frontend/core/composer-focus.js` | 全文 | 焦点抢占、临时 inert 和恢复，核对切换后的归属。 |
| `frontend/core/composer-handoff.js` | 全文 | 原生焦点交接、可疑草稿清理前后复读与失败保持。 |
| `frontend/core/composer-input.js` | 全文 | 同次按压、可信输入、IME 截止时间、Ctrl+Z、粘贴文件剥离附带正文。程序撤销不一定派发 input，已提示复查。 |
| `frontend/core/composer-observers.js` | 全文 | 输入、外层、线程与布局监听器的挂接和重建释放。 |
| `frontend/core/composer-picker.js` | 全文 | 表情选择、原生拾取和返回草稿时的版本检查。 |
| `frontend/core/composer-placement.js` | 全文 | 宿主定位与缩放、弹窗内坐标及按钮预留空间。 |
| `frontend/core/composer-review.js` | 全文 | 目标语言检查、失败重译、预览转正、按键和附件变更。检查器按编辑器弱关联，防止停放记录保留旧 DOM。 |
| `frontend/core/composer/buttons.js` | 全文 | refreshShield 与 sendAction 根据是否核对及需否重译决定操作标签。 |
| `frontend/core/composer/draft-ui.js` | 全文 | 切换前记录语言与草稿，showDraft 区分保留手改值与复用原确认。复读新加的 hasCorrection 分支。 |
| `frontend/core/composer/insert.js` | 全文 | 工具插入时同步 draw 复核会话，refresh 在组合中延后重置，设置变化保留手改值和取消旧动作。 |
| `frontend/core/composer/paint.js` | 全文 | scrollAligned 复核实际位置，观察器释放、编辑首次预填、弹窗遮挡和锁定。 |
| `frontend/core/composer/readiness.js` | 全文 | 安全框就绪、可见与页面连接条件，核对原生点击前是否阻断。 |
| `frontend/core/composer/switch-chat.js` | 全文 | 收件人切换、编辑和配文门户停放顺序及 sign-in 清理，重新应用偏好后才恢复。 |
| `frontend/core/editor-write.js` | 全文 | 可信替换、框选和清理、写入重试及粘贴回落。 |
| `frontend/core/write-checks.js` | 全文 | verifyWritten 在多个稳定时间点交叉读回并允许明确的早期提交证据。 |
| `frontend/core/translate-draft.js` | 全文 | 原生翻译的草稿快照、翻译重试、目标语言核查和回填后核对。 |
| `frontend/core/events/action.js` | 全文 | 正文与翻译、直接模式、暂缺联系人时的旧中文目标保护。 |
| `frontend/core/events/button.js` | 全文 | 最终按钮和提交事件的同步关联。 |
| `frontend/core/events/capture.js` | 全文 | 核对原生和安全框按住、IME 和提及、按钮表单回车、纯媒体快照以及最终按键与按钮的消费。 |
| `frontend/core/events/confirm.js` | 全文 | 用户确认时读取当前正文、许可撤销和再次操作。 |
| `frontend/core/events/dispatch.js` | 全文 | 事件派发顺序、调用结果和编辑归属。 |
| `frontend/core/events/draft-evidence.js` | 全文 | 可信输入和异步标准化差异按草稿保存，核对重试触发。 |
| `frontend/core/events/edit.js` | 全文 | 编辑入口、保存前后校验和取消，避免改变普通聊天提醒。 |
| `frontend/core/events/input.js` | 全文 | 输入和组合事件更新证据，撤销不再匹配的确认。 |
| `frontend/core/events/media.js` | 全文 | 暂存图片、纯媒体、回车与按钮放行的状态检查。 |
| `frontend/core/events/plain.js` | 全文 | 普通文字提交前的当前正文、输入版本及最终许可核对。 |
| `frontend/core/events/safe-write.js` | 全文 | 安全框回填与页面正文最终复读条件。 |
| `frontend/core/events/verification.js` | 全文 | 发送前宿主校验结果与当次事件、编辑目标及可用性核对。 |

## 共用发送与翻译入口（含首轮逐文件记录）

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/send-startup.js` | 全文 | 早期输入锁、保护状态与完整翻译模块交接。 |
| `frontend/core/send-capture.js` | 全文 | 挂接捕获阶段事件与一次性放行。 |
| `frontend/core/send-events.js` | 全文 | 监听绑定、键盘按钮与提交入口、清理时机。 |
| `frontend/core/send-gate.js` | 全文 | 正文快照、许可与异步核验，主世界最终事件复核。 |
| `frontend/core/send-main.js` | 全文 | 主世界守卫初始化和共用模块依赖。 |
| `frontend/core/send-legacy.js` | 全文 | 兼容扩展在翻译未就绪时的独立锁。 |
| `frontend/core/send-confirmation.js` | 全文 | 手动确认的启用和失效条件。 |
| `frontend/core/send-policy.js` | 全文 | 中文原稿、已验证日语粤语和暂缺联系人时的授权边界。 |
| `frontend/core/chinese-policy.js` | 全文 | 中文文字、标点与常见全角符号筛选。 |
| `frontend/core/ime.js` | 全文 | 组合输入、选字与按键的防误发条件。 |
| `frontend/core/plain-draft.js` | 全文 | 普通正文、换行与含组合表情的差异。 |
| `frontend/core/main/extra-events.js` | 全文 | 主事件以外的触发方式和输入边界。 |
| `frontend/core/main/composition.js` | 全文 | 选字期间和选字结束后延迟事件复核。 |
| `frontend/core/main/context.js` | 全文 | manualContext 排除多编辑器、引用、附件和不明确正文，逐次 dispatch 核对许可。 |
| `frontend/core/main/fallback.js` | 全文 | 未识别按钮、回车与正文不明时的兜底。 |
| `frontend/core/main/chat-surface.js` | 全文 | 聊天区域确认，手机与验证码等非聊天表单豁免。 |
| `frontend/core/main/unknown.js` | 全文 | 未知编辑节点与图标按钮的处理。 |
| `frontend/core/main/popup.js` | 全文 | 小窗发送及菜单、非正文弹窗分流。 |
| `frontend/core/main/readiness.js` | 全文 | 翻译模块就绪应答与缺失时的阻断边界。 |
| `frontend/core/translate/editor.js` | 全文 | 识别活动编辑器、当前输入和正文快照。 |
| `frontend/core/translate/revision.js` | 全文 | 编辑器、地址与线程代次共同验证异步结果。 |
| `frontend/core/translate/boot.js` | 全文 | 可见性、就绪、周期检查及忽略自有节点的条件。 |
| `frontend/core/translate/history.js` | 全文 | 历史记录与旧数据兼容。 |
| `frontend/core/translate/invalidate.js` | 全文 | 配置变更时清理过期翻译和确认。 |
| `frontend/core/translation-contacts.js` | 全文 | 会话范围和用户标识衔接。 |
| `frontend/core/translation-preferences.js` | 全文 | 旧设置、按工作区与聊天的优先级及数量限制。 |
| `frontend/core/translation-cache.js` | 全文 | 缓存身份、更新和淘汰。 |
| `frontend/core/translation-request.js` | 全文 | 请求复用、取消及异步返回所属检查。 |
| `frontend/core/translation-pipeline.js` | 全文 | 共用翻译处理和结果回填条件。 |
| `frontend/core/translation-scheduler.js` | 全文 | 调度与结束回收、交互请求预留。 |
| `frontend/core/translation-session.js` | 全文 | 切换后会话设置的应用和同步。 |
| `frontend/core/translation-corrections.js` | 全文 | saveWebCorrection 的会话、变体、语言、编辑版本校验与存储后再次确认，刷新气泡不跨消息。 |
| `frontend/core/reply-clock.js` | 全文 | captureSend 保留计时对象，tick、finish、页面隐藏、恢复与释放分支。 |
| `frontend/core/rail-language.js` | 全文 | 语言选择和会话徽章。 |
| `frontend/core/rail-translation.js` | 全文 | 切换翻译设置、通道按钮和面板控件。 |
| `frontend/core/rail-refresh.js` | 全文 | 会话可见性、指标反映、侧栏和 dock 的开关避免重置独立按钮。 |
| `frontend/core/rail-preferences.js` | 全文 | 配置入口、缓存导入和清理。导入限制同源、50 MiB、10 万项，合并前后核对代次。 |

## 会话识别和客户入口

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/patch/contentscript/bt-contact-key.js` | 全文 | fromEvidence、aliasFrom、headerPhones 处理单一证据、混合行与号码，describe 遮蔽数字。 |
| `frontend/patch/contentscript/wbx-crm.js.in` | 全文 | 按站点和加载状态启动。核对联系人、记录、时钟 toLocaleString 显示依赖，页面隐藏和折叠时不再更新。 |

## 兼容包、队列与初始化

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/patch/contentscript/bt-clipboard.js` | 全文 | 复制按钮仅用显式传入的文本，回落 textarea 在 finally 移除并尝试恢复焦点和选区。未调用系统剪贴板。 |
| `frontend/patch/contentscript/bt-signal-integration.js` | 全文 | 127.0.0.1 顶层窗口且符合端口、来源、动作与 nonce 限制才转发。 |
| `frontend/patch/contentscript/bt-translate-core.js.in` | 全文 | 公共工厂的 include 展开顺序、浏览器和 CommonJS 导出、Hy-MT 请求上限。这里只核对模板与导出契约。 |
| `frontend/patch/contentscript/wbx-scripts.json` | 全文 | CRM、翻译与主世界三组脚本的世界标志和先后顺序。 |
| `frontend/patch/contentscript/wbx-translate.js.in` | 全文 | 加载去重、注册表、翻译调度、输入锁、安全框、侧栏、扫描和登录后启动的装配顺序。 |
| `frontend/patch/inject/bt-runtime.js.in` | 全文 | 运行时按文档和 frame 筛选分组，顶部页面用 URL 轮询、popstate 和 hashchange 补装，hostAlive 以 45 秒为限。 |
| `frontend/patch/manifest.json` | 全文 | 核对 manifest 第三版脚本、后台、权限、all_frames、声明世界及抽屉公开范围。 |
| `frontend/patch/drawer-relay.html` | 全文 | 先加载抽屉服务，再加载端口中继。 |
| `frontend/patch/drawer-relay.js` | 全文 | 按票据、扩展、顶层发送方、标签页和序号关联中继，处理抽屉关闭时的回信失败。 |
| `frontend/patch/background/worker.js.in` | 全文 | 后台模块装配、Signal scope 与 home 的入口限制，最后引入注入脚本。 |
| `frontend/patch/background/bt-custom-channels.js` | 全文 | 协议、域名、地址模式、参数与认证头校验。Gemini 以当前模型为准。 |
| `frontend/patch/background/bt-data.js` | 全文 | 数据页来源与快照、批量导入、恢复既有密钥、撤销前旧表完整性及路径格式。 |
| `frontend/patch/background/bt-log.js` | 全文 | 后台日志按有限类别脱敏。缓存 100 项、落盘 200 项，异常日志仅收自有模块。 |
| `frontend/patch/background/bt-remote-host.js.in` | 全文 | 选区、焦点令牌、每次选择前后确认，失败区分未尝试和写入未确认，只有自行挂接才释放调试器。 |
| `frontend/patch/background/bt-store.js.in` | 全文 | 队列上限 128，历史读写核对 epoch，缓存合并最多 800，applyPack 在快照上预演并一次提交。 |
| `frontend/patch/background/drawer-service.js.in` | 全文 | 媒体桥只使用面板登记来源。会话按标签与文档关联，30 分钟过期。按流检查预览类型和大小，错误时释放 reader。 |
| `frontend/patch/icons/icon-128.png` | 仅资源路径 | 核对 manifest 中同名声明。未读取像素及校验运行时显示。 |
| `frontend/patch/icons/icon-16.png` | 仅资源路径 | 核对 manifest 中同名声明。未读取像素及校验运行时显示。 |
| `frontend/patch/icons/icon-32.png` | 仅资源路径 | 核对 manifest 中同名声明。未读取像素及校验运行时显示。 |
| `frontend/patch/icons/icon-48.png` | 仅资源路径 | 核对 manifest 中同名声明。未读取像素及校验运行时显示。 |

## 翻译状态与页面交互

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/translate/activity.js` | 全文 | 请求与编辑器写入各有独立活动令牌。历史保留两端，确认限时 5 秒，复核后检查仍是原对象。 |
| `frontend/core/translate/compat.js` | 全文 | 仅一次读取设置、缓存与 epoch。XHR 端口 load、abort、断连互斥。 |
| `frontend/core/translate/dock.js` | 全文 | 切换 dock 时关闭媒体、客户面板并同步快捷回复状态。 |
| `frontend/core/translate/dom.js` | 全文 | 去除自有节点，明确区分写入稳定的空白归一化与最终逐字检查，图片和换行另行读取。 |
| `frontend/core/translate/preview-strip.js` | 全文 | 预览、回翻跟随输入区，隐藏或拾取期间收起，最多找五级父节点。 |
| `frontend/core/translate/profile.js` | 全文 | 内置、免费、自定义、DeepL 和 Gemini 的模型、密钥、地址选择。 |
| `frontend/core/translate/scroll.js` | 全文 | 弱关联滚动位置与行高，悬停不强制滚底，ResizeObserver 补偿上方高度。未实测快速重排。 |
| `frontend/core/translate/selection.js` | 全文 | 译文内选择与复制事件只在两端同属一个直属 span 时接管。 |
| `frontend/core/translate/settings.js` | 全文 | 切换语言先同步会话，发送方式在当前会话与默认范围间分流，变动时取消确认。 |
| `frontend/core/translate/sign-in.js` | 全文 | 已隐藏密码框仍需独立输入区和按钮或显式回车站点。登录页 1.5 秒后重试。 |
| `frontend/core/translate/site.js` | 全文 | 站点改版时按原因去重日志并显示发送被阻止的提示和导出入口。 |
| `frontend/core/translate/toast.js` | 全文 | 提示条位置避开预览栏，离线补充原因，复用 6 秒计时。 |
| `frontend/core/translate/venice.js` | 全文 | Venice 禁用附加检索和推理，提取文本候选，空回答报错。 |
| `frontend/core/translation-accounts.js` | 全文 | 主页管理的通道优先于旧共享快照。异步重载检查版本，活动通道变化撤销旧状态。 |
| `frontend/core/translation-appearance.js` | 全文 | 区分兼容版外观控件与普通版设计面板，装饰消息限制祖先范围。 |
| `frontend/core/translation-edge.js` | 全文 | Edge 请求限制 10 秒，区别主动调用、退避和取消，失败进入后备逻辑。 |
| `frontend/core/translation-style.js` | 全文 | 限制字号在 10–28，颜色格式和字体名按配置表过滤。 |

## 通道同意与诊断

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/channel-consent.js` | 全文 | 后备通道在页面内按目标分别同意，拒绝后不再反复询问。重新翻译前 valid 旧草稿，不自动发送。 |
| `frontend/core/channel-diagnostics.js` | 全文 | 仅用固定 Hello 进行检测，校验非空候选、模型及输出完成状态，限制响应长度 131072。 |
| `frontend/core/diagnostic-log.js` | 全文 | 错误、异常与拒绝按类别白名单记录，最多落盘 200 项，页面退出时尝试刷新。 |
| `frontend/core/provider-request.js` | 全文 | 按提供方与协议组装，拒绝截断和对话混入，DeepL 网关短暂错误只重试一次。已向主审报告回复入口在切会话时更换通道的风险。 |
| `frontend/core/translation-backoff.js` | 全文 | 按服务、地址、模型和密钥配额分区，最多保留 64 项。解析 Retry-After 和重置头，区分额度与频率。 |
| `frontend/core/translation-config.js` | 全文 | 内置提供方、旧键名迁移、已移除的 local 转 Hy-MT、关闭状态兼容和上下文上限。 |
| `frontend/core/translation-failures.js` | 全文 | 失败原因和字数脱敏，缓存 100 项、落盘 300 项。中文外发诊断去重仍在内存保留最多 200 条原文，未测实质占用。 |
| `frontend/core/translation-health.js` | 全文 | 识别排除搜索和登录，15 秒输入区、20 秒消息区缺失才提示。主动复制的诊断含 URL 路径前 60 字符，可能带收件人编号。 |
| `frontend/core/translation-hymt.js` | 全文 | 本机翻译串行槽、取消、版本和异常分类。背景等待超过 25 秒且已同意换通道后才可改用微软。 |

## 提示词、修订及联系人摘要

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/custom-profiles.js` | 全文 | 与后台自定义通道复核协议、认证、地址和模型处理。按消息类型提取文本并排除推理。 |
| `frontend/core/prompt-signature.js` | 全文 | 仅保留 32 项提示词签名，协议参与配置变体。 |
| `frontend/core/translation-prompts.js` | 全文 | 提示词不得超过 12000 字符，模型名和 API 格式校验。区分 AI 通道与支持上下文的通道。 |
| `frontend/core/translation-quality.js` | 全文 | 拒答与原意、回复前缀和主语的例外，检查无关新增翻译说明及超长回答。规则仅作启发式筛选。 |
| `frontend/core/contact-brief.js` | 全文 | 时区格式化按分钟复用，最多 64 项。摘要挂在封闭 shadow 内，复制时再次核对联系人和备注。 |
| `frontend/core/translation-library.js` | 全文 | 人工修订首选精确变体，再按当前聊天同源同目标取最近修订。共享库拉取拒绝旧版本，更新排队并保留待确认项。 |
| `frontend/core/workbench-tabs.js` | 全文 | 当前聊天保存和重置前都复核 scope，修订候选复制后校验归属，列表按当前聊天过滤。 |

## 工具与侧栏逻辑

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/productivity-tools.js` | 全文 | normalizeProductivity 分项限制 200、300、1 MiB。合并按 ID 与内容去重，术语最多 24 条。工具关闭时移除列表与观察器。 |
| `frontend/core/rail-channels.js` | 全文 | 三条通道的标签和用途，消息通道下拉用于切换测试。 |
| `frontend/core/rail-icons.js` | 全文 | 白名单路径创建 SVG，核对网页、桌面图标差异及无障碍属性。 |
| `frontend/core/rail-listen.js` | 全文 | 录音自动翻译核对开始回执、run、通道版本和会话，保留 10 项。忙闲分别按 400、1500 毫秒轮询。 |
| `frontend/core/rail-replies.js` | 全文 | 筛选与键盘导航、填入及直接提交分支。智能建议与固定短语是不同入口，Signal 网页桥仅填入。 |
| `frontend/core/rail-shell.js` | 全文 | 独立弹窗与快捷回复装配、共享库加载时的并发合并、延迟任务和来源检查。 |
| `frontend/core/rail-shortcuts.js` | 全文 | 通道切换触发使缓存失效，快捷键限定组合、排除输入法及按键重复。 |
| `frontend/core/rail-toolbar.js` | 全文 | 抽屉显示和关闭、媒体交付前核对网址、会话与代次，提醒跳转按唯一可识别节点，模拟输入不改正文。 |
| `frontend/core/reply-import.js` | 全文 | 读取文件前后核对仍为当前选择，按最新库合并。关闭或更换文件后旧回执不得覆盖新状态。 |

## 实际补读的集成测试

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `tests/e2e/sites-bubbles.cjs` | 全文 | 合成页面、气泡外观、IME、历史消息复用、回显降级、修订及智能回复归属。新测试全部浏览器请求拦截，宿主接口使用模拟数据。 |
| `tests/e2e/held-reply.cjs` | 全文 | 实际按住固定回复后切换 Messenger，会话切换后只允许一次新的手势触发宿主及站点。 |
| `tests/e2e/inject-host.cjs` | 全文 | 分别注入隔离和主世界。复核真实宿主读值代码与模拟请求、工作区和存储，持久化回调在确认前可切换上下文。 |
| `tests/e2e/replies-import.cjs` | 全文 | 网页和 Signal 网页桥分别等待真实 file.text 的读取，在此期间刷新共享库，检查重叠导入、取消和异常。 |
| `tests/e2e/route-identity.cjs` | 全文 | 六站同一输入区切换路径，往返对照语言和草稿、站点发送数组始终为空。 |
| `tests/fixtures/safe-editors.cjs` | 全文 | Lexical 实物构建和合成 emoji、换行、回退、按钮显隐与保存回调。 |
| `tests/fixtures/translation-pane.cjs` | 全文 | 先打开再关闭面板，等待延迟创建的下拉列表，恢复聊天区宽度。 |
| `tests/translation-dialogue.cjs` | 全文 | 从兼容包提取实际调用函数，检查消息和回复的通道约束、截断、上下文、修订记忆、独立联系人、共享库快照和密钥展示。 |

## 显示、诊断与图片处理

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/core/rail-diagnostics.js` | 全文 | 结构导出限深 60、最多 6000 行。检查字段遮蔽、日志分类与对象 URL 回收。 |
| `frontend/core/rail-menu.js` | 全文 | 小窗可信点击、跨面板状态、收起和布局序列，保存失败有提示。初始布局异步加载与用户重排重叠未实测。 |
| `frontend/core/safe-composer-ui.js` | 全文 | 安全输入框采用封闭 shadow，未接管提示独立显示。仅按码点缓存探测结果，最多测 12 个，空闲任务 80 毫秒上限。 |
| `frontend/core/translation-design.js` | 全文 | 应用气泡样式、fit 预留时间宽度和缩放，上传图片压缩与关闭位图。ResizeObserver 复用，未测频繁刷新下的数量变化。 |
| `frontend/core/phone-shot.js` | 全文 | 预览位图、ticket 过期、上传尺寸、关闭释放和生成 PNG 后插入。插入前核对页面仍打开且选中的图片未换。 |
| `frontend/core/phone-shot/battery.js` | 全文 | 电量色彩优先级、充电图标和内外数字分别裁剪，检查保存和恢复画布状态。 |
| `frontend/core/phone-shot/canvas.js` | 全文 | 顶部五点取色，按宽度缩放，覆盖、拼接、透明三种构图与图标预留。极小图片、长运营商文本未测。 |
| `frontend/core/phone-shot/network.js` | 全文 | 单卡双卡图形、Wi-Fi 与网络标签尺寸、透明度和返回占用。 |
| `frontend/core/phone-shot/status-icons.js` | 全文 | 位置、勿扰、VPN、闹钟和蓝牙图标的局部画布状态与缩放。 |

## 资料包、入口页和注入样式

| 文件 | 阅读范围 | 核对依据与边界 |
| --- | --- | --- |
| `frontend/patch/beyond-shell-v2/bt-pack.js` | 全文 | 核对资料包字段校验、去密钥导出、按路径保留本机字段、严格解码与重复键拒绝、解锁后的统一解析。自定义通道换地址后是否应保留密钥仍须结合宿主校验，未用真实数据试验。 |
| `frontend/patch/beyond-shell-v2/data.html` | 全文 | 核对主题覆盖、默认导出范围、含密钥密码提示、合并与覆盖选项、导入预览和撤销区及脚本加载顺序。 |
| `frontend/patch/beyond-shell-v2/data.js` | 全文 | 导出先取范围与密码再等快照。文件选择序号隔离解码与解锁回执，导入覆盖前确认，兼容旧后端并保留撤销入口。 |
| `frontend/patch/home.html` | 全文 | 搜索框与标签、平台和工具分区、添加链接表单的提交和取消按钮、时钟及默认隐藏状态。 |
| `frontend/patch/home.js.in` | 全文 | render 按打开次数稳定排序，Signal 单独选账号，删除链接阻止默认导航。核对工具地址、图标分支与 15 秒时钟更新。 |
| `frontend/patch/home.css` | 全文 | 固定背景不接管指针。卡片删除入口兼顾键盘与触摸，窄屏调整添加表单，减动时停用菜单动画与悬停位移。 |
| `frontend/patch/design-system.css` | 全文 | 核对 data-ui-revision 下主题字段、显式亮色对暗色系统的覆盖、表单焦点、滚动条及减动规则。 |
| `frontend/patch/foundation.css` | 全文 | 核对工作台公用色板和主题优先级，暗色媒体查询排除显式亮色。 |
| `frontend/patch/product-ui.css` | 全文 | 起始页卡片布局、搜索焦点、快捷入口删除按钮焦点与触屏显隐，窄屏按 760px 调整。 |
| `frontend/patch/unified.css` | 全文 | 核对旧版首页的标题、时钟、图标和卡片尺寸，700px 以下网格最小列宽调整为 205px。 |
| `frontend/core/productivity.css` | 全文 | 工具箱遮罩与隐藏属性、选中页签、滚动正文和固定底部控件。600px 以下复核区改单列。 |
| `frontend/core/rail-base.css` | 全文 | 核对页面宽度预留、媒体抽屉及 CRM 互相定位、工具栏与侧栏分隔线、消息行指针穿透、提示层和同意框、主题及减动覆盖。侧栏本身保留分隔线，与 WhatsApp 编辑器内竖线分开判断。 |
| `frontend/core/rail-language.css` | 全文 | 目标中文警示色、折叠状态语言图标、工作区角标和键盘焦点。 |
| `frontend/core/rail-panel.css` | 全文 | 翻译选择器最小宽度与焦点、未赋值状态隐藏、缓存与失败状态和工作区颜色。 |
| `frontend/core/rail-replies.css` | 全文 | 快捷回复正文最多展示三行，操作按钮按悬停或选中态显隐。与长按跨会话复现共用实际控件。 |
| `frontend/core/rail-settings.css` | 全文 | 设置页头与页尾吸附，密码字段跨两列，通道状态提示及操作区可换行。 |
| `frontend/core/rail-shared.css` | 全文 | 核对深浅色变量至 CRM 和翻译工具箱的映射、禁用与键盘焦点、侧栏及浮层边框。 |

## 二审发现与云端复测

### SEND-10 · P0 · 旧会话的智能回复借用新会话通道

Messenger A 选择 DeepSeek，在点击智能回复时同步切至使用本机 Hy-MT 的 B。旧实现先检查 A 的通道，再同步会话，导致请求拿到 B 的配置。回复专用提示词不会走常规本机翻译分支，缺少 AI 参数后进入普通翻译的 Google 兜底。[修复前复现](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093254198/job/164409422844)在模拟接口记录到 `translate.googleapis.com`，证明会选错目的地。浏览器请求全部拦截，无真实外发证据。

`smart-reply.js` 在同步前保留消息记录，同步后核对会话、消息身份、正文和节点，并重新判断是否支持智能回复。生成后、换一批和填入时复核原消息，失效时清除旧选项。`provider-request.js` 在普通兜底前拒绝缺失或非 AI 的回复配置。

`sites-bubbles.cjs` 以正常 DeepSeek 三个选项为正例，切换后要求没有外部请求、建议或填稿，并验证自定义 AI 正常返回三条、同文换消息不能采纳旧建议。`tests/translation-dialogue.cjs` 补本机、Edge、Google、DeepL 非 AI 通道的拒绝路径。云端定向检查见[复测一](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093449750/job/164410039894)和[复测二](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093474022/job/164410115507)。未连接真实服务或账号。

### SEND-11 · P0 · 按住快捷回复期间切会话会发给新收件人

快捷回复列表在 Messenger 切聊天时可保持挂载，旧代码在松手点击时才确定目标。[修复前复现](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093449750/job/164410039765)在合成 B 会话记录到 A 会话按下的 `See you tomorrow`。旧版失败发生在指针用例，不能据此断定键盘现场也必现。

`rail-replies.js` 对指针按下、Enter 和空格按下记录手势并在激活时消费，指针取消时清除。`translate/quick-replies.js` 在动作执行前及异步原生写入后复核会话、配置版本和收件人。`wbx-translate.js.in` 接入该检查。Signal 网页桥仍使用 `allowSend:false`。

[定向复测](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095496715/job/164416431261)通过。`tests/e2e/held-reply.cjs` 分别按住鼠标和空格后切会话，要求页面零提交、无宿主核验、安全框和原生框均为空。新手势必须有宿主核验，且页面只提交一次相同正文。无前置指针或按键事件的辅助技术激活和触屏设备仍需现场确认。
