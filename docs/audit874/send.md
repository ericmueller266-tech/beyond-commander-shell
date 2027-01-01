# Build 874 聊天发送与编辑审查

基线为 `build-874` 的 `a89c789`。复现使用云端构建的注入包、隔离浏览器、合成草稿和站点事件回调。“提交”指测试页面收到发送、保存或表单回调。未连接聊天服务器，不能由此推断真实用户已发生误发。下表区分已触发的缺陷、实现覆盖和未验风险。最终提交的回归结论见总报告。

## 已复现的路径

| 编号 | 触发条件、影响与根因 | 改动、可重复断言和边界 |
| --- | --- | --- |
| SEND-1 P0 | [Messenger 配文长按](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090891037/job/164401920694)。请求未结束时按下网页按钮，期间返回译文，松手提交尚未看到的译文。安全框自有按钮有按下记录，原生配文和编辑按钮只看点击时的动作。 | 统一记录按下时的按钮、指针、草稿代次、配置和动作，译文显示时撤销旧记录。释放必须消费匹配记录。测试压住原生配文或保存按钮，等待译文显示再松手，核对未写入网页、未触发目标回调，再独立确认。原始失败定位至配文，编辑路径为同源防回归覆盖。 |
| SEND-2 P0 | [WhatsApp 引用表情变化](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090891037/job/164401920495)。引用中的图片原地改了表情，文本和节点都未变，原观察器漏掉属性。普通核验和重试核验均出现了页面回调。 | `watchComposer` 捕获引用范围内的 `alt`、`data-emoji` 属性变更，保留原有版本检查和同步取出待处理记录。测试在核验中替换表情，检查旧授权失效及后续重新核验。未据此认定引用消息 ID 一定变化。 |
| SEND-3 P0 | [WhatsApp 有配文附件](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090891037/job/164401920670)。预览节点和图像地址未变，核验时只替换媒体 ID 仍提交。纯附件与配文维护两套快照，遗漏的信息不同。 | 共享 `bindMediaIdentity`，比较节点、附件标识、媒体来源、选中态和有序文件对象。对照稳定附件可发、替换后旧许可无效、重新确认可发。另测文件名、长度及时间相同但对象不同，和原生上传按钮包裹的文件。文件内容不送入宿主。 |
| SEND-4 P0 | [已识别会话路径切换](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091302488/job/164403232790)。页面复用相同输入节点及会话属性，收件人路径先行更新，停放草稿和发送语言仍按旧属性恢复。存在跨会话草稿暴露及套用中文目标的风险。该测试未执行发送。 | 只在适配器声明的收件人路径提取末段标识，与 DOM 编号冲突时联合分区。一致时沿用旧键，查询、片段和尾斜线不参与新分区。六站按甲、乙、甲、乙往返，逐次核对独立语言、草稿和零回调。[候选六站测试](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091411717)通过。旧的冲突键数据未删，不能判断归属时不会代为复用其中文偏好。 |
| SEND-5 P0 | [POF 后台刷新](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091538194/job/164403995219)。仅有附件编号的预览仍存在，刷新计时器没有按预期延后，得到 0 个后续计时器，预期 1 个。原判断只看文字、文件列表和显式预览标签。 | 补读可编辑区内媒体节点和编辑区外已暂存的附件编号。检查有内容时不请求刷新、空草稿和历史消息中的预览不阻止刷新。仅有图片表情是同源防回归覆盖。合成测试统计刷新尝试，未测服务器是否另存草稿。 |
| SEND-6 P2 | [Google Voice 草稿保留脱离文档的节点](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091174664/job/164402831982)。复用单页应用，切换 8 个已翻译配文所属的会话，旧行在垃圾回收后仍有 8 个可通过弱引用取到。草稿保存的附件检查函数闭包持有输入行。 | 按编辑器弱引用关联检查器，替换编辑器无法复用许可，退出核对状态清除检查器。[候选](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091411717)同场景 0/8。只验证指定旧行可回收，不等于进程内存或长期增长达标。 |
| SEND-7 P2 | [WhatsApp 空抽屉竖线](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090891037/job/164401920579)。空抽屉仍在页面中，原规则只消除了起始侧和左侧，右边框仍为 1 像素。 | 左、中空抽屉消除两侧行内边框，保留非空抽屉。检查空白文本、实际控件、左右边框和多档缩放。计算样式不能代替真实设备各档 DPI 的截图。 |
| SEND-3 桌面分支 | [Signal 桌面默认通道](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092017500/job/164405473428)与 [DeepL](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092017500/job/164405473466)。独立暂存栏仍使用旧的缩略图和附件编号比较。宿主核对纯图片期间只换媒体编号，原本应保留 2 个收据却出现第 3 个。 | 同一类授权错配，独立实现遗漏。暂存栏改用同一媒体快照，保留原来要求确有可识别附件的条件。测试同时覆盖暂存配文确认、独立 Quill 上下文的纯图片和主动重试。两项首轮失败都停在纯图片分支，不能据此声称已复现配文。见[候选任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092086567)。 |
| SEND-8 P0 | [WhatsApp 原消息无文字表情](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091680756/job/164404426727)。原消息的表情精灵标记在保存核验期间变化，旧版仍产生了 `My revision` 保存回调。 | 对没有子节点的 `data-emoji` 读取其值。具有文字或图片子节点的包装层仍只按子节点读取。另测原消息撤回、节点消失和改包装，确认编辑未变成聊天发送。[候选任务](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091839062/job/164404901662)通过。 |
| SEND-9 P0 | [WhatsApp 会话编号暂缺](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53092134565/job/164405849362)。已识别会话暂时失去编号，语言徽章已隐藏，但内存沿用原会话中文语言。页面回调实际收到合成中文原文。 | 暂时未确认的联系人不能沿用旧中文授权。对照首次无历史消息的新聊天，明确选择中文和普通英文均应正常提交。另测原生编辑入口提示并保留原文，以及新编号生效后的正常发送。 |

## 追加复核

- [纯媒体首次验证](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091538194/job/164403995489)与[调整选中态比较后](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091680756/job/164404426581)都未进入宿主钩子。原用例第 887 行记录到 0 次核验，预期 1 次。发现共用读取器把任何带 `contenteditable` 属性的控件都视为潜在正文。两个失败均不能证明相册切换存在误发。拆开后先单测选中态，再直接检查宿主读值，最后在 `bt-final-click` 内换同名文件并主动重试。
- 旧版 WhatsApp 页脚原生保存按钮独立于安全框。补测按住时翻译返回，松手不得保存，单独再点应只保存一次。代码只在原生按钮按下当时已有翻译、写入、核验或选字的情况下撤销该次点击，不改变安全框排队的下一条消息。

## 注册平台与证据入口

按注册表核对 11 个适配器。下表记录核对过的实现和对应测试范围，测试入口存在不代表最终构建通过。Signal 网页桥是独立路径。

| 适配器源码 | 核对内容及对应断言 |
| --- | --- |
| `frontend/adapters/whatsapp.js`、`frontend/adapters/whatsapp/edit.js`、`frontend/adapters/whatsapp/edit-watch.js` | `editDialog`、`editRowSave`、`editSave` 与 `nativeEdit` 分开决定拦截候选和唯一可点控件。编辑前预填一次，保存时核对原消息节点、身份和内容。检查旧、新、嵌套门户，英文及简繁中文标签，回车、对勾、原稿翻译、标记位置冲突、保存按钮重建、取消编辑和后台草稿。正常断言必须核对保存文本且聊天发送列表为空。 |
| `frontend/adapters/whatsapp/caption.js`、`frontend/adapters/whatsapp/contacts.js`、`frontend/adapters/whatsapp/message-layout.js`、`frontend/adapters/whatsapp/viewer.js` | 配文区域与后台正文隔离，联系人编辑豁免，消息布局与接收媒体查看器遮挡判断。对照图片、GIF、纯媒体、无配文、原生输入残留与消息查看器。 |
| `frontend/adapters/whatsapp/sidebar.js`、`frontend/adapters/whatsapp/reminders.js`、`frontend/adapters/whatsapp/open-reminder.js` | 抽屉边框和有效面板，`waStamp` 读取线程及临时缺 ID 的处理，提醒定位与输入提示请求的令牌、超时和移除监听器。未验证对方看到输入提示。 |
| `frontend/adapters/messenger.js`、`frontend/adapters/facebook.js`、`frontend/adapters/instagram.js` | 分别核对聊天路由、嵌入小窗、识别编辑和附件入口。三站独立测试路径切换，以及普通对话和非聊天区的区别。 |
| `frontend/adapters/google-voice.js`、`frontend/adapters/google-voice/attachments.js`、`frontend/adapters/google-voice/escape.js`、`frontend/adapters/google-voice/observers.js` | 账号和会话地址、暂存附件、清除和退出路径、观察器触发范围。停放草稿测试逐行取弱引用。 |
| `frontend/adapters/google-voice/message-body.js`、`frontend/adapters/google-voice/message-rows.js`、`frontend/adapters/google-voice/threads-width.js` | `voiceBody` 区分图片与配文、可见消息行选择、列表宽度拖动和重建时断开 ResizeObserver。未由这些检查得出滚动性能结论。 |
| `frontend/adapters/textnow.js`、`frontend/adapters/telegram.js`、`frontend/adapters/signal-desktop.js` | 分别追踪 TextNow 号码或地址切换、Telegram 回复和线程变化、Signal 桌面暂存栏和输入区。桌面封装不走网页桥的许可函数。 |
| `frontend/adapters/badoo.js`、`frontend/adapters/snapchat.js`、`frontend/adapters/pof.js`、`frontend/adapters/pof-page.js` | 分别核对多语言路径、UUID 收件人和回车入口、POF 收件箱与后台刷新。六站用同一事件链重复检查会话分区，另测 POF 登录态页面的保护边界。 |

## 共用路径逐文件审查记录

| 路径 | 实际审查段和依据 |
| --- | --- |
| `frontend/adapters/registry.json`、`frontend/adapters/registry.js`、`frontend/adapters/match.js`、`frontend/adapters/manifest-match.js`、`frontend/adapters/caller.js` | 注册、主机与路径匹配、适配器调用和构建时纳入的共用函数。 |
| `frontend/adapters/messages.js`、`frontend/adapters/recipient.js`、`frontend/adapters/draft-context.js`、`frontend/adapters/controls.js` | 会话和收件人键、消息节点筛选、引用观察器、活动菜单、联系人及认证输入排除。对照 SEND-2、SEND-4。 |
| `frontend/adapters/composer.js`、`frontend/adapters/composer/candidates.js`、`frontend/adapters/composer/editors.js`、`frontend/adapters/composer/visibility.js` | 候选缓存失效、焦点与可见性、菜单遮挡和真实输入区判定。 |
| `frontend/adapters/composer/action.js`、`frontend/adapters/composer/buttons.js`、`frontend/adapters/composer/controls.js`、`frontend/adapters/composer/route.js` | 按钮识别、表单归属、编辑与发送分流、弹窗和多编辑器歧义。 |
| `frontend/adapters/composer/media.js`、`frontend/adapters/media-identity.js`、`frontend/adapters/secondary.js` | `nativeAction`、`watchMedia`、`watchPreviewMedia`、`editPreviewKey`、`attachSecondary`。检查图片、元数据、表单和编辑引用，不把装饰图标当成附件。 |
| `frontend/adapters/editor.js`、`frontend/adapters/editor/native.js`、`frontend/adapters/editor/dom.js`、`frontend/adapters/editor/form.js`、`frontend/adapters/editor/mentions.js` | 原生和可编辑节点读值、换行、提及、隐藏字段及外部表单镜像。不一致或无法可靠判读的正文没有纯媒体授权。 |
| `src/Core/Core.DraftVerification.cs`、`src/Core/Core.EditorReader.cs` | 核对 `ReadSendEditor` 中媒体区域与字段选择器及宿主调用位置。同步修正空上传按钮判断，仅接受不可编辑、非提交、无文字、无值、无额外角色及编辑标记、只有单个可用文件输入的按钮。五组反例核对文字、控件值、隐藏字段、嵌套正文和文本框角色。 |
| `frontend/adapters/editor/bindings.js`、`frontend/adapters/editor/models.js`、`frontend/adapters/editor/react.js`、`frontend/adapters/editor/verify.js` | 可选编辑器模型与 React 受控值、DOM 及最终正文的交叉核对。 |
| `frontend/core/safe-composer.js`、`frontend/core/composer-input.js`、`frontend/core/composer-review.js`、`frontend/core/composer-delivery.js` | 按下记录、输入法、译文显示、附件检查、宿主核验、写入前后重读、提交和回退。检查保留人工改过的配文，附件变化后第一次操作只提示重新核对。 |
| `frontend/core/composer-drafts.js`、`frontend/core/composer-observers.js`、`frontend/core/composer-picker.js`、`frontend/core/composer/draft-ui.js`、`frontend/core/composer/switch-chat.js` | 草稿停放上限、观察器重接、原生表情拾取、聊天与编辑门户隔离和恢复顺序。 |
| `frontend/core/composer/paint.js`、`frontend/core/composer/buttons.js`、`frontend/core/composer/readiness.js`、`frontend/core/composer/insert.js` | 安全框可见性和就绪条件、原消息预填、按钮动作、插入和取消时撤销旧记录。 |
| `frontend/core/send-startup.js`、`frontend/core/send-capture.js`、`frontend/core/send-events.js`、`frontend/core/send-gate.js`、`frontend/core/send-main.js`、`frontend/core/send-legacy.js` | 双世界入口、注入顺序约束、同次事件授权和旧扩展在翻译未就绪时的独立锁。未修改注入时序。 |
| `frontend/core/events/action.js`、`frontend/core/events/button.js`、`frontend/core/events/capture.js`、`frontend/core/events/dispatch.js`、`frontend/core/events/media.js` | 键盘、按钮、表单和纯媒体分派，主事件和放行事件的复核顺序，编辑操作不结束聊天提醒。 |
| `frontend/core/events/draft-evidence.js`、`frontend/core/events/edit.js`、`frontend/core/events/input.js`、`frontend/core/events/plain.js`、`frontend/core/events/confirm.js`、`frontend/core/events/safe-write.js`、`frontend/core/events/verification.js` | 可信输入与异步标准化差异、旧草稿重新核验、确认过期、重试、网页模型和宿主读取，含原生引用的变更与重复提交。 |
| `frontend/core/send-confirmation.js`、`frontend/core/send-policy.js`、`frontend/core/chinese-policy.js`、`frontend/core/ime.js`、`frontend/core/plain-draft.js` | 离线提示、中文直发条件、日语和粤语核验、全角标点、组合输入、换行和组合表情差异。三者均需继续通过宿主核验。 |
| `frontend/core/main/extra-events.js`、`frontend/core/main/context.js`、`frontend/core/main/readiness.js`、`frontend/core/main/fallback.js` | 附加事件拦截、手动确认仅纯文本、翻译未就绪时的锁和未知按钮兜底。 |
| `frontend/core/translate/editor.js`、`frontend/core/translate/revision.js`、`frontend/core/translation-contacts.js`、`frontend/core/translation-preferences.js` | 编辑器、地址、线程和配置代次，账号范围、旧设置回读和持久化数量限制。 |
| `frontend/core/translation-cache.js`、`frontend/core/translation-request.js`、`frontend/core/translation-pipeline.js`、`frontend/core/rail-language.js`、`frontend/core/rail-translation.js` | 缓存和请求复用、翻译结果回填条件、语言变化和会话设置同步。另核对 `frontend/core/translation-corrections.js` 开头约 43 行及 `frontend/core/rail-preferences.js` 开头约 84 行的持久化入口。 |
| `frontend/core/reply-clock.js` | `tick`、`finish`、`captureSend`、`onHide`、`onRestore`、`dispose`。旧回执绑定计时对象，复核到期、返回、页面缓存和处置恢复。 |
| `frontend/inject/signal-desktop-guard.js`、`frontend/inject/signal-desktop-guard/guard.js`、`frontend/send-guard/manifest.json`、`frontend/send-guard/wbx-input-lock.js.in`、`frontend/patch/contentscript/wbx-input-lock.js.in`、`frontend/patch/contentscript/wbx-main-send-guard.js.in` | 桌面保护注册与输入事件转发，独立扩展注入帧和文档起始时机，两处兼容入口的依赖。另核对 `frontend/patch/contentscript/bt-contact-key.js` 开头约 92 行的 WhatsApp 会话证据。 |
| `frontend/core/main/composition.js`、`frontend/core/main/chat-surface.js`、`frontend/core/main/unknown.js`、`frontend/core/main/popup.js` | 组合按键与选字后延迟事件、手机号与验证码输入排除、小窗发送标签与非聊天表单，未知编辑器和图标按钮回退。 |
| `frontend/core/composer-focus.js`、`frontend/core/composer-handoff.js`、`frontend/core/composer-placement.js` | 抢焦点时暂时设置 inert、原生焦点借还、清除旧草稿的重新读取、缩放及弹窗内坐标换算。 |
| `frontend/core/editor-write.js`、`frontend/core/write-checks.js`、`frontend/core/translate-draft.js` | `trustedReplace`、`clearSelectedDraft`、`writeEditor` 的选择边界、超时和粘贴回退，`verifyWritten` 的稳定时间与模型复核，原生翻译写入、核对和直接模式。保留既有 80/160/240 毫秒检查及早期提交证明分支。 |
| `frontend/core/translation-scheduler.js`、`frontend/core/translation-session.js`、`frontend/core/translate/invalidate.js`、`frontend/core/translate/history.js`、`frontend/core/rail-refresh.js` | 调度结束时撤销旧配置、缓存代次、回收任务和前台预留，切换后清理待处理翻译和确认，历史兼容层、语言徽章隐藏条件。未测真实通道限额。 |
| `frontend/core/translate/boot.js` | 就绪事件、页面隐藏、周期性检查、输入区及插件自身变更的筛选。 |
| `frontend/inject/signal-desktop-guard/thread.js`、`frontend/inject/signal-desktop-guard/surfaces.js`、`frontend/inject/signal-desktop-green.js` | 同名、标题图片和虚拟列表，媒体与搜索及联系人编辑分流。绿色模式不安装普通保护逻辑。 |
| `frontend/inject/signal-desktop-guard/unread.js`、`frontend/inject/signal-desktop-guard/copy.js` | 未读卡片异步返回后的行身份与过期检查，复制时完整选择和部分选择的署名差异。仅读源码，未调用剪贴板。 |
| `frontend/inject/chat-credentials.js`、`frontend/inject/wa-typing.js` | 注入范围和普通密码、一次性验证码的原生传递，WhatsApp 以原始会话 ID 续期、倒计时与输入框分别释放、页面离开时结束。 |
| `frontend/patch/contentscript/wbx-media-draft.js.in`、`frontend/patch/contentscript/bt-media-return.js`、`frontend/media/draft-target.js`、`frontend/media/attachment.js` | 抽屉清理和对象 URL、返回票据和同源窗口、WhatsApp 会话锚点、文件选择、粘贴和拖放交付前的原会话复核。交付网页附件与最终发送是两个动作。 |

## 测试、构建及独立交叉复核

| 路径 | 实际核对的实现或断言 |
| --- | --- |
| `tests/e2e/safe-composer.cjs` | 初始化和宿主读取、语言徽章与中日粤目标、写入及回退、编辑门户与预览、图片、GIF、ID 和 FileList、人工修改配文。重点核对 `openEdit`、`checkEdit`、`openMedia`、`holdCheck`。 |
| `tests/e2e/wa-send-safety.cjs`、`tests/e2e/wa-sidebar.cjs`、`tests/e2e/wa-language.cjs` | 原生编辑的直接与重试核验、引用变更、人工确认和旧偏好，空抽屉样式与正常控件。核对 `wa-language` 的同名、改名与重新加载，以及它实际调用的 `wa-sidebar`。 |
| `tests/e2e/sites-send-safety.cjs`、`tests/e2e/route-identity.cjs` | `checkSubmission` 外部表单与纯媒体、`checkSecondaryInputs` 配文与编辑、`checkBackgroundRefresh`，按平台重新导航的六路由测试。分别检查站点收到的 click、submit、编辑/配文结果和宿主核验阶段。 |
| `tests/e2e/composer-lifetime.cjs`、`tests/e2e/gv-layout.cjs`、`tests/e2e/pof-membership.cjs` | `parkedReviews` 直接观察旧输入行是否仍可达，核对 Voice 页面夹具和布局形状，POF 会员入口与聊天区域区别。 |
| `tests/e2e/signal-desktop.cjs`、`tests/e2e/inject-host.cjs` | 桌面页面初始化、纯图片与配文暂存栏、独立上下文和宿主钩子顺序。读者先检查模型和正文，钩子再替换资源。未把钩子返回值视为实际网络回执。 |
| `tests/fixtures/safe-panel.cjs`、`tests/fixtures/translation-pane.cjs`、`tests/fixtures/safe-editors.cjs` | 安全框可见性、键盘和焦点操作、语言面板初始化和合成 WhatsApp 页面前置结构。 |
| `tests/adapters.cjs`、`tests/composer-scope.cjs`、`tests/stability.cjs`、`tests/module-boundaries.cjs`、`tests/stability-registry.cjs` | 适配器契约与引用测试，选读稳定性中中文直发、代码提取和模块边界断言。函数或文本存在性检查不足以证明行为。 |
| `tools/frontend-source.cjs`、`.github/workflows/build.yml` | 适配器注入和共用源码展开、E2E 入口及分组。文件仅核对相关生成和调度部分。 |
| `tools/composer-scope.cjs`、`tools/signal-input-gate.cjs`、`tools/signal-caption.cjs`、`tools/signal-draft-evidence.cjs`、`tools/signal-web-send.cjs`、`tools/send-safety.cjs`、`installer/signal-draft-recovery.patch` | 独立复查网页桥授权、确认、编辑、GIF 和附件补丁。`beforeSend` 先消费 permit，再比较当前正文。编辑失败保留的是快照。发现长按按钮时松手误确认的同源风险和空配文会话复核缺口，交给网页桥负责人。复看 `bindSignalPress` 的按下、松手、取消和 `preview('')` 生效条件。补丁只核对本轮变更附近，未还原外部项目全貌。 |
| `frontend/crm/boot.js`、`frontend/crm/panel-state.js`、`frontend/crm/contact-directory.js`、`frontend/crm/contact-editor.js`、`frontend/crm/contact/records.js`、`frontend/crm/contact/profile.js`、`frontend/crm/contact-storage.js`、`frontend/crm/contact-session.js`、`frontend/patch/contentscript/wbx-crm.js.in` | 独立复核忙碌判断、个人草稿与行内写入、异步回执后重绘、重新载入和时钟单例。指出 compositionstart 早于 input 的间隙及其他行保存引发整表重绘的风险。核对后续增加的草稿代次和组合中延迟重绘。 |
| `frontend/runtime/messages.js` | 核对本轮变更处的异步消息快照、调用时来源和响应序列化异常传回。 |

## 未覆盖的风险点

- 附件标识只能比较网页真实公开的节点、来源、对象和选中态。画布原位重绘或网站后台替换资源且不更新任何可用标识时，无法凭 DOM 识别。相同编辑器长期保留时，弱键不会强制回收仍然有效的附件快照。
- 路径测试限定注册表已识别的会话地址。不同编号体系、无稳定 ID、非标准路由、真实分步刷新及历史偏好迁移仍需现场资料。未确认的草稿不能推断属于后续显示的联系人。
- WhatsApp 编辑识别以已捕获的布局、英文及中文控件契约为限。未知语言的歧义按钮不可按位置猜测。宿主重建、IME、DPI 和窗口缩放的合成覆盖不能保证所有真实版本。
- 未对真实账号、网络、收件人和剪贴板验证。缓存有界或特定节点已回收不能代替双运行器长测。WhatsApp 识别过的用户名称及提醒 ID 在页面生命周期内累积，未测实质内存影响。直接逐出可能破坏同名联系人保护及旧提醒返回。
