# Build 874 网页桥、客户跟进与工作台审查

基准为 `build-874`。本页按实际追过的代码段和调用关系登记，同一行内的文件共享检查主题。表中记录的是静态阅读范围。凡截断、只看部分函数或未阅读的文件，不能由同组其他文件或测试通过推定为全文件审查完成。

## 缺陷与验证

| 编号与级别 | 触发和证据 | 修复及永久断言 |
| --- | --- | --- |
| BR-1 P0 | Signal 网页桥提交旧消息编辑，成功回执前已把正文改回最初内容。原回执只核对会话与编辑对象，调用 `cancelEdit`，使输入变为停放的聊天草稿 `Parked draft`。 | 记录提交时的原始字符串、编辑对象和输入法开始事件。仅在未继续编辑时恢复聊天草稿。否则将已提交内容记为下一版编辑基准。覆盖改回原文再保存，检查两次都是原消息的编辑请求，普通发送计数不变。 |
| BR-2 P0 | 图片编辑窗口先关闭，编码稍后完成。旧发送入口只等待新增文件读取，原包模拟回调收到 `before.png`、`after.png` 两次。其间切入消息编辑，查找仍指向即时附件，导致停放草稿保留原图。 | 回车、按钮和手工确认共用检查条件，当前草稿仍有图片在编码时保留输入并提示。进入编辑后按原会话更新停放附件。断言发送一次新图、字节不同、停放图片和旧资源释放正确。 |
| BR-3 P0 | 两个动图选择器共用正文框。编辑旧消息时，原包 `protectCaption` 对旧消息文本或空配文均返回允许。只验证了错误放行，未向真实联系人发送。 | 两个入口在编辑时阻止打开，最终回调再次检查。回归同时覆盖两个入口、保留编辑文字和普通消息请求数。 |
| BR-4 P1 | 编辑请求失败后内容仍在，已核对文本的证据和许可均被清空。原包对未改内容的第二次主动操作返回拒绝。 | 继续消耗一次性许可，仅为编辑保留精确核对信息。断言无手势重放、忙碌、换编辑对象均拒绝，故障后用新手势可以向同一编辑接口重试。 |
| BR-5 P0 | 正文或动图说明翻译时按住发送，译文到达后再松开，原处理器在点击时直接确认了按下时尚未显示的译文。 | 主按钮和两种动图格式按钮均在按下时捕获正文、会话、引用、附件、配置与手势，松开时仍须满足原有末次校验。验证延迟翻译、按住放开不确认、主动再按才能确认。 |
| BR-6 P0 | 无配文动图跳过文字核验，也少了与预览时回复对象的核对。原包在替换引用后仍批准回调。该证据止于授权层。 | 空配文也比较打开预览时的会话、附件、引用和编辑对象。稳定的无配文动图仍可通过，替换回复时要求重选。 |
| BR-7 P2 | 每个网页桥 CDP 连接以同一内存流拼接帧。大帧解码后仅清零长度，底层数组仍被该连接持有。 | 解码后释放容量超过 1 MiB 的后备数组，复用日常小消息缓冲。保留 64 MiB 消息上限、原超时、命令和重试规则。回归先核对 6 MiB 输入长度，再核对小命令和执行上下文，最后比较远端断开前后的托管存活量。 |
| CRM-1 P0 | 添加跟进时收起并重开面板。旧按钮处理器一直比较已经脱离的文本框，回执删除新框的内存草稿，新按钮还能重复提交。 | 写入状态和输入修订号属于客户会话。仅清理本次提交的修订，更新同一会话现有时间线。断言新内容、同文重输、不再改动三种情况的按钮、草稿、记录总数与再次重建后的取值。 |
| CRM-2 P2 | 重新打开的面板等待资料保存期间先隐藏再恢复。可见性回调先启动时钟，迟到的刷新又启动一次并覆盖句柄。 | 两处共用单一时钟启动入口，关闭或隐藏时不启动。注入测试在隔离世界记录存活的 `clock` 定时器，面板打开应为 1、关闭应为 0。只证明句柄数量，不能换算成整机内存改善。 |
| CRM-3 P2 | 行内保存和删除等待期间面板重建，回执只刷新旧行，当前时间线与存储不一致。两个入口共四处旧包断言失败。 | 以会话和记录编号跟踪在途更新，仅锁住相关行的重复操作，删除期间也锁住对应编辑框。保存时若又输入，保留新修订。成功回执只刷新同会话的当前视图。 |
| CRM-4 P2 | 添加跟进回执到达时另一个记录正处于选字阶段，刷新时间线直接移除持有候选的文本框。 | 组合输入开始时即标记新修订，持焦选字期间推迟时间线重建，结束后刷新并恢复焦点。通过 CDP 从 `ni` 开始组合，核对返回时原节点仍在且持有焦点，提交后应得到 `你`。 |

[原包编辑与图片](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090891037/job/164401920473)、[原包动图与重试](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091053356/job/164402446393)、[首组桥接修复验证](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091488408/job/164403834304)用于 BR-1 至 BR-4。[原包跟进与时钟](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091411717/job/164403587331)、[同期修复验证](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091411717/job/164403587261)用于 CRM-1 和 CRM-2。[原包行内操作](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091538194/job/164403995509)用于 CRM-3。上述任务对应不同提交，不能替代最终提交的检查。

[原包长按与空配文](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091680756/job/164404426240)、[候选桥接任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091839062/job/164404901414)覆盖 BR-5 与 BR-6。[行内写入候选任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091680756/job/164404426523)覆盖 CRM-3。[选字回归原包](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091839062/job/164404901630)和[选字候选任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091970349/job/164405319446)覆盖 CRM-4。

BR-7 的[原连接接收逻辑](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092086567/job/164405692289)与[释放大帧后的任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092134565)使用相同的 `--only-cdp` 测试。指标为同一进程经完整回收后，空闲连接与远端断开之间的托管存活字节差。6 MiB 测试帧已校验。原逻辑保留差值 8,531,352 字节，修复后 141,880 字节。该指标含连接本身，不能代替私有内存、RSS 或长期负载曲线。连续接收超大附件可能增加重新分配次数，仍需结合负载数据评估。

## 网页桥主链及打包

| 路径 | 实读代码段和证据 |
| --- | --- |
| `src/SignalBridge/BridgeHost.cs`、`src/SignalBridge/SignalBridge.cs` | `Run`、开发者工具端口读取、连接与退出，`EnsureInjected`、事件排队与分派、`CallWithToken`、发送和安装媒体。核对读调用重试边界和连接更换。 |
| `src/SignalBridge/CdpClient.cs`、`src/SignalBridge/CdpClient.Context.cs` | 调试目标、动态端口、隔离上下文选择与销毁、断线重连、就绪等待、命令超时及接收缓冲。对照大帧接收和后续小命令，未更改协议及重试条件。 |
| `src/SignalBridge/BridgeAttachmentWriter.cs`、`src/SignalBridge/BridgeMediaFormat.cs`、`src/SignalBridge/BridgeMedia.cs` | 附件写入器定位和对象组释放。裁剪时间、并发格式转换、共享超时、临时文件清理。头像和消息缓存分别限制 8 MiB 和 32 MiB，非头像媒体读取前后复验，临时消息禁缓存。 |
| `src/SignalBridge/BridgeThumbnail.cs`、`src/SignalBridge/MediaAddressPolicy.cs` | 视频缩略图匹配和超时、媒体搜索来源与连接地址检查。未调用外部服务。 |
| `src/SignalBridge/BridgeHttp.cs`、`src/SignalBridge/BridgeEvents.cs` | `Accept`、`Serve`、并发与事件流配额、断开取消。单订阅者积压有 256 KiB 限额，释放顺序不等于实测高负载回收。 |
| `src/SignalBridge/BridgeLocalApi.cs`、`src/SignalBridge/BridgeSendApi.cs` | 请求范围、路由和状态变更后撤销批准，发送记录、`ChineseProblem`、单次批准的目标和原文、`ValidateVoice`、范围、文件、编辑路由。网页桥的中文目标及含假名的日语判定不能外推为所有通道都支持粤语。 |
| `src/SignalBridge/BridgeReadApi.cs`、`src/SignalBridge/BridgeWriteApi.cs` | 前者查会话、备注预览、状态和 `Peek` 的排除条件。后者查请求体积、备注写锁及联系人操作约束。 |
| `src/SignalBridge/BridgeFollowup.cs`、`src/SignalBridge/ContactStore.cs`、`src/SignalBridge/NotesStore.cs` | 桌面账号稳定性、请求标识、体积、迁移接管、索引、修订检查、旧备注和损坏文件、`CommitWithContact` 的失败回退。异常回退不能证明两个文件提交中间断电也可恢复。 |
| `src/SignalBridge/TranslationQueue.cs`、`src/SignalBridge/TranslationVault.cs` | 排队优先级、取消、互斥释放及路由上限。缓存判定、写入代次及每 128 次写入的清理触发，清理目标 4096 条和 64 MiB。 |
| `installer/Prepare-SignalBridge.ps1`、`installer/signal-draft-recovery.patch`、`installer/signal-recent.patch` | 安装准备脚本前 129 行核对外部包、构建顺序、测试及归档。草稿补丁追踪停放、失败恢复、附件读取与发送手势。最近使用补丁只核对动图发送锚点。 |
| `tools/prepare-workspace-ui.cjs`、`tools/prepare-signal-node.cjs`、`tools/signal-chat-split.cjs`、`tools/signal-translation-panels.cjs` | 分别查 Signal 构建前 157 行、节点准备前 85 行、`splitChat` 和归档相关字段、面板前 65 行。重点检查变换顺序及间接依赖。 |
| `tools/send-safety.cjs`、`tools/signal-web-send.cjs`、`tools/signal-source-edit.cjs` | 函数嵌入顺序、源锚点唯一性、原生聊天、编辑、两个动图入口、手动核对、状态退回与连接中断。图片编辑晚于消息编辑开始时核对所有者。 |
| `tools/signal-input-gate.cjs`、`tools/signal-draft-evidence.cjs`、`tools/signal-caption.cjs`、`tools/composer-scope.cjs` | `authorize`、`beforeSend`、可信输入、真实控件取值、附件追加、输入法保护、`signalScope`、回复对象与编辑对象、动图回调、按下及松开绑定。 |
| `tools/signal-review-relax.cjs`、`tools/reply-clock.cjs`、`tools/translation-priority.cjs`、`tools/translation-vault.cjs` | 金额、数字与核对警告，计时器重启后的旧回执、在途任务优先级及翻译缓存约束。 |
| `tools/signal-media-clip.cjs`、`tools/signal-ui-fixes.cjs`、`tools/assets/signal-rail.js` | 媒体处理、界面替换锚点、工具入口与面板切换。 |
| `tools/signal-panel-recovery.cjs`、`tools/signal-panel-storage.cjs` | 启动恢复、账号和磁盘存储路径及失败处理。 |
| `tools/signal-panel-entry.cjs`、`tools/signal-panel-replace.cjs`、`tools/signal-panel-startup.cjs`、`tools/signal-panel-ports.cjs`、`tools/signal-panel-status.cjs` | 内嵌和单独打开账号、备注刷盘、唯一改写点、已有桌面账号启动、端口与资料编号、状态批量及串行回退。 |
| `tools/signal-panel-import.cjs`、`tools/signal-panel-migration.cjs`、`tools/signal-panel-folders.cjs`、`installer/SignalImport.ps1` | 导入账号移出列表时保留原目录，登记旧端口。读取原文件编码、迁移目录重叠及账户副本检查，进程身份和已有所有者检查。 |
| `tests/e2e/signal-translation.mjs`、`tests/e2e/signal-translation-panels.cjs` | 读取构建产物中的实际门控、翻译、编辑、动图授权、文件回调。浏览器测试查回环 HTTP、模拟语音和编辑回执、工具面板、时区、输入保护、草稿、图片和重试。后续全文复核含样式断言，见 [网页桥测试表](bridge-tests.md)。 |
| `tests/signal-panel-store/DataTests.cs` | 只查通道库比较、账号删除比较与部分迁移测试。 |
| `tests/signal-panel-store/CdpTests.cs`、`tests/signal-panel-store/Program.cs`、`tests/signal-panel-store/PanelStoreTest.csproj` | 模拟 Signal 握手和消息、上下文重放、歧义恢复、动态端口、HTTP 状态、订阅数、接收大帧。程序入口仅查前 145 行，工程文件核对所编入的生产类。 |

外部归档 `Signal-web/signalwebapp-main.zip` 依据 `PAYLOAD_REF` 指向的 `13767995f1a9b1014e68a8ae7278143052b73b11`，读取仓库已有对象 `2ed05158a74588aab925073594d4df9293877fa4` 的源码。归档内 `public/app.js` 重点复核 1530–1652、1940–2099、2271–2661、2900–3292、3466–3540，核对 `startEdit`、`submitEdit`、`cancelEdit`、附件停放与动图调用。关联 `public/image-editor.js` 的 `finish`、`public/adult-media-picker.js` 的配文及两种发送方式、`public/workspace-tools.js` 的输入与草稿。仅静态读取所列段落，未下载构建产物。

## 客户跟进、工作台与交叉复核

| 路径 | 实读代码段和证据 |
| --- | --- |
| `frontend/patch/contentscript/wbx-crm.js.in`、`frontend/crm/boot.js`、`frontend/crm/watch.js` | 包装入口、初次启动、可见性、页面退出、DOM 变化过滤、当前客户变更和后台刷新。 |
| `frontend/storage/crm.js`、`frontend/crm/store-sync.js`、`frontend/crm/contact-storage.js`、`frontend/crm/contact-session.js` | 版本化和旧宿主存储、增量写、冲突、跨页同步、资料字段保存与跟进记录的独立比较基线。 |
| `frontend/crm/contact-directory.js`、`frontend/crm/contact-model.js`、`frontend/crm/contact-identity.js` | 姓名、平台和稳定客户编号、同名确认、冲突及回收站、忙碌会话与释放。 |
| `frontend/crm/contact-editor.js`、`frontend/crm/contact/records.js`、`frontend/crm/contact/filter.js` | 刷新代次、重建后的新建/修改/删除、行内输入法与筛选。旧行和当前行分别持有各自闭包，故回执需经当前会话重查视图。 |
| `frontend/crm/contact/fields.js`、`frontend/crm/contact/profile.js`、`frontend/crm/contact/timezone.js`、`frontend/crm/contact/backup.js` | 字段、失焦保存、显式重载、资料与草稿导出、城市和时区及备份入口。 |
| `frontend/crm/contact-import.js`、`frontend/crm/contact-transfer.js` | 全表与单客户导入、整体替换前备份、编码与损坏输入。 |
| `frontend/crm/contact-rows.js`、`frontend/crm/customer-time.js`、`frontend/crm/request.js`、`frontend/crm/city-info.js` | 摘要、消息时间、选取正文逻辑、请求超时、城市天气缓存 64 项和城市信息 32 项、过期清理、资讯与链接呈现。未实际访问外部站点。 |
| `frontend/crm/overlay.js`、`frontend/crm/panel-shell.js`、`frontend/crm/panel-state.js`、`frontend/crm/theme.js` | 遮罩与面板创建、开关事件、时钟启停、主题监听。 |
| `tests/e2e/crm-no-loss.cjs`、`tests/e2e/crm-review.cjs`、`tests/e2e/inject-host.cjs` | 首项查合并、重建、跨页冲突、导入和恢复。第二项只查 108–211 行。宿主替身重点查 `attach`、版本化存储读写钩子以及延迟应答。 |
| `frontend/ui/app.js`、`frontend/ui/menu.js`、`frontend/ui/glass.js` | 主入口的工作台组装、菜单键盘行为、最近下载、启动页和焦点计时。 |
| `frontend/ui/theme.js`、`frontend/ui/personalize.js`、`frontend/ui/work-scenes.js`、`frontend/ui/sidebar-order.js` | 主题与个性化入口、场景名清理、数量和长度限制、分组移动。 |
| `frontend/workspace/state.js`、`frontend/workspace/host-layout.js`、`frontend/workspace/input-focus.js`、`frontend/workspace/navigation.js`、`frontend/workspace/nav-clock.js` | 宿主状态代次、布局上报、Shell 与页面键盘焦点、导航缓存回收、地址编辑、目标切换与时区缓存。 |
| `frontend/workspace/lock.js`、`frontend/workspace/managed-browsers.js`、`frontend/workspace/signal-settings.js`、`frontend/workspace/updates.js` | 锁定与弹窗归属、AdsPower 和比特环境列表与设置、Signal 面板消息来源和关闭清理、检查与下载回执次序。更新模块的宿主判断详见同目录 host.md。 |
| `frontend/media/attachment.js` | `attach` 的文件入口、粘贴、拖放、延迟预览和备用草稿释放，未操作真实文件或剪贴板。 |
| `frontend/adapters/messages.js`、`frontend/adapters/draft-context.js`、`frontend/core/translate/editor.js`、`frontend/core/translation-contacts.js`、`tests/e2e/route-identity.cjs` | 独立追踪 URL 和会话标识冲突、语言配置键、草稿键、同步时机及引用内图片表情。六站交错返回用例验证初始地址等于 DOM 编号、随后编号复用。 |
| `frontend/adapters/secondary.js`、`frontend/adapters/media-identity.js`、`frontend/adapters/composer/media.js`、`frontend/core/main/extra-events.js`、`frontend/core/events/capture.js` | 交叉复核配文与无配文的媒体识别、文件对象和末次事件。发现选中态只在部分路径参与复核，反馈后复读统一比较选中态和显式不可编辑区域内文件的改动。 |
| `frontend/core/send-policy.js`、`frontend/core/events/action.js`、`frontend/core/send-events.js`、`frontend/core/events/safe-write.js`、`frontend/core/chinese-policy.js`、`frontend/core/translate-draft.js` | 交叉复核待识别会话的中文目标保护、原生与安全框入口、手动批准、译文写入及自动发送回到 `act` 的范围。 |
| `frontend/adapters/whatsapp.js`、`frontend/adapters/whatsapp/caption.js`、`frontend/adapters/signal-desktop.js`、`frontend/adapters/google-voice/attachments.js` | WhatsApp 仅查看前 120 行与配文组件，另外两站查附件带、会话版本和选择器边界。 |
| `frontend/core/safe-composer.js`、`frontend/core/composer-input.js`、`frontend/core/composer-review.js`、`frontend/core/composer-delivery.js`、`frontend/core/composer-drafts.js` | 独立查手势起止、译文核对、发送前后写入、焦点和失败回退、草稿历史与附件引用。 |
| `frontend/core/composer/draft-ui.js`、`frontend/core/composer/switch-chat.js`、`frontend/core/composer/readiness.js`、`frontend/core/composer/buttons.js`、`frontend/core/composer/insert.js` | 草稿恢复、切会话、就绪判断、按钮动作、插入与设置改变。 |

## 未覆盖的风险点

- 合成桥接测试在回环 HTTP 或最终函数边界截止。未操作真实账号、联系人、消息或系统剪贴板。真实消息队列、服务端离线重试、不同输入法与真实断网恢复仍需现场核实。
- 备注和联系人文件存在分步落盘过程，受控异常回退不能证明断电或跨进程并发时的完整性。缓存和定时器边界来自代码与局部断言，不能换算为长期内存曲线。
- 媒体栏交接文件时，网页可能在 `input` 和 `change` 之间同步修改文件列表。目前复验节点和所在会话，仍需区分网页已接管后清空与替换为其他文件。尚无实际误发证据。
- 合并、发布和版本兼容须查最终提交的全套云端检查。表中未列出的段落及二进制资源没有据此判定通过。
