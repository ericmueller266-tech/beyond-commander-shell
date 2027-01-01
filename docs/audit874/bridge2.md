# 工作台、翻译与发送复核记录

按实际读取的源文件登记。全文指代码阅读范围，运行证据由主报告的云端作业给出。静态风险和已复现缺陷分列。构建期 include 片段分别记录，模板全文不表示已阅读所有展开项。

## 聊天发送的上下游

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/adapters/registry.js` | 全文 | resolveAdapter 先定义媒体标识，再实例化站点。safeInput 已接管后用 WeakSet 保持锁定，防尺寸缩小时退回原生发送。 |
| `frontend/adapters/media-identity.js` | 全文 | 比对节点及选中属性、srcObject、原 File 对象和数量。Canvas 只改像素、源对象不变时仍缺少身份信号。 |
| `frontend/adapters/composer/media.js` | 全文 | watchMedia 包含非编辑按钮内的上传 input。hasPreview 即时读取文件，nativeAction 排除文字编辑、其他输入框、多字段和未知正文。 |
| `frontend/adapters/editor/native.js` | 全文 | 白名单仅接受不可编辑、无角色、无其他文字或值、唯一子项为可用文件输入框的普通按钮。textarea 继续比原生值、React 属性和 tracker。 |
| `frontend/adapters/draft-context.js` | 全文 | watchComposer 为每个输入区复用一份监听器，takeRecords 捕捉同一轮撤回的 alt 和 data-emoji 变更，body 还复查收件人和配文。 |
| `frontend/adapters/messages.js` | 全文 | sessionKey 将不同路由编号与 DOM 会话组合，sendRecipient 和 draftKey 各自复核。消息选择器缓存随属性与子树失效。 |
| `frontend/adapters/secondary.js` | 全文 | 编辑快照补叶子表情，配文可选包含按钮内图片。多输入和搜索弹窗不归入编辑。 |
| `frontend/adapters/signal-desktop.js` | 全文 | stagedRail 空轨道返回失败，完整图片和独立临时按钮决定 Enter 路由。发送中异常提醒按可见页每五秒检查。 |
| `frontend/adapters/pof-page.js` | 全文 | 五分钟后台刷新前查受保护草稿、附件、编辑区内表情图。排除已发送历史消息，计数标题延迟合并。 |
| `frontend/adapters/whatsapp.js` | 全文 | 编辑、配文、普通 footer 分离。相册允许按钮缩略图，录音和编辑状态不套用普通聊天面板。 |
| `frontend/adapters/whatsapp/edit.js` | 全文 | editSave 验证勾选图标、标题、操作唯一性，拒绝 Send 图标及有歧义的并存动作，旧 footer 单独判断。 |
| `frontend/adapters/whatsapp/edit-watch.js` | 全文 | 复核底层 main、会话、消息预览节点及内容，排除时钟、元信息和额外译文。 |
| `frontend/adapters/whatsapp/caption.js` | 全文 | 只在预览容器内识别命名配文框和聚焦控件，按图标及数量标签界定发送按钮。 |
| `frontend/adapters/whatsapp/contacts.js` | 全文 | 识别独立联系人表单须有标题与电话字段，排除聊天正文、footer、配文。 |
| `frontend/adapters/whatsapp/viewer.js` | 全文 | 媒体查看器由专属选择器或下载、媒体、几何覆盖共同决定，不因回复菜单单独遮挡。 |
| `frontend/adapters/whatsapp/reminders.js` | 全文 | waStamp 优先主动查询会话号，其次历史消息 ID。已识别会话失去编号会进 pending，全程无编号同名会话仍可能回落到相同名字键。waKnownNames 页内无淘汰，未量化。 |
| `frontend/adapters/whatsapp/sidebar.js` | 全文 | 无子控件抽屉使用 border-inline，挂载内容后选择器退出。拖动结束或丢失捕获会注销监听器。未现场核对不同 DPI。 |
| `frontend/core/events/capture.js` | 全文 | 按下绑定按键控件或记录忙碌状态，再消费同一 trusted click。核对媒体、正文、编辑、选字、提交和 Enter 路径。 |
| `frontend/core/events/verification.js` | 全文 | 检查按钮几何遮挡，复核 data-bt-read 和 form 所有者，核验结束只移除当前令牌。 |
| `frontend/core/events/button.js` | 全文 | 只有候选项的本次派发允许列表点击，桌面最后仍验证模型。 |
| `frontend/core/events/dispatch.js` | 全文 | 临时监听 click、keydown、submit 回执均在 finally 清理，确认事件通过才清掉倒计时。 |
| `frontend/core/events/action.js` | 全文 | 正文取一次作长度与未确认中文目标拦截。复查严格确认和普通草稿重新核对条件。 |
| `frontend/core/events/plain.js` | 全文 | 静默表情、回复、无草稿和标点重写路径各自重新取快照，未获授权时终止。 |
| `frontend/core/plain-draft.js` | 全文 | 表情序列剥离仅作编辑判据，含汉字不归普通文本。 |
| `frontend/core/events/media.js` | 全文 | 纯图片 Enter 校验已加载图片对象与 currentSrc，并再次要求相同按钮、会话和空正文。 |
| `frontend/core/translate-draft.js` | 全文 | 原生翻译迟到须过 epoch、sendRevision、模型和 verify 核验。中文目标或含中文结果需二次确认。 |
| `frontend/core/send-policy.js` | 全文 | pendingChineseTarget 只对沿用中文目标且有中文内容生效，日语和粤语仍需核验。 |
| `frontend/core/safe-composer.js` | 全文 | dispose 断开监听和观察器，hasUnsavedDraft 包含暂存、组合态和历史草稿，手势只转给已接管控件。 |
| `frontend/core/composer-input.js` | 全文 | 按下保存 WeakSet、代次、配置和可见动作，input 清除旧许可。组合期间停任务，剪贴文件重新构造专用事件。 |
| `frontend/core/composer-review.js` | 全文 | 以 editor 为弱键保存附件核对逻辑。附件变更后手改译文要求再核对，自动提交还校验实体、告警及目标语言。 |
| `frontend/core/composer-delivery.js` | 全文 | 核对残留、清空、写入、模型、宿主确认、最后派发和失败回滚。未确认中文目标在碰原生编辑器前终止。 |
| `frontend/core/composer/insert.js` | 全文 | 工具插入前核对接管和忙碌状态。设置变化时旧版 refresh 无条件写回原文，见手改译文专项。 |
| `frontend/core/composer/switch-chat.js` | 全文 | 旧键暂存，编辑和配文不共用历史键。恢复在应用会话偏好之后再次比对会话、URL 和代次。 |
| `frontend/core/composer/draft-ui.js` | 全文 | showDraft 原有逻辑在通道或语言不同后丢弃修改，另查 reset、swap、stop 和重新编辑撤销状态。 |
| `frontend/core/composer-drafts.js` | 全文 | Map 最多 100 条，空草稿删除，未保留整个编辑器节点。 |
| `frontend/core/composer/paint.js` | 全文 | paint 调用 refresh，编辑初始正文只引入一次。滚动快路径不做发送授权，布局不可用暂停。 |
| `frontend/core/composer/buttons.js` | 全文 | sendAction 按是否正在复核、是否需重译决定标签，核对盾牌语言与动作同步。 |
| `frontend/core/composer/readiness.js` | 全文 | ready 同时要求已接管、可见、未受遮挡、宿主在线及尺寸下限，暂停会取消在途任务。 |
| `frontend/core/composer-observers.js` | 全文 | 跟踪线程属性、Portal、焦点收回和滚动，旧节点观察器断开。隐藏页面取消预览及模拟输入。 |
| `frontend/core/composer-picker.js` | 全文 | 表情只接纳可信选择后的连续插入，清残留前后复核上下文，成功后才恢复待发动作。 |
| `frontend/core/composer-handoff.js` | 全文 | 仅同步写入短暂借用焦点，等待输入法结束，清空后再次检查空草稿。异步请求使用独立令牌。 |
| `frontend/core/translate/editor.js` | 全文 | 会话标识、地址或编辑弹层变化时先暂存再使旧任务失效，最后恢复对应会话草稿。 |
| `frontend/core/translate/invalidate.js` | 全文 | 失效时增加 epoch、取消草稿翻译、回翻、回复、确认和预览，设置变更还清气泡。 |
| `frontend/core/translation-contacts.js` | 全文 | 环境+sessionKey 读取聊天配置，兼容旧键，wa:pending 不记忆。旧名称键迁移缺乏同名双无编号现场证据。 |
| `frontend/core/translation-session.js` | 全文 | 无键或待确认时跳过偏好应用，恢复正常会话时递增 configRev 并刷新控件。 |
| `frontend/core/translation-preferences.js` | 全文 | 核对默认、账号及会话三级设置，2,000 条聊天上限，200 条修订和 2 MiB 总量边界。 |
| `frontend/core/settings-sync.js` | 全文 | 设置按 Promise 尾链提交，跨页 commander:apply 会递增 configRev、取消旧请求及清空缓存。 |
| `frontend/core/storage-events.js` | 全文 | 按关注键筛选再拷贝，监听器按快照执行，独立处理回调异常并报告失败。 |
| `frontend/core/translate/settings.js` | 全文 | 发送语言变化触发 saveCfg，发送模式在有确认会话时按会话存储，其他路径写默认值。 |
| `frontend/core/rail-translation.js` | 全文 | 下拉语言、语气及聊天称呼能触发配置变化。称呼编辑切会话时拒绝写入旧值。 |
| `tests/fixtures/safe-panel.cjs` | 全文 | CDP 读取闭合 Shadow 的值、焦点和可点击状态，操作经真实键鼠，核查宿主故障与菜单测试夹具。 |
| `tests/fixtures/translation-pane.cjs` | 全文 | 实际点击初始化侧栏控件后关闭，确认隐藏再执行输入动作。 |
| `tests/e2e/wa-language.cjs` | 全文 | 覆盖有编号同名、重命名、语言记忆、429 限流、替换密钥、预览复用、侧栏重挂和指针捕获释放。 |

## 设置和主题

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/workspace/settings.js` | 全文 | 检查绿色模式、兼容重启、备份校验和 ADS 状态，恢复按钮按选中备份名和请求序号复查。 |
| `frontend/workspace/settings-layout.js` | 全文 | 按分类复用 DOM 行，搜索只切可见性。下载目录更改期间禁用操作，区分部分窗口未切换。 |
| `frontend/workspace/translation-settings.js` | 全文 | 用户选择和上次设置分开，比较脏项、二次确认、请求期间禁用选择与关闭。语言列表仍手写，需和引擎定义保持同步。 |
| `frontend/workspace/general-settings.js` | 全文 | 主题请求用序号屏蔽旧结果，锁屏开关失败回退，复制版本提示 1.6 秒后清除。 |
| `frontend/workspace/dialogs.js` | 全文 | owner 和唯一 resolver 控制异步操作归属，Escape/点击外层尊重未提交翻译保护。 |
| `frontend/workspace/display.js` | 全文 | 状态提醒计时器替换，标签宽度变更和选中滚动按帧合并。自动性能模式排除隐藏与超长休眠样本。 |
| `frontend/workspace/api-keys.js` | 全文 | 密钥读取失败禁用写入，模型查询复核版本和连接态，保存待回执检查原弹窗，显示只取脱敏字段。 |
| `frontend/workspace/local-model.js` | 全文 | 复查本机模型下载、取消、四位到八位升级、补运行库、删除分别经确认走宿主 API。 |
| `frontend/workspace/controls.js` | 全文 | 属性及文本通过 DOM API 写入，图标、未读数字、启动和释放状态优先级明确，内嵌图标字节未解码。 |
| `frontend/workspace/theme.js` | 全文 | 浅深色变更只在主题变化时重绘并缓存，ADS 客户端折叠离开时恢复手动偏好。 |
| `frontend/workspace/theme-editor.js` | 全文 | 预览和保存分离，用 session.version 使旧读取失效。JSON 限 8 MiB，图片重新解码，取消回滚并释放视频。 |
| `frontend/workspace/theme-storage.js` | 全文 | 旧不透明度迁移、颜色和活动场景规范化，写回合并旧字段，存储失败不更新已保存状态。 |
| `frontend/workspace/theme-appearance.js` | 全文 | 裁剪按尺寸和位置缓存，解码后核对票据，只取海报做色样。向通知和全局窗口传参不同。 |
| `frontend/workspace/theme-import.js` | 全文 | 限制图片到 16 MiB，壁纸和品牌分别缩至 1920 和 256，finally 关闭位图。快捷图标由独立宿主 API 保存。 |
| `frontend/workspace/theme-resize.js` | 全文 | 缩放背景最多 1440，解码、Blob 与 FileReader 回调均校验代次。 |
| `frontend/workspace/wall-storage.js` | 全文 | IndexedDB 按事务完成确认，错误及取消拒绝。release 跳过 saved.wallVideo 和在用预览。 |
| `frontend/workspace/wall-import.js` | 全文 | 视频限 MP4/WebM 200 MiB。解码首帧、保存成功后返回 ID，finally 释放临时 Object URL。 |
| `frontend/workspace/wall-display.js` | 全文 | 加载票据绑定目标视频，读取 AbortError 最多重开一次。替换时暂停、移除视频及 URL。 |
| `frontend/workspace/wall-playback.js` | 全文 | 隐藏、耗电、缩放和动态效果偏好判定播放；更换源回收电池、定时器和可见性监听。卡帧最多尝试两次修复。 |
| `frontend/workspace/wall-sharing.js` | 全文 | 持久化失败先恢复复选框，成功再启用跨窗口共享。 |
| `frontend/workspace/wall-row.js` | 全文 | 复读修复版。wallSelection 移至设置外，关闭重开后拒绝较早选择的解码与提示，旧视频走 release。 |
| `frontend/patch/contentscript/wbx-translate.js.in` | 全文 | 检查一次性初始化、适配器和发送模块顺序、共享状态范围。include 文件众多，仍有词法共享变量耦合。 |
| `frontend/core/rail-shell.js` | 全文 | 工具栏重挂复用监听与草稿；共享话术按 revision 串行交换，术语变更递增配置并失效缓存。 |
| `frontend/core/rail-language.js` | 全文 | 未确定会话时显示图标，已确定时缩略和常规标签共用语种。 |
| `frontend/core/rail-refresh.js` | 全文 | 稳定值避免重复 DOM 写入，懒建翻译面板，不覆盖小窗与倒计时开关。 |
| `frontend/core/translation-accounts.js` | 全文 | 先按命令行应用保存的服务商筛选旧 Signal 快照，重读密钥比 revision 后清理受影响缓存。 |
| `frontend/core/translate/quick-replies.js` | 全文 | 复读 d66070c。安全框和原生 forceSetText 两个分支，用户按下时的收件人和代次带到插入阶段，写回后再核实。 |
| `frontend/core/rail-replies.js` | 全文 | 复读 d66070c。检索、固定排序和键盘选取共用当前结果，组合输入排除，按下至释放期间改聊天或配置须重试。 |
| `frontend/core/reply-import.js` | 全文 | 文件先按带包装上限检查，重选时旧读取作废，完成后基于当前列表合并。 |

## 工作台交互与窗口归属

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/workspace/add-workspace.js` | 全文 | 区分已有、新建及导入 Signal 账号。Chrome 批量最多 100 个，会跳过同名项，实际创建后再设置图标。 |
| `frontend/workspace/site-choices.js` | 全文 | 选择页来自平台注册表。根据引擎可用性禁用按钮，账号行分别显示补丁状态、备注、未读与启动状态。 |
| `frontend/workspace/workspace-actions.js` | 全文 | 改名避开组合输入。释放前说明保护变化，删除向宿主带原目录，退出尊重锁屏状态。 |
| `frontend/workspace/workspace-menu.js` | 全文 | 复核通知、绿模、补丁重载、修复、桌面端专属项及资料入口。旧资料入口先选择再打开，存在跨分身风险。 |
| `frontend/workspace/client-launch.js` | 全文 | ADS 与比特复用按钮按引擎判断，但 paintClientButton 始终隐藏该控件。右键和首页另有入口，未据此删代码。 |
| `frontend/workspace/commander-name.js` | 全文 | 名称保存失败不应用，Enter 排除组合输入和 229，更新锁屏标题及托盘名称。 |
| `frontend/workspace/workspace-icons.js` | 全文 | 图片处理有代次限制，品牌 SVG 栅格化成 96 像素 PNG。挂起的 ADS 图标以十分钟为期。 |
| `frontend/workspace/context-menu.js` | 全文 | 原生菜单按 epoch 作废过期回复。行内回退处理菜单、焦点、遮挡、键盘与监听清理。 |
| `frontend/workspace/badge.js` | 全文 | 任务栏 32 像素图按两位或 99+ 调字号，零未读返回空标记。 |
| `frontend/workspace/capture-events.js` | 全文 | 遮罩和主题提交分两帧上报原令牌，未读回调把数字和图标一并交宿主。 |
| `frontend/workspace/deck.js` | 全文 | 未读、在线、总数及引擎状态组成缓存签名。仅显示已安装、已连接或仍有分身对应的引擎。 |
| `frontend/workspace/pinned-gestures.js` | 全文 | 按 pointerId 跟踪拖动，取消后清指示标记，移动和打开都要求活动分身一致。 |
| `frontend/workspace/render-rest.js` | 全文 | 标题和当前活动页按 ID 查找，标题缓存签名缺少 key。同名同未读数和相同图标时可能残留前一分身角标色。 |
| `frontend/workspace/search-events.js` | 全文 | 单匹配项才 Enter 打开。锁屏、弹窗、重复按键、组合输入均不执行。 |
| `frontend/workspace/side-width.js` | 全文 | 范围 150–480，收起阈值实际为 100。内部注释仍为 140，监听释放只处理 pointerup、pointercancel。 |
| `frontend/workspace/window-events.js` | 全文 | 状态和选中增量分派给工作台状态容器，最大化同步标签。初始状态就绪后报告窗口区域。 |
| `frontend/workspace/sidebar-groups.js` | 全文 | 支持组和账号两种拖动，限制内建组接收类型，drop 后清理高亮，按稳定组 ID 重排。 |
| `frontend/workspace/sidebar-list.js` | 全文 | 搜索复用行节点，快照签名变更清缓存，重构后按稳定键恢复焦点。拖动过程只切活动样式。 |
| `frontend/workspace/scope.js` | 全文 | 按组和状态签名布局，未读单独更新并保留前五，动画和当前扫线对齐。大量分组下固定 7 度间隙可能不够。 |
| `frontend/workspace/home.js` | 全文 | 磁贴按键复用、删过期项，首页只汇总可见未读，隐藏首页时不推进页面时钟。 |
| `frontend/workspace/welcome.js` | 全文 | 检查七步引导、发送和下载说明、绿色模式与 Signal 提醒。启动时等锁屏、弹窗退出。 |
| `frontend/workspace/updates.js` | 全文 | 复查下载、校验、安装、取消、错误、手动链接及启动进度晚达。异版缓存与旧检查由 releaseEpoch 隔离。 |
| `frontend/workspace/state.js` | 全文 | 应用布局序号后按工作区屏蔽静音未读，过期选中量不覆盖现有布局。 |
| `frontend/workspace/host-layout.js` | 全文 | 更换所有者立即测量和上报，重复布局按帧合并并携带 epoch 和 activeId。 |
| `src/Host/Bridge.cs` | 全文 | 核对 A 参数、Bridge.Invoke 异步拆包、文档 ID、消息回执和工作台 Shim 方法映射。 |
| `src/Core/Core.M_Ipc.cs` | L1–70、L209 | 核对锁屏允许集、调用分派、兼容模式页面启动与 select 的空回值。 |
| `src/Core/Core.TabLifecycle.cs` | L1–82、L90 | select 对未知 id 得到空 activeId。新开窗口编号递增。 |
| `src/Core/Core.F1_Tabs.cs` | L1–106、L136–190 | wsState 的 tabId 与 key 来源、活动行定位、空权限快照和提醒。 |
| `src/Core/Core.S_Maint.cs` | L1–65、L116–155、L269–340 | 注册流程、导入导出设置与 OpenDataPage 的默认、Chrome、普通扩展、ADS、比特分支。 |
| `tests/launch/BrowserProfiles.cs` | L1–181，CheckBrowserProfiles 入口 | 复用现有隔离的分身选中测试，恢复 appLock、计时器和活动分身。 |
| `tests/launch/DataPageOwnership.cs` | 全文 | 用两个模拟 CDP 接收实际资料页请求，核对不同 id、键冲突、缺项、无参和指定分身。 |
| `tests/e2e/signal-desktop-menu.cjs` | 全文 | 右键菜单真实事件，复核 Signal 桌面隐藏数据入口、Chrome 指定请求和设置无参入口，另含添加、备份和窄菜单。 |
| `tests/e2e/settings-layout.cjs` | L1–85、L153–247 | 查工作台引导和版本检查交错顺序，包含校验失败、手动复制回退、正在下载时版本检查和晚进度回执。 |

## 新增用例与交叉复核

改语言时，原包将手改文本、组合输入和暂存文本都还原为旧原文，未改稿按预期还原，见[原包用例](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092842308/job/164408131859)。[下一次验证](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093003185/job/164408641804)通过语言组，又证实长按期间撤销后误交 Hello。程序化撤销须与正常 input 一样撤销按钮按压。

右键资料原来先选择后请求。两次调用之间分身可能消失或换选。指定资料复现见[宿主四次错开](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093218143/job/164409315354)和[工作台两步调用](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093218143/job/164409315538)。设置页原有无参命令仍可用。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `tests/e2e/safe-composer.cjs` | L1–137 | 隔离世界回执与菜单改语言两条路径，覆盖无改动、手改、输入法、暂存、重新核验和长按撤销。最后一种还核对鼠标起止位置、动作及宿主核验次数。 |
| `tests/e2e/inject-host.cjs` | L87–169 | 核对请求替身与实际页面事件衔接，浏览器数据均由测试注入。 |
| `src/Core/Core.S_Maint.cs` | L286–322 | 新指定窗口路径仅接受有效整型 id、字符串键和现有浏览器分身，选中后复核锁屏与 activeTab。另保留全局入口。 |
| `src/Js.cs` | L314–377 | 跟进参数转换，避免把数值字符串或小数当成指定窗口编号。 |
| `src/Core/Core.P_Res.cs` | L12 | 核对空分身与浏览器判定。 |

## 跟进资料改动复读

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/crm/boot.js` | 全文 | 启动、DOM 与外部改动回调，退出和隐藏时写入，复核切回前台仅持有一个时钟。 |
| `frontend/crm/contact-directory.js` | 全文 | 有在途添加、行内写入、修改或草稿的会话不得因重建和合并提前释放，恢复目标必须仍为当前联系人。 |
| `frontend/crm/contact-editor.js` | 全文 | 刷新代次与保存回执、别名、同名合并、当前编辑器、逐次输入修订和添加按钮。旧回执不能清掉同文重输。 |
| `frontend/crm/contact/profile.js` | 全文 | 资料失焦保存、导出包含草稿，行内写入中拒绝重载。 |
| `frontend/crm/contact/records.js` | 全文 | 按记录 ID 管理删除和保存，确认保存期间再编辑会保留新值，组合输入结束后才补重绘。复核同步冲突采用、筛选和焦点恢复。 |
| `frontend/crm/panel-state.js` | 全文 | 显隐切换和面板开关共用时钟启停，关闭后迟到刷新不得再设定时器。 |

## 首轮已覆盖的关联文件

下面仅按[首轮记录](bridge.md)拆列阅读证据，不将未重读的部分计为第二次复核。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/patch/contentscript/wbx-crm.js.in` | 全文 | CRM 包装与引入顺序。 |
| `frontend/storage/crm.js` | 全文 | 核对版本化和旧版读写入口、变动基线、跨页比较和冲突隔离。 |
| `frontend/crm/store-sync.js` | 全文 | 核对版本化和旧版读写入口、变动基线、跨页比较和冲突隔离。 |
| `frontend/crm/contact-storage.js` | 全文 | 核对版本化和旧版读写入口、变动基线、跨页比较和冲突隔离。 |
| `frontend/crm/contact-session.js` | 全文 | 核对版本化和旧版读写入口、变动基线、跨页比较和冲突隔离。 |
| `frontend/crm/contact-model.js` | 全文 | 联系人编号、转义及旧记录关联条件。 |
| `frontend/crm/contact-identity.js` | 全文 | 联系人编号、转义及旧记录关联条件。 |
| `frontend/crm/contact/fields.js` | 全文 | 资料编辑与城市时区交互。 |
| `frontend/crm/contact/timezone.js` | 全文 | 资料编辑与城市时区交互。 |
| `frontend/crm/contact/backup.js` | 全文 | 客户导出、导入、覆盖前备份、解码与格式拒绝。 |
| `frontend/crm/contact-import.js` | 全文 | 客户导出、导入、覆盖前备份、解码与格式拒绝。 |
| `frontend/crm/contact-transfer.js` | 全文 | 客户导出、导入、覆盖前备份、解码与格式拒绝。 |
| `frontend/crm/contact/filter.js` | 全文 | 时间线关键词筛选、同步冲突项。 |
| `frontend/crm/contact-rows.js` | 全文 | 摘要、时间选取、时钟刷新。 |
| `frontend/crm/customer-time.js` | 全文 | 摘要、时间选取、时钟刷新。 |
| `frontend/crm/request.js` | 全文 | 超时和城市、天气缓存上限与过期。 |
| `frontend/crm/city-info.js` | 全文 | 超时和城市、天气缓存上限与过期。 |
| `frontend/crm/overlay.js` | 全文 | 面板与遮罩、深浅主题、联系人变化与刷新。 |
| `frontend/crm/panel-shell.js` | 全文 | 面板与遮罩、深浅主题、联系人变化与刷新。 |
| `frontend/crm/theme.js` | 全文 | 面板与遮罩、深浅主题、联系人变化与刷新。 |
| `frontend/crm/watch.js` | 全文 | 面板与遮罩、深浅主题、联系人变化与刷新。 |
| `tests/e2e/crm-no-loss.cjs` | 全文 | 合并、重建、跟进写入、选字和时钟复现，跨页冲突和恢复。 |
| `tests/e2e/crm-review.cjs` | L108–211 | 客户面板交互和回归。 |
| `frontend/ui/app.js` | 全文 | 工作台装配、菜单和键盘、最近下载、焦点与启动页。 |
| `frontend/ui/menu.js` | 全文 | 工作台装配、菜单和键盘、最近下载、焦点与启动页。 |
| `frontend/ui/glass.js` | 全文 | 工作台装配、菜单和键盘、最近下载、焦点与启动页。 |
| `frontend/ui/theme.js` | 全文 | 个性化入口、场景数量与长度、侧栏分组和重新排序。 |
| `frontend/ui/personalize.js` | 全文 | 个性化入口、场景数量与长度、侧栏分组和重新排序。 |
| `frontend/ui/work-scenes.js` | 全文 | 个性化入口、场景数量与长度、侧栏分组和重新排序。 |
| `frontend/ui/sidebar-order.js` | 全文 | 个性化入口、场景数量与长度、侧栏分组和重新排序。 |
| `frontend/workspace/input-focus.js` | 全文 | 焦点、输入和锁屏隔离。 |
| `frontend/workspace/lock.js` | 全文 | 焦点、输入和锁屏隔离。 |
| `frontend/workspace/managed-browsers.js` | 全文 | 托管浏览器和 Signal 选项。 |
| `frontend/workspace/signal-settings.js` | 全文 | 托管浏览器和 Signal 选项。 |
| `frontend/workspace/nav-clock.js` | 全文 | 导航、当前分身和时钟。 |
| `frontend/workspace/navigation.js` | 全文 | 导航、当前分身和时钟。 |
| `frontend/media/attachment.js` | 全文 | 原生文件接收与上传转交，检查事件前后归属。input 回调可能改变 FileList，兼容页面主动清空行为仍需实机核实。 |
| `frontend/adapters/google-voice/attachments.js` | 全文 | 原生文件接收与上传转交，检查事件前后归属。input 回调可能改变 FileList，兼容页面主动清空行为仍需实机核实。 |

## 通道公共代码

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/translation/clean-output.js` | 全文 | 思考标签、指令回显、来源自带标题与外引号，额外空行折叠可能影响特定格式。 |
| `frontend/translation/completion.js` | 全文 | 各家长度截断和 incomplete 判定。 |
| `frontend/translation/hymt-request.js` | 全文 | 翻译、背景、术语三种模板与预算，长文延时上限。 |
| `frontend/translation/hymt-response.js` | 全文 | 拒绝截断、重复、明显回显与漏翻。重试共享总截止和最多两次请求，缺失数字择优返回。 |
| `frontend/translation/idioms.js` | 全文 | 多语词典、缩写和成语边界、固定模式延迟编译与候选语言词集。未对词义做真人质量评分。 |
| `frontend/translation/language-hints.js` | 全文 | 短词语言消歧、术语优先、去重和条数上限。 |
| `frontend/translation/languages.js` | 全文 | 语言代码映射、混合脚本、假名、韩文、粤语标记。 |
| `frontend/translation/model-parameters.js` | 全文 | 模型参数分支及 400、422 后去参数回退。拒绝记录按模型保留到页面销毁，未设条数上限。 |
| `frontend/translation/model-prompts.js` | 全文 | 模板按模型族和自定义协议分配，核验严格重试、上下文与正文边界。 |
| `frontend/translation/prompt-rules.js` | 全文 | 语义、数字、人称、引号和不作答要求及示例。 |
| `frontend/translation/protected-tokens.js` | 全文 | 链接、邮箱、数字、日期和重复值计数，缺失核对不等同于保证币种语义正确。 |
| `frontend/translation/provider-requests.js` | 全文 | DeepL 语言与背景长度，Edge 请求和结构错误，Google 编码。 |
| `frontend/translation/repetition.js` | 全文 | 截断后按末尾重复段判定，循环计数有界。 |

## 翻译调度、缓存、工具与数据

[提示词回归](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095642200/job/164416891841)中，12000 字合法设置含短域名，遮盖后超过组合上限，连续两次停在“正在翻译…”，改回短提示词也收不到结果。请求准备先占并发位又同步抛出，未走 finish。修复沿用原有上限，把同步失败排入微任务走同一结束流程，避免连续失败触发递归调度。

[备份回归](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095642200/job/164416892139)中，130 条回复和 1 条术语的合规库导出后为 1051042 字节，导入被文件大小阻止。网页端与 Signal 在读取前和解析前均只额外预留 32 KiB。每条记录的缩进、空格和换行低于 64 字节，500 条加外层字段可容纳。标准化后的导入库和合并结果仍各限制在 1 MiB，宿主校验不变。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/core/translation-config.js` | 全文 | 配置默认值、旧命名、离线通道迁移、模型、密钥和上下文上限。 |
| `frontend/core/translation-prompts.js` | 全文 | 共享提示词、模型协议约束、Responses 输出段、最长 12000 字。 |
| `frontend/core/translation-quality.js` | 全文 | 拒答、直译肯定句与模型擅自作答区别，核对主语、术语和长度启发式。 |
| `frontend/core/translation-pipeline.js` | 全文 | 地址占位、逐次恢复检查、数字差异与三级任务优先级。正文不允许恢复背景链接。 |
| `frontend/core/translation-request.js` | 全文 | 修订命中、占位、缓存键、配置代次、任务共享、取消与优先级。 |
| `frontend/core/provider-request.js` | 全文 | 自定义、内置、DeepL 重试、限流与附加参数回退。已复核智能回复无 AI 配置时拦截，避免落入谷歌普通请求。 |
| `frontend/core/translation-edge.js` | 全文 | 短时失败降级、错误、超时和取消回调。 |
| `frontend/core/translation-hymt.js` | 全文 | 队列、任务代次、本机超时、模型加载与后备通道同意流程。 |
| `frontend/core/hymt-queue.js` | 全文 | 本地单执行位按优先级排序，释放幂等且跳过已完成任务。 |
| `frontend/core/translation-backoff.js` | 全文 | 限流键按通道、模型和凭据隔离，读取 Retry-After 和上游重置时间，至多 64 路。 |
| `frontend/core/translation-scheduler.js` | 全文 | 完成时归还执行位、取消和缓存过滤、前台保留位。启动前同步异常另列。 |
| `frontend/core/translation-cache.js` | 全文 | 每缓存最多 500 条或按键值 UTF-16 长度估算 2 MiB，近况最多 100 路各 30 个点。 |
| `frontend/core/bubble-lookup.js` | 全文 | 渠道、模型、语言、提示和上下文签名，优先人工修订并过滤回显。 |
| `frontend/core/bubble-storage.js` | 全文 | 代次清缓存，写入时保留并发新项。存储持续失败期间 dirtyCache 会保留待写条目，需隔离压测验证增长。 |
| `frontend/core/translation-scan.js` | 全文 | IntersectionObserver 近屏、弱缓存和变动失效，隐藏时 350ms 后清除脱离列表及行，通用回退排除编辑控件。 |
| `frontend/core/translation-render.js` | 全文 | 行身份、消息 ID、会话和时间戳，等待任务共享、40 条离屏队列、历史缓存、临时消息、警示和交互。只有来信创建智能回复按钮。 |
| `frontend/core/translation-health.js` | 全文 | 真实正文与搜索误报区分，输入和消息分别观察 15、20 秒。诊断需用户点击复制。 |
| `frontend/core/translation-failures.js` | 全文 | 失败暂存最多 100、记录最多 300，导出前脱敏，外发警示仅按近期操作估测。 |
| `frontend/core/channel-consent.js` | 全文 | 第三方后备问询、拒绝与同意只在当前页面，重翻草稿不自动发送。 |
| `frontend/core/translation-library.js` | 全文 | 通道库版本下限、待同步、删除影响、人工修订精确和回退顺序、队列串行化。 |
| `frontend/core/translation-corrections.js` | 全文 | 按会话、源消息、版本和修订比较，保存后复核草稿再填入，统一库定时和焦点同步。 |
| `frontend/core/custom-profiles.js` | 全文 | 协议、URL、认证头、模型替换与响应提取，检查字面参数与预览。 |
| `frontend/core/translate/profile.js` | 全文 | 内置和自定义配置入口、缺密钥、DeepL 套餐与 Gemini 模型地址。 |
| `frontend/core/smart-reply.js` | 全文 | 改动复读。同步后核对源气泡正文和所有权，回包、选用与填入均重查会话。仅展示中文建议。 |
| `frontend/core/translate/invalidate.js` | 全文 | 改动复读。取消未决任务并释放隐藏建议 DOM 对源编辑器的引用。 |
| `frontend/core/term-match.js` | 全文 | 逐次命中检查邻接 Unicode 字符，避免重复切整段。 |
| `frontend/core/prompt-signature.js` | 全文 | 限制最近 32 个签名，加入协议区分。 |
| `frontend/core/chinese-policy.js` | 全文 | 按规范化文字识别汉字与标点，最多显示六种。 |
| `frontend/core/translate/undo.js` | 全文 | 按会话称呼扩展提示词，原文撤销要求编辑器、上下文、正文和忙状态匹配。 |
| `frontend/core/productivity-tools.js` | 全文 | 回复、术语输入上限、合并去重、编辑、导入、导出、关闭后释放列表与计时器。 |
| `frontend/core/workbench-tabs.js` | 全文 | 聊天设置、提示、修订和恢复，保存前确认当前会话。网页与兼容扩展构建分支分别检查。 |
| `frontend/core/rail-preferences.js` | 全文 | 密钥摘要、提示词与语气预算，缓存同来源导入、50 MiB 上限、并发清理检测。 |
| `tests/local-translate-accuracy.cjs` | L79–95 | 核对金额、重复计数、链接路径与邮箱的断言。 |

## 工具侧栏与录音、输入和界面生命周期

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/core/rail-listen.js` | 全文 | 开始回执绑定 run、会话与配置版本才自动翻译。按状态轮询，保留 10 项，复制失败允许手动处理。 |
| `frontend/core/reply-clock.js` | 全文 | 计时键、提示状态、取消、发送快照和到期跳转，pagehide 与 bfcache 恢复。到期未读项保存到返回或清除。 |
| `frontend/core/rail-toolbar.js` | 全文 | 录音和计时入口、模拟提示仅向当前线程请求，回跳匹配唯一行，CRM、媒体、停靠面板互斥。 |
| `frontend/core/rail-menu.js` | 全文 | Google 窗口只跟随可信事件，宿主切换和独立弹窗区分。固定、排序、尺寸与储存监听。 |
| `frontend/core/rail-shortcuts.js` | 全文 | 平台入口选通道后更新回翻、预览、气泡。快捷键排除组合、AltGraph 和重复按键。 |
| `frontend/core/rail-icons.js` | 全文 | 核对行内图标 DOM 构造和三个用途与标签。 |
| `frontend/core/rail-channels.js` | 全文 | 核对行内图标 DOM 构造和三个用途与标签。 |
| `frontend/core/rail-shell.js` | 全文 | 重读。组件恢复复用原节点，工具与共享话术串行更新。插入前后检查聊天和写入。 |
| `frontend/core/rail-diagnostics.js` | 全文 | 限制结构深度和数量，标题与正文脱敏，日志导出和清理。 |
| `frontend/core/channel-diagnostics.js` | 全文 | 固定样例、协议与请求、计费/鉴权/限流/模型差异/格式错误、响应大小。 |
| `frontend/core/diagnostic-log.js` | 全文 | 按调用者拆分缓冲和可展示原因，最多 100 条待写和 200 条已存。 |
| `frontend/core/contact-brief.js` | 全文 | 备注封闭影子树、复制前检查当前备注，每分钟最多缓存 64 个时区字符串。 |
| `frontend/core/message-context.js` | 全文 | 发送方向、RTL 与位置兜底，按位置取上下文，输入与回复有不同截断范围，排除脱离或隐藏行。 |
| `frontend/core/storage-listen.js` | 全文 | 按键事件和旧扩展 addListener 兼容。 |
| `frontend/core/translate/activity.js` | 全文 | 请求和写入所有权分开，草稿对与五秒确认时效。 |
| `frontend/core/translate/boot.js` | 全文 | 注入启动、前后台清理、滚动和布局、挂起状态。 |
| `frontend/core/translate/compat.js` | 全文 | 初始读和订阅、GM 请求与断连和取消回调。 |
| `frontend/core/translate/dock.js` | 全文 | 侧栏工具切换和 CRM、媒体面板收起。 |
| `frontend/core/translate/dom.js` | 全文 | 正文读取、剔除自有节点、格式归一化与布局可见性仅用于中间判断。 |
| `frontend/core/translate/history.js` | 全文 | 历史兼容降级、旧键迁移、复核缓存代次后写入及过期键移除。 |
| `frontend/core/translate/preview-strip.js` | 全文 | 预览定位、避让选择器、回译和提示位置。 |
| `frontend/core/translate/rail-actions.js` | 全文 | 手机图插入核对活动页与会话，桌面端导出按会话和可信事件分卷。 |
| `frontend/core/translate/reverse.js` | 全文 | 关闭时销毁任务，输入停顿后检查选字及快照，独立回翻不带聊天上下文。 |
| `frontend/core/translate/revision.js` | 全文 | 捕获原始和显示正文、收件人、配置、URL 与编辑修订，验证后保持原受控写入依据。 |
| `frontend/core/translate/scroll.js` | 全文 | 按滚动容器记录贴底和尺寸变化，鼠标悬停不跟随。ResizeObserver 无显式 unobserve，离屏回收须靠浏览器样本核验。 |
| `frontend/core/translate/selection.js` | 全文 | 复制只认同一译文跨度，保留纯文本。 |
| `frontend/core/translate/sign-in.js` | 全文 | 登录、验证码路由与密码框排除，隐藏旧登录表单还需独立聊天输入和可发送依据。 |
| `frontend/core/translate/site.js` | 全文 | 异常提示与错误日志，静态样式重复声明 padding、z-index，后者生效。 |
| `frontend/core/translate/toast.js` | 全文 | 断网附注、错误分类、位置和超时重置。 |
| `frontend/core/translate/venice.js` | 全文 | 禁用额外联网参数与思考输出，数组和字符串正文提取。 |
| `frontend/core/live-preview.js` | 全文 | 付费预览开关、可复用条件、代次、取消和交接升优先级。 |
| `frontend/core/preview-job.js` | 全文 | 付费预览开关、可复用条件、代次、取消和交接升优先级。 |
| `frontend/core/editor-write.js` | 全文 | 网页原生、受控、粘贴、浏览器输入四类写入。普通快捷回复回退最终也经过 watchComposer、stamp、epoch、配置及焦点复查。网页已接受粘贴但回填不明时停止。 |
| `frontend/core/write-checks.js` | 全文 | 确认提交仍保留首轮 80 ms，无依据时完整检查，空文本和延迟回填走稳定窗口。 |
| `frontend/core/composer-focus.js` | 全文 | 短时焦点互锁、按线程发布和停止输入状态。 |
| `frontend/core/composer-placement.js` | 全文 | 缩放与本地变换、裁切、外部按钮和高度还原。 |
| `frontend/core/ime.js` | 全文 | 换行、组合输入与 229 按键。 |
| `frontend/core/translation-appearance.js` | 全文 | 网页和兼容入口分别管理颜色、字体和字号，装饰气泡只向祖先查有限层级。 |
| `frontend/core/translation-style.js` | 全文 | 网页和兼容入口分别管理颜色、字体和字号，装饰气泡只向祖先查有限层级。 |

## 存储、导入与撤销

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/storage/aliases.js` | 全文 | 平台和编号格式校验，已绑定号码冲突拒绝，同版本不重试。 |
| `frontend/storage/contacts.js` | 全文 | 容错读取与严格写入分开，合并时预留双方原编号，时间和内容不同的冲突副本独立保存，跨页字段冲突停止。 |
| `frontend/storage/history.js` | 全文 | 注入版气泡资料归宿主，兼容扩展走 IndexedDB，按来源分组。 |
| `frontend/storage/mutations.js` | 全文 | 同步、回收站、合并、恢复、增量与导入各自重读状态和记录版本，替换校验备份版本。 |
| `frontend/storage/settings.js` | 全文 | 递归三方合并，含 id 的数组按编号处理。同字段并发变化仍可能受最后写入顺序影响。 |
| `frontend/patch/background/bt-store.js.in` | 全文 | 串行队列上限 128、800 条缓存、批量导入共用快照，最终一次提交。 |
| `frontend/patch/background/bt-data.js` | 全文 | 区分资料页与一般调用方，导入前校验原表可恢复、导入未含密钥时按原配置回填、撤销移除过期站点。 |
| `frontend/patch/beyond-shell-v2/bt-pack.js` | 全文 | 导出范围、敏感字段剥离、资料包版本、解码与重复键、标准库加解密调用契约，仅作业务功能和互操作性核对。 |
| `frontend/patch/beyond-shell-v2/data.js` | 全文 | 导出确认快照、位置和统计、选取文件代次、解锁后新旧请求隔离、导入与撤销互斥及旧后台兼容。 |
| `src/Modules/SharedReplies.cs` | L1–163 | 共享库成员、迁移标记、字段级合并、文件长度上限、Signal 管道帧长度与快照读取。 |
| `tests/e2e/inject-host.cjs` | 全文 | 本轮补读全文，核对双世界注入、读取、写入、存储 revision 和桥接请求。 |
| `tests/e2e/listen-pane.cjs` | 全文 | 合成转录、通道选择、失败和复制回退断言，未在本机运行。 |
| `tests/e2e/translation-burst.cjs` | 全文 | 长列表插入、实时输入、重复行和缺失数字要求确认。 |
| `tests/e2e/held-reply.cjs` | 全文 | 长按跨聊天、Space 与新手势、宿主核验计数。 |

## 注入运行时与兼容扩展

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/runtime/apis.js` | 全文 | 脚本、调试命令、标签页接口分派，MAIN 由宿主执行。 |
| `frontend/runtime/bridge.js` | 全文 | 泵、请求排队、重连、超时撤销、释放信号监听器和忽略迟到回执。 |
| `frontend/runtime/callbacks.js` | 全文 | 同步 lastError 生命周期、回调事件集和请求复制。 |
| `frontend/runtime/fetch.js` | 全文 | 同来源直接请求、跨域由宿主提供，二进制和空响应构造。 |
| `frontend/runtime/ime.js` | 全文 | 组合只上报布尔状态，失焦清除，分组命中后重连登记。 |
| `frontend/runtime/messages.js` | 全文 | 发送时复制来源和参数，异步响应幂等，端口成对、单向断开回调。 |
| `frontend/runtime/shell.js` | 全文 | 工作台与资料页仅指定本地顶层地址允许 DOM 转接，存储变化传递。 |
| `frontend/runtime/storage.js` | 全文 | 本地键列表和默认项、会话 Map 变化事件、保存和删除。 |
| `frontend/runtime/styles.js` | 全文 | 注入样式跟踪活动根、弱引用与脱离时摘除，另有全页面变动监听和定时同步。 |
| `frontend/patch/inject/bt-runtime.js.in` | 全文 | 每文档登记、单次分组注入和 URL 变化跟踪。心跳超过 45 秒视为不在线。 |
| `frontend/adapters/manifest-match.js` | 全文 | 域名通配、端口与路径前缀按 URL 分开验证。 |
| `frontend/background/caller.js` | 全文 | 顶层、扩展 ID 与注册来源，桌面入口另查本地文档。 |
| `frontend/background/context.js` | 全文 | 工作区标签、分区、统一库限长与固定本机请求。 |
| `frontend/background/endpoints.js` | 全文 | 内置端点、方法和请求头限制。存储按来源分派至同一队列。 |
| `frontend/background/injection.js` | 全文 | 匹配后检查已运行标志，按文档补装、暂态错误重试、关页释放。 |
| `frontend/background/profiles.js` | 全文 | 宿主和扩展两类身份，合并并发首次读取，关闭标签释放媒体会话。 |
| `frontend/background/request.js` | 全文 | 每端口一次请求，自定义配置重查，响应限长、断连取消、限流头和错误消息筛选。 |
| `frontend/background/watchdog.js` | 全文 | 激活及导航探测、提示与刷新，关闭标签删除计时器。 |
| `frontend/patch/background/bt-custom-channels.js` | 全文 | 与 core/custom-profiles.js 相同的四种协议和 URL、认证头规则。两个执行环境分别需要校验。 |
| `frontend/patch/background/bt-log.js` | 全文 | 后台统一脱敏，版本号独立，最多 200 条已存。 |
| `frontend/patch/background/bt-remote-host.js.in` | 全文 | 输入替换调用方、焦点和全选，写前写后检查，未确认不再逐字后退。 |
| `frontend/patch/background/drawer-service.js.in` | 全文 | 按标签和文档绑定本机媒体桥，列表数量、大小、来源、状态和超时。 |
| `frontend/patch/background/worker.js.in` | 全文 | 后台脚本引入顺序、顶层本地 Signal 工作区来源检查。 |
| `frontend/patch/drawer-relay.html` | 全文 | 嵌入中转页，持有者标签、票据、消息编号和断连。 |
| `frontend/patch/drawer-relay.js` | 全文 | 嵌入中转页，持有者标签、票据、消息编号和断连。 |

## 媒体上传和注入入口

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/media/connect.js` | 全文 | 服务未返回时才尝试旧版中转页面，已返回业务错误时保留原因。 |
| `frontend/media/connection.js` | 全文 | 端口请求编号、断连、超时和清理。 |
| `frontend/media/grid.js` | 全文 | 搜索代次、三个预览工作任务和 URL 回收。 |
| `frontend/media/selection.js` | 全文 | 预览代次、格式转换互斥、文件类型和平台能力。 |
| `frontend/media/whatsapp-attachment.js` | 全文 | 页脚按钮唯一性、浮层菜单复核和同步文件选择。 |
| `frontend/media/draft-target.js` | 全文 | 核对手机号与聊天编号，缺编号时要求选中行和消息锚点，识别 GIF 和视频预览时排除历史消息。 |
| `frontend/patch/contentscript/wbx-media-draft.js.in` | 全文 | 媒体抽屉创建和关闭、WhatsApp 解析调用、列表和预览的资源释放。 |
| `frontend/patch/contentscript/bt-clipboard.js` | 全文 | 只写显式传入的文本。回退方式要求网页仍有焦点，临时选择结束后恢复原焦点与选区。 |
| `frontend/patch/contentscript/bt-contact-key.js` | 全文 | 电话号码、LID、群组分开，拒绝相互矛盾的多键，页面模块与同步回应作为后备。姓名不用于建立长期别名。 |
| `frontend/patch/contentscript/bt-media-return.js` | 全文 | 限定路径、顶层、源窗口和票据。对 frontend、tools、src、installer 搜索未见按文件名注册，旧外部加载方式待核对，不据此删除。 |
| `frontend/patch/contentscript/bt-signal-integration.js` | 全文 | 仅本地端口、顶层同源、两种命令和限长 nonce。 |
| `frontend/patch/contentscript/bt-translate-core.js.in` | 全文 | 网页、桥和测试公共入口的导出、include 顺序、模型默认参数和限长。 |
| `frontend/patch/contentscript/wbx-input-lock.js.in` | 全文 | HTTPS、早期哨兵和注册站点条件，按顺序接 IME 与启动保护。 |
| `frontend/patch/contentscript/wbx-main-send-guard.js.in` | 全文 | 取消事件探测已安装实例，调用适配器和 MAIN 保护。 |
| `frontend/patch/contentscript/wbx-scripts.json` | 全文 | 三组兼容注册，CRM 和翻译隔离，发送保护在 MAIN。 |
| `frontend/send-guard/manifest.json` | 全文 | 旧版保护在 document_start 各 frame 装载，由 registry、controls 和 send-legacy 组合。 |
| `frontend/send-guard/wbx-input-lock.js.in` | 全文 | 旧版保护在 document_start 各 frame 装载，由 registry、controls 和 send-legacy 组合。 |
| `frontend/patch/manifest.json` | 全文 | 扩展权限、四类图标、旧版主后台及五组脚本，区分顶层和所有 frame。普通兼容扩展的站点权限宽，仍依赖后台按调用方限制。 |

## 交叉复验和大输入边界

[撤销复验](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093158388/job/164409135913)、[指定资料宿主](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093449750/job/164410039745)和[指定资料工作台](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093449750/job/164410039830)均通过。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `installer/signal-branding.patch` | 全文 | 页面品牌、错误说明和备份导入旧补丁，校验 Signal 的 raw 文件上限与共用 onChange 所需常量一致。 |
| `tools/shared-replies.cjs` | 全文 | 网页与桥的串行交换、重试、离线补交、锚点替换、桥本地请求和管道限长。 |
| `tests/e2e/prompt-budget.cjs` | 全文 | 实际设置页保存满长提示词，两个不同输入均保留并检查无网络调用，改回短提示后仅请求一次且不自动提交。 |
| `tests/e2e/replies-import.cjs` | 全文 | 并行刷新、损坏 JSON、二次选择、近限库完整往返与超限阻断，使用合成共享库并核对写入次数。 |
| `tests/e2e/signal-translation-panels.cjs` | L1–69 | 核对准备后的 Signal 公共文件引入及复用回复导入回归。后续全篇及 Blob 导出验证范围见 [网页桥测试表](bridge-tests.md)。 |
| `tests/translation-cache.cjs` | 全文 | 调度器在测试中的提取、上下文、缓存失效和取消条件。 |
| `tests/translation-dialogue.cjs` | L1–50 | 请求构造及对话模式 fixture。 |
| `tests/stability.cjs` | L1–99、L363–368 | 核查 provider-request.js 字符串提取边界和测试入口。 |
| `tests/fixtures/safe-editors.cjs` | L1–80 | 测试原生编辑框模拟、聊天列表和收发记录。 |

## 首页、工作台外壳与手机截屏

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/home/actions.js` | 全文 | 回车排除组合输入、URL 补全、添加时检查协议和重复。注释写只剩一个结果，实际有多个时也直接打开首项，行为待产品核对。 |
| `frontend/home/links.js` | 全文 | 加载有损则只读，跨页通过同源锁和提交前重读拒绝旧列表。无 navigator.locks 的老内核仍有读写间隙。 |
| `frontend/home/signal.js` | 全文 | 已有和新建分别跳转 manage、bind，弹窗互斥并回收三个监听。 |
| `frontend/home/icons.js` | L1–24、L25 开头、L26–52 | 扩展和本地存储兼容、DOM 构造、内建图标回退和自定义入口本地生成、初始禁用编辑。未逐字查嵌入图标。 |
| `frontend/patch/home.js.in` | 全文 | 内置平台、使用次数排序、工具和个性化网址渲染、删除前阻止跳转。 |
| `frontend/patch/home.html` | 全文 | 查询框、入口、添加表单和脚本依赖。 |
| `frontend/ui/index.html` | 全文 | CSP、主题加载顺序、侧栏、导航、对话框、锁定和解锁控件，含窗口最小化、最大化与退出。 |
| `frontend/ui/menu.html` | 全文 | 仅加载本地样式脚本，核对根容器。 |
| `frontend/ui/theme-transition.html` | 全文 | 不含脚本、跟随深浅色及减少动效偏好。 |
| `frontend/ui/brand-icons.js` | L1–5 声明、注释与数据行开头 | 静态品牌与 Chrome 内嵌资源，未解码。 |
| `frontend/ui/fast-average-color.js` | 全文 | 第三方压缩依赖的三种算法、透明像素、载入失败、Canvas 生命周期与 destroy。 |
| `frontend/ui/fast-average-color.js.LICENSE` | 全文 | 包内 MIT 声明和保留要求。 |
| `frontend/fonts/README.md` | 全文 | 字形回退、通知索引用途、资源来源及复现说明。未解析二进制字体或索引。 |
| `frontend/core/phone-shot.js` | 全文 | 文件类型与输入、输出字节限制，像素限制在解码之后，超大压缩图片峰值有待专测。重选和关窗时清理位图，插入仅响应可信点击。 |
| `frontend/core/phone-shot/canvas.js` | 全文 | 取色、缩放、三种合成方式、侧边宽度判断和图标绘制。 |
| `frontend/core/phone-shot/battery.js` | 全文 | 三种电量显示，低电和充电优先顺序，裁剪和上下文恢复。 |
| `frontend/core/phone-shot/network.js` | 全文 | 单卡、双卡、无线网络、蜂窝制式，占位计算按字体测量。 |
| `frontend/core/phone-shot/status-icons.js` | 全文 | 定位、月亮、VPN、闹钟和蓝牙矢量路径绘制，独立离屏月亮掩模。 |

## 安全框呈现、气泡和资料页

修复后的[网页回归一](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095888870/job/164417657682)及[网页回归二](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095888870/job/164417658249)均通过。[Signal 备份恢复](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095888870/job/164417657920)断言通过，但页面关闭时出现 TargetClosedError，该作业不计为通过。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/core/translation-design.js` | 全文 | 色值和 WebP 数据校验、模式范围、按钮避开时间戳、ResizeObserver、实时预览和持久化。图片解码后检查控件是否仍连接，同一控件连续选图的先后竞争未动态验证。 |
| `frontend/core/safe-composer-ui.js` | 全文 | 独立失效告警、封闭影子树、按键冒泡隔离、可信点击聚焦及字形缓存。每页最多一次字库读取，失败保持可输入。 |
| `frontend/patch/beyond-shell-v2/data.html` | 全文 | 导出原始勾选项、密码和确认、导入预览、默认合并和撤销入口，按 bt-pack.js、data.js 顺序加载。 |

## 样式入口和残留副本

工作台 index.html 顺序为 app → glass → brand → personalize，menu.html 顺序为 app → glass → menu。tools/build-patch-bundle.cjs 先整目录复制 ui，再用 tools/frontend-source.cjs 的 workspaceStyles 按两个清单重写 app 和 glass，拒绝重复或跨目录导入。下面末六项随目录复制，未见工作台 HTML、脚本、宿主、工作流或本地装配脚本按该路径加载。列为清理候选，仍需排查旧客户端或外部资源动态入口，未删除文件。以下均为源码层叠复核，不等同于各种 DPI、系统模式的实际截图验收。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/ui/app.css` | 全文 | 工作台与菜单共用的 12 个 app 子片段，基础变量和布局先于折叠、对比度和紧凑模式。 |
| `frontend/ui/glass.css` | 全文 | 6 个 glass 子片段在 app 之后展开，后续对视觉覆盖需按工作台、菜单两套入口分别判断。 |
| `frontend/ui/brand.css` | 全文 | 根据显式深浅主题选取两张 PNG，长名称省略和 logo 不收缩，后续主题自定义可改写 --beyond-mark。 |
| `frontend/ui/personalize.css` | 全文 | 背景视频和静态帧、分身占位区域、窗口尺寸变化暂停动画、场景网格、选择框降级。signalPlus 克隆按钮常驻隐藏，导航脚本仍维护其状态，signal-tab-row.cjs 明确断言隐藏，不能只删 CSS。 |
| `frontend/ui/menu.css` | 全文 | 独立菜单窗口根节点透明，菜单内部纵向滚动，下载列表专用 348px 宽度、标题吸顶，需连同宿主测量。 |
| `frontend/crm/panel.css` | 全文 | theme.js 中按深浅主题展开变量，聊天顶栏留白、区域宽高、历史编辑和列表、弹层及窄屏单栏，尾部还展开共用 rail-shared。 |
| `frontend/ui/google-voice.svg` | 全文 | 纯矢量图标，无脚本或外部引用。build-patch-bundle.cjs 按站点 ID 编成启动页 data URL。 |
| `frontend/ui/beyond.css` | 全文 | 旧海军蓝边栏与首页，和现行主题有同名 ws、hero 选择器，但当前两个 HTML 入口都未引用本文件。 |
| `frontend/ui/design-system.css` | 全文 | 按 data-ui-revision 定义 ds 主题变量、别名和基础控件，未见工作台加载。Signal 外部包有同名引用，不可仅凭文件名视作本地依赖。 |
| `frontend/ui/foundation.css` | 全文 | 旧配色、显式暗色和系统暗色分支，与现行 workspace/styles/app/foundation.css 同名，app 的 import 指向后者。 |
| `frontend/ui/unified.css` | 全文 | v17 工作台视觉覆盖，包括合并标题栏、原 hero 与统计卡片和 1150px 断点，未见工作台加载。 |
| `frontend/ui/product-ui.css` | 全文 | R7 工作台布局、菜单、分身标识、窗口断点，使用旧 ds 变量。与网页桥同名文件是否同源需对装配后的实际文件核实。 |
| `frontend/ui/product-menu.css` | 全文 | 旧 ds 变量的菜单增量，和启用的 menu.css 对按钮字号、边距存在不同定义，当前入口仅加载后者。 |

## app 样式片段

锁屏提示问题 874-U3 已在打包页面复现。workspace/display.js 的 status 在 modalRoot.hidden 为假时把 modalToast 直接加到 body，八秒后才隐藏。workspace/lock.js 的 renderLock 关闭菜单并重置 PIN，未清理该节点。原版 menu-lock.css 隐藏主区、侧栏、弹窗和菜单时漏掉此提示。glass/palette.css 把锁层 z-index 从 300 改成 50，低于 settings.css 提示层的 70。当前 menu-lock.css 已加入 body.locked .modal-toast，已有和迟到提示均不可见。未认定用户信息已泄露。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/workspace/styles/app/foundation.css` | 全文 | 浅色与暗色初值，内置海图 SVG 遮罩，页面栅格和动效开关。头部“这一份文件就是全部样式”已与分片和后续主题覆盖不符。 |
| `frontend/workspace/styles/app/sidebar.css` | 全文 | 顶部可拖动区、仪表盘、搜索、可滚动列表和折叠控制。deck 仍有 HTML 和样式，后续 sidebar-theme 将其隐藏。 |
| `frontend/workspace/styles/app/accounts.css` | 全文 | 窗口状态灯、未读闪烁、分身头像、自定义表情、列宽拖柄、底部通知和连接状态。普通行隐藏头像角标，折叠才恢复。 |
| `frontend/workspace/styles/app/frame.css` | 全文 | 标题栏与嵌入区、切窗遮罩、加载占位。busy.shown 压制加载动画，背景由后续 personalize 接管。 |
| `frontend/workspace/styles/app/home.css` | 全文 | 未读读数、声呐目标和六秒扫描、未读列表、窗口网格和添加控件。glass 明确隐藏旧扫描层，不能推断其余目标交互均可删。 |
| `frontend/workspace/styles/app/dialogs.css` | 全文 | 三行弹窗布局，中间可滚动，按钮、勾选框、双栏设置、图标编辑，宽弹窗按内容选择器再调整。 |
| `frontend/workspace/styles/app/menu-lock.css` | 全文 | 备用菜单、折叠栏显示、PIN 输入和锁屏隐藏。原版漏掉追加到 body 的提示，874-U3 补齐。 |
| `frontend/workspace/styles/app/sidebar-theme.css` | 全文 | 遮掉旧仪表、锁定框和刻度，更新选中、分身状态和未读数。普通行伪元素隐藏，后续 compact 单独恢复折叠选中框。 |
| `frontend/workspace/styles/app/navigation.css` | 全文 | 导航模式两行和固定宿主第 3 行，地址栏、下载、标签横向滚动。时钟 font 简写回退为 inherit 嵌在字号后，当前未见 --font-ui 定义，指定字号可能无效。 |
| `frontend/workspace/styles/app/contrast.css` | 全文 | 卡片对比度、页面溢出、置顶标签位置提示、顶部缩放命中区及 Signal iframe。拖动分隔线样式在 glass/window 内再次覆盖。 |
| `frontend/workspace/styles/app/settings.css` | 全文 | 模型和密钥、版本更新、快捷方式、设置分类、节能与浮动提示。第 55 行释放态 .name 与 site-choices.js 生成的 .ws-name 不匹配。搜索与选择框的 --ds-accent 和 --tide 在工作台实际加载链中均未见定义。 |
| `frontend/workspace/styles/app/compact.css` | 全文 | 折叠侧栏整行点击与图标方形选中区分离，固定标签、嵌入 Signal 的边距及未应用翻译设置提示。 |

## glass 样式片段

可先用工作台现有的两条 HTML 入口作主线，保留构建顺序，分别覆盖分身状态、窄屏和大字号、网页嵌入、壁纸及锁屏，再移除被覆盖的旧规则。不要把当前未加载的六份 CSS 直接引回页面来补变量，它们同时包含整页布局和旧主题。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `frontend/workspace/styles/glass/palette.css` | 全文 | 两组色板和旧变量映射，背景光团、噪声纹理、浏览器和失焦时暂停。系统减少动画时存在用户设置优先的显式例外，锁层覆盖见前节。 |
| `frontend/workspace/styles/glass/chrome.css` | 全文 | 侧栏、标题、地址、标签行和载入动画。相邻 group-unread 先加渐变和阴影又清除。普通行 .ws.active::before 仍继承 sidebar-theme 的 display:none，折叠栏另有优先级更高的显示规则。 |
| `frontend/workspace/styles/glass/dashboard.css` | 全文 | 首页面板、状态提示、罗盘、数据卡和弹窗。使用 :where 降低罗盘动画优先级，允许精简、兼容模式直接停转。tile 内 .count 和 controls.js 的 countPill 生成的 .ws-count 不一致。 |
| `frontend/workspace/styles/glass/launch.css` | 全文 | 开场动画为减少动画提供末帧，图标选择、新建和添加入口、菜单玻璃层。末段已主动移除多个小卡片滤镜，不能依据前段 CSS 单独推断渲染开销。 |
| `frontend/workspace/styles/glass/window.css` | 全文 | 普通与最大化边框、窗口按钮、阅读区实色、窄屏导航、后台标识、兼容模式。兼容模式和 app/settings.css 的 g-smooth 有重复禁用滤镜规则，两种状态的来源不同。 |
| `frontend/workspace/styles/glass/preferences.css` | 全文 | 首次说明、反馈区、添加窗口列宽容器查询、下拉与输入。覆盖前一片段的外框装饰，--panel-2、--accent 在当前入口内未见定义，局部控件还需按实际浏览器样式核对。 |
