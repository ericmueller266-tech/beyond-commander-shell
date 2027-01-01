# Build 874 历史高风险回归复核 · 浏览器端

按 `tests/fixtures/regressions.tsv` 的等级字段筛选 P0 和 P1，再逐项核查 `tests/e2e/` 中触发条件及实质断言，包括本轮补入的编号。表中行号按审阅时工作树，范围只指对应场景。此表是断言审查，云端执行结果另列，未列出的现场情形没有据此验证。

## 网页会话、发送核验与媒体

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-23 | `frontend/adapters/pof-page.js` | `tests/e2e/sites-send-safety.cjs` 1370–1427 模拟五分钟后台计时器，当前安全框、切走的暂存稿及原生草稿各让定时器重排一次，返回后能读回原文。清空后仅历史消息预览允许主框架刷新。未实测长时间冻结。 |
| 794-D2、874-S5 | `frontend/adapters/pof-page.js` | `tests/e2e/sites-send-safety.cjs` 1404–1425 文件已选、清空文件后仍有画布、仅带附件 ID 的图和仅图片表情依次阻止刷新，检查文件数和零发送。未覆盖站点私有模型中无任何 DOM 线索的文件。 |
| 746-32、749-C4 | `frontend/media/attachment.js` | `tests/e2e/sites-send-safety.cjs` 1922–1968 在输入、变更、聚焦、粘贴、拖入与悬停事件内逐次使会话失效，所有交付事件须发生在有效期。跨区和已有文件时不触发 input/change，文件名分别为空或 previous.mp4。会话判定由回调模拟。 |
| 779-M2 | `frontend/media/attachment.js` | `tests/e2e/sites-send-safety.cjs` 1928–1982 站点接管但未立刻生成预览，四轮记录只能依次收到 file、paste、drop、paste 各一份 clip.mp4，并给出核对提示。未跟踪服务端上传。 |
| 769-M2 | `frontend/media/whatsapp-attachment.js` | `tests/e2e/sites-send-safety.cjs` 1878–1888 越界按钮、发送键、未知动作、切会话、歧义及旧菜单均无事件。正常路径严格为附加、照片视频、指定文件。未枚举所有本地化按钮。 |
| 761-S5 | `frontend/media/connect.js` | `tests/e2e/sites-send-safety.cjs` 1800–1820 重连、换序后选中相同账号对应索引，丢失或重名则清空且不展示结果，重新指定才发请求。账号列表由测试模拟。 |
| 749-C1 | `frontend/core/translation-contacts.js` | `tests/e2e/sites-send-safety.cjs` 1280–1310 Google Voice 跨账号复用 itemId 及 TextNow 哈希、查询、路径切换，新地址空稿默认英语，回访按路径恢复草稿与中日英设置。display 参数保留日语，未覆盖多设备同步。 |
| 761-S2 | `frontend/adapters/secondary.js` | `tests/e2e/sites-send-safety.cjs` 1257–1277 宿主终核时仅修改原图表情 alt，编辑窗零提交、保留 Edited，关闭后恢复聊天草稿。其他图形形式见独立用例。 |
| 761-S3 | `frontend/core/send-startup.js` | `tests/e2e/sites-send-safety.cjs` 1750–1771 启动期点表情一次、点编辑保存再回车，保存零次。复制保存键仍被拦，去掉文本框后无正文按钮可触发一次。未验证每种私有编辑器。 |
| 761-S4 | `frontend/adapters/recipient.js` | `tests/e2e/sites-send-safety.cjs` 1004–1032 复核阶段收件人编号切换、消失或同时改查询参数时零提交并保留 Hi。只变 display 时仅原会话收到一次。未覆盖无标识且地址不变的同名人。 |
| 769-R1、794-W4 | `frontend/adapters/draft-context.js` | `tests/e2e/sites-send-safety.cjs` 1432–1472 表单外中文引用在核验时切换再切回，保留 OK，发送历史不增。重新回车和点击分别只提交 OK 与 Another reply。未验证站点后台实际关联引用。 |
| 769-H1 | `frontend/core/composer-delivery.js` | `tests/e2e/sites-send-safety.cjs` 1475–1503 日语和粤语先等待二次确认，中文目标直发。每轮仅一次 keydown 正文，再派发按键不增加记录。翻译由模拟通道提供。 |
| 769-P1、794-G8 | `frontend/core/composer-delivery.js` | `tests/e2e/sites-send-safety.cjs` 1523–1584 挂起 80ms 稳定定时器时已可读 write 且不得 send。写入被拒、等待改稿、终核模型过期或消失时零提交且保留 Hello。核对一次空读、模型证明及正常提交次数，未测时延分布。 |
| 769-A1 | `frontend/adapters/composer/media.js` | `tests/e2e/sites-send-safety.cjs` 848–858、941–944 无配文附件在 bt-final-click 时换 ID，虽有一次空配文核验仍零提交。后续明确点击只交付一次。中间还更换文件与相册，未单独断言该 ID 的回执。 |
| 874-S3 | `frontend/adapters/media-identity.js` | `tests/e2e/sites-send-safety.cjs` 860–944 同名同时间文件替换、带 ID 选择按钮 aria-selected 和 aria-current 转移、无 ID 缩略图换选、不可编辑上传容器换文件均撤销许可。稳定时正常发送，文字或隐藏配文等歧义拒读。未断言文件字节抵达服务端。 |

## 安全输入框、WhatsApp 原生编辑及确认

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-24、749-C2 | `frontend/core/safe-composer.js` | `tests/e2e/safe-composer.cjs` 413–428 分别拆根、标签和根、单个标签、全部子节点。重挂后草稿 Reply in B 仍在，样式与安全框各一份，返回原聊天可见带表情多行稿。未模拟整页崩溃。 |
| 755-T1 | `frontend/core/translation-pipeline.js` | `tests/e2e/safe-composer.cjs` 357–369 两个邮箱占位符丢失或重复时显示失败，原文保留且原生框为空、零提交。修正后按顺序还原并发送。该段是邮箱样本，不能推广到所有 URL。 |
| 761-S1、R08、874-S8 | `frontend/adapters/whatsapp/edit-watch.js` | `tests/e2e/safe-composer.cjs` 1703–1747 watchEdit 用 editPreviewKey 绑定原消息。终核时改原文、图片 alt、精灵、编号、段落、空段、撤回或移除，要求无保存无发送，保留修订和后台旧稿。仅改变包装或时间标签仍保存。未覆盖实际服务端编辑冲突。 |
| 779-S1 | `frontend/core/editor-write.js` | `tests/e2e/safe-composer.cjs` 154–189 回车和按钮两路拦下粘贴，超时后零写入零提交并有未发提示。显式放开后仅有原生正文，再次回车只发一次。异步由测试回调控制。 |
| 794-W2 | `frontend/core/composer-input.js` | `tests/e2e/safe-composer.cjs` 961–975 按住翻译时放开回执，控件坐标几乎不变，松手后 Ready 可见且未提交，另点才发。未测试真实触屏。 |
| 794-W5 | `src/Core/Core.EditorReader.cs` | `tests/e2e/safe-composer.cjs` 141–152 先检查残留图片表情，再发 Just this，注册读取器至少调用两次。调用次数本身不能证明每次返回不同数据。 |
| 874-S9 | `frontend/core/send-policy.js` | `tests/e2e/safe-composer.cjs` 679–694 已选中文的旧会话失去编号后，中文稿保留且原生框为空、零发送。重新识别后恢复英语且能发。两人始终无 ID 且同名未由此区分。 |
| 874-S10 | `frontend/core/composer/insert.js` | `tests/e2e/safe-composer.cjs` 62–107 refresh 配合 composer/draft-ui.js 在切语言时撤销旧许可。未改译文还原原稿，修订、IME 预编辑与提交、切走暂存稿保留，原生框和提交均为空。新翻译触发一次。未穷举所有设置组合。 |
| 874-S11 | `frontend/core/composer-input.js` | `tests/e2e/safe-composer.cjs` 123–138 同位置按住确认，Ctrl+Z 恢复 Hello，再松手无核验增量、无发送、原生框为空，重新回车可发。未测试系统级撤销菜单。 |
| 746-25、749-C3 | `frontend/adapters/media-identity.js` | `tests/e2e/wa-send-safety.cjs` 352–381 逐个改视频 source、附件 ID、缩略图选择或 srcset，点发送后保留原配文且无提交。稳定后提交一次英文。未检测地址相同而服务器字节变化。 |
| 746-35 | `frontend/core/editor-write.js` | `tests/e2e/wa-send-safety.cjs` 72–87 令全选失效或焦点转移，检查选择次数、删除次数为零、其他框未得按键且稿件未变。重试成功可再次回车。未覆盖系统切窗口。 |
| 874-S1 | `frontend/core/events/capture.js` | `tests/e2e/wa-send-safety.cjs` 439–454 原生保存按下后返回译文，松手等待 950ms 无提交，目标框保留译文，再点只确认一次。未覆盖更长的异步回调。 |
| 874-S2 | `frontend/adapters/draft-context.js` | `tests/e2e/wa-send-safety.cjs` 457–496 引用图片仅改 alt，首次核验和重试核验各走对应次数且均不提交。后续重试成功对照属于切收件人用例，未单独确认新表情。 |

## 客户资料、导入恢复和联系人归属

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-33 | `frontend/patch/background/bt-data.js` | `tests/e2e/crm-store.cjs` 151–227 模拟设置配额失败，整份本地快照不变。成功时仅一次写入且保留原密钥和恢复点。撤销失败保留导入值，重试恢复原表并移除新设置。未模拟磁盘掉电。 |
| 749-R1 | `frontend/patch/background/bt-data.js` | `tests/e2e/crm-store.cjs` 178–189 只有时间、缺设置、空客户、坏跟进或设置数组的撤销点均返回失败，比较全量快照且零写入。未模拟后台进程中断。 |
| 755-D1、761-D03 | `frontend/storage/contacts.js` | `tests/e2e/crm-store.cjs` 53–79 mergeRecords 两次导入后同号异文均在，同文不重复，已占用副本 ID 保留，四条 ID 各异。合并后恢复不重复，新增旧版本增至五条。内存模拟存储。 |
| 755-D2 | `frontend/storage/contacts.js` | `tests/e2e/crm-store.cjs` 80–117 损坏客户、回收站、重复跟进及异常同步结构触发拒绝，比较每轮操作前后的完整数据。未模拟并发写入。 |
| 761-D07 | `frontend/patch/background/bt-data.js` | `tests/e2e/crm-store.cjs` 228–253 宿主模拟在撤销后、回执前写入新版恢复点 777 和韩语设置。核对传入版本及同批移除键，两项新数据仍在。没有真实进程竞争。 |
| 749-R2 | `frontend/patch/beyond-shell-v2/data.js` | `tests/e2e/crm-import.cjs` 33–63 分别暂停首份文件读取和解锁，第二份可预览后释放第一份。提交列表只能是最后选择的客户。未覆盖同名文件连续修改。 |
| 761-D08 | `frontend/patch/beyond-shell-v2/data.js` | `tests/e2e/crm-import.cjs` 115–121 坏客户表有错误提示并禁用导出，取消客户选项后允许导出。只核按钮状态，未检查此分支实际文件。 |
| 769-D3 | `frontend/patch/beyond-shell-v2/data.js` | `tests/e2e/crm-import.cjs` 64–93 暂停快照后重新勾选 CRM、改变密码。明文和加密包均不含 CRM，密钥标志与初始选项一致，加密包用原密码可读。截取 Blob，未落盘。 |
| 779-D7 | `frontend/patch/beyond-shell-v2/bt-pack.js` | `tests/e2e/crm-import.cjs` 96–114 转义后重复字段禁止预览且零提交，坏编码同样阻止，重选有效包只提交一次。整表和单客户重复键由 crm-review.cjs 178–201 补测，非本文件独自覆盖。 |
| 755-D3 | `src/Core/Core.D2_Crm.cs` | `tests/e2e/crm-no-loss.cjs` 446–455 宿主读表脚本区分缺失、明确空表及异常 null，签名不同且 null 保留。未断言多设备同步服务行为。 |
| 761-D01 | `frontend/crm/contact-storage.js` | `tests/e2e/crm-no-loss.cjs` 176–189 另一页在本页写入前提交，本页报保存冲突、保留输入且对方记录恰一条。重试后两条各一份。模拟共享存储。 |
| 761-D02 | `frontend/crm/contact-import.js` | `tests/e2e/crm-no-loss.cjs` 385–390 整表合并或替换混入坏跟进、坏客户或重复 ID 时提示失败，整表保持原样。未穷举所有字段类型。 |
| 761-D04 | `frontend/crm/contact-transfer.js` | `tests/e2e/crm-no-loss.cjs` 476–484 单人导入补城市和备注，保留 Bob 和 imported 跟进编号。坏记录附带字段也不能部分写入。未覆盖旧格式全体变体。 |
| R01 | `frontend/crm/contact-import.js` | `tests/e2e/crm-no-loss.cjs` 421–432 旧宿主和版本化宿主在备份后插入外页跟进，覆盖须报变化，保留最新表、唯一记录与原恢复点。没有跨机器同步。 |
| 769-D5 | `frontend/crm/contact-session.js` | `tests/e2e/crm-no-loss.cjs` 492–502 另一页改跟进后本页只保存职业，远端跟进仍在。再保存旧行不覆盖远端，本地修改保留在文本框。未覆盖所有字段同时冲突。 |
| 779-D13 | `frontend/patch/beyond-shell-v2/bt-pack.js` | `tests/e2e/crm-no-loss.cjs` 378–384、470–480 整表两个模式均拒坏字节，表及覆盖恢复点不动，单人导入拒绝后重选有效文件可用。包级见 crm-import.cjs 101–113，单人分支没有单独断言恢复点。 |
| 874-C1 | `frontend/crm/contact-editor.js` | `tests/e2e/crm-no-loss.cjs` 221–233 等待旧保存时重建并输入新稿，回执到达后按钮可用、已保存项恰一条，再重建仍读到新草稿。未验证进程退出后重启。 |
| 769-D2 | `frontend/crm/contact/timezone.js` | `tests/e2e/crm-city.cjs` 47–61 查询休斯敦后改 Tokyo 再放回执，界面无旧时区和城市信息，保存后 Tokyo 仍无旧时区，重查休斯敦可展示。服务模拟。 |
| 779-D6 | `frontend/crm/contact-directory.js` | `tests/e2e/crm-review.cjs` 79–175 注入与兼容入口中，列表过期时合并删除均不得动表。重开核对后可操作，未保存行阻止合并恢复，切人后拒绝给新联系人恢复。未实测云端冲突。 |
| 794-C1 | `frontend/crm/contact-identity.js` | `tests/e2e/crm-identity.cjs` 16–30 同名无可用编号时不渲染客户资料输入框，仍能查看列表，取得手机号后显示对应备注。未验证所有同名来源。 |
| 794-C2、794-C3 | `frontend/crm/contact-identity.js` | `tests/e2e/crm-identity.cjs` 44–79 标题与历史号码冲突、多号码或旧号码混入新私密编号时解除绑定，不产生两条错误别名，移除冲突后恢复原备注。只模拟选定的 DOM 次序。 |
| 794-C4 | `frontend/crm/contact-identity.js` | `tests/e2e/wa-bare-ids.cjs` 74–85 暂停首个别名写入，第二页先写，释放后第一条重试。既有映射和两个新映射均精确保留。没有同一别名竞争覆盖的断言。 |

## Signal 网页桥和桌面入口

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 749-S5 | `tools/assets/signal-translation-panels.css` | `tests/e2e/signal-translation-panels.cjs` 322–348 三档宽度 1280、760、390 及明暗主题下，联系人标题有宽度且不溢出，账号标记不越过侧栏。折叠键 22×72 并贴右居中。只测固定长度联系人。 |
| R09、R10 | `installer/signal-draft-recovery.patch` | `tests/e2e/signal-translation-panels.cjs` 853–890 读文件中进入编辑，读取完成后附件不进入编辑区，再选附件被拒，退出后原文件可见。读文件时回车及点击都不增加请求，完成后只发一次配文，核对账号、文件名和字节。未测真实传输。 |
| 761-S7 | `installer/signal-draft-recovery.patch` | `tests/e2e/signal-translation.mjs` 577–608 模拟请求失败和后续新附件、改正文、切会话、换引用及迟到文件。保留 viewOnce，新旧分开，恢复不会再发或停止计时。未测大量失败待恢复项占用。 |
| 761-S8 | `installer/signal-draft-recovery.patch` | `tests/e2e/signal-translation.mjs` 632–659 HTTP、网络、空文件、超限、未就绪、语音、编码失败均不增加转发次数且报一次错。正常检查文件名、类型和字节及中文拦截。模拟资源读取与队列。 |
| 769-N1 | `frontend/core/productivity-tools.js` | `tests/e2e/signal-translation.mjs` 100–113 translationChecks 逐例核对金额、年份、时间、汉字数词及重复次数是否出现数字提示。未校验完整译义或所有数字格式。 |
| 769-T2 | `installer/signal-translation-accuracy.patch` | `tests/e2e/signal-translation.mjs` 17–33 在第一个微任务前取消 Hy-MT，要求 AbortError 且零请求，后续请求在两秒取消前完成且仅一次。未覆盖真实模型运行中取消。 |
| 769-S7 | `frontend/adapters/composer/media.js` | `tests/e2e/signal-desktop.cjs` 279–315 桌面无缩略图文件窗，空选择及普通 Import 免核验。第一次发文件在宿主核验中换件，零新增提交。再点核验第二次只收 second.txt。未测试系统文件对话框。 |
| 874-B1 | `tools/signal-web-send.cjs` | `tests/e2e/signal-translation.mjs` 733–754、785–788 第一次编辑回执前改回原文，保留 Original 和 m1。两个请求同一编辑路径且按顺序取值，最后恢复停放稿。另见 signal-translation-panels.cjs 915–929 对照新消息请求数。未测真实服务器。 |
| 874-B2 | `tools/signal-web-send.cjs` | `tests/e2e/signal-translation-panels.cjs` 945–967 编码前回车及点击均不得发送，完成后只送一张有数据且不同于原图的图片。另见 signal-translation.mjs 756–790，停放或切人时仅更新原件并释放旧预览。未逐像素核对编码结果。 |
| 874-B3、874-B4 | `tools/signal-input-gate.cjs` | `tests/e2e/signal-translation.mjs` 707–731、785–790 编辑中 protectCaption 拒绝有无说明两种 GIF。编辑许可不可重放，忙时不可用，解除后可重试，改目标被拒。配文实现见 tools/signal-caption.cjs，实际模拟离线后重试在 signal-translation-panels.cjs 905–943。 |
| 874-B5 | `tools/signal-draft-evidence.cjs` | `tests/e2e/signal-translation-panels.cjs` 596–635 正文及配文在指针按住期间返回译文，仍悬停原按钮，松手确认列表不变，新点击各增加一次。绑定实际控件和模拟回调，未覆盖触摸设备。 |
| 874-B6 | `tools/signal-caption.cjs` | `tests/e2e/signal-translation.mjs` 165–205 VM 内弹出无配文预览后更改引用，许可为 false，相同引用为 true。未从真实账号收取动图。 |

## 启动、布局、共享和录音

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-73 | `frontend/workspace/sidebar-groups.js` | `tests/e2e/host-loading.cjs` 152–158 将 cmd:collapsed 设为对象后重载，无页面异常且环境列表两行。该输入仍是合法 JSON，不能证明任意截断内容都能恢复。 |
| 749-R4 | `frontend/adapters/whatsapp/sidebar.js` | `tests/e2e/wa-login-guard.cjs` 137–158 左、中抽屉的资料框宽度非零，关于和搜索的中文回车均可通过且无保护提示，相邻聊天中的中文回车受阻。未操作实际搜索服务。 |
| 779-S3、779-S4 | `frontend/core/send-startup.js` | `tests/e2e/startup-forms.cjs` 11–94 分宿主早期入口和 frontend/send-guard/wbx-input-lock.js.in，独立登录可提交且搜索可用。显示及隐藏登录时回车、点击和 requestSubmit 合计四组零发送。加载完整保护后保留原稿，只允许新写的 Ready again 经宿主核验提交一次。仅模拟 POF。 |
| 769-G1 | `frontend/adapters/google-voice/attachments.js` | `tests/e2e/gv-layout.cjs` 248–263 终核时加入图片，纯正文提交总数不变，保留 Plain approved。再次点击只增加一次，核对文字及 late 附件 ID。未验证真实 MMS。 |
| 769-G2、769-G3 | `frontend/adapters/google-voice/attachments.js` | `tests/e2e/gv-layout.cjs` 267–291 纯附件核验中另加未加载图片、占位框内隐藏图片，各次提交总数仍为六。明确删除两种新占位，未模拟服务器后续完成。 |
| 769-D1 | `frontend/core/composer/switch-chat.js` | `tests/e2e/gv-layout.cjs` 319–345 第一条等 write 时输入第二条，拒绝写入再加图并拒绝核验，切换仍有 First 和 Second。成功重试只发 Second 加 retry 图，First 保留。未验证跨重启恢复。 |
| 769-Z1 | `frontend/core/composer-placement.js` | `tests/e2e/composer-render.cjs` 352–372 页面 zoom 1.25、1.5、0.8 和 1，安全框、绿盾、发送控件与原生矩形误差小于一像素，多行正文不掉且无提交。CSS 缩放不能代表 Windows 多屏 DPI。 |
| 779-D2 | `frontend/core/reply-import.js` | `tests/e2e/replies-import.cjs` 72–128 网页和 Signal 桥读取中更新共享库，比较写入基线和两类合并结果，坏 JSON 不写，慢读被新选择替代后只增加一次写入。未测试实际文件共享服务。 |
| 761-T2 | `frontend/core/rail-listen.js` | `tests/e2e/listen-pane.cjs` 166–187 消息通道优先，关闭后用输入通道，双关或中文无需请求。本机失败先等同意，重试只切微软。核对模拟目的地主机，未录制真实音频。 |
| 779-V1 | `frontend/core/rail-listen.js` | `tests/e2e/listen-ownership.cjs` 36–81 录音页、其他页、晚打开页仅一次自动请求。其他页可手动重试。切通道或切会话后旧录音不自动提交，手动重试核对正文和通道。未模拟设备音频故障。 |

## 工作台、生命周期与独立回复入口

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 779-W8 | `frontend/background/watchdog.js` | `tests/e2e/badoo.cjs` 31–59 非聊天入口可提交且无译文，无关域名不出现就绪事件，地区子域带端口可就绪。缺 MAIN 时出现一个提示，恢复脚本后移除。未直接核对所有协议及每一条无关路径上的提示数。 |
| 779-H1 | `frontend/home/icons.js` | `tests/e2e/signal-entry.cjs` 141、181–182 自定义入口显示本地 EX，记录到的外域 .test 请求数为零。只匹配包含测试域名的 URL，未模拟所有图标服务实现。 |
| 779-H2 | `frontend/home/links.js` | `tests/e2e/signal-entry.cjs` 142–182 本地存储和模拟扩展存储两路用第二页写入新项，旧页第一次删除只能提示更新，再次删除后仅保留新项。未模拟进程中断。 |
| 779-K3、779-K4 | `src/Host/Bridge.cs` | `tests/e2e/retired-pet.cjs` 13–26 已移除功能，现行验证扫描入口、密钥模块、Core、构建的 UI 与注入包，对模型或账号访问、生成、反复动作和输入上报相关名称做负断言。仅覆盖列入扫描的文件和标记，无法证明所有运行时行为。 |
| 794-M1 | `frontend/core/composer/paint.js` | `tests/e2e/composer-lifetime.cjs` 425–443 拆掉 footer 并刷新布局后原编辑器计数降为零，插回后可点击、计数恢复且无提交。该段没有检查先前填写的草稿值。 |
| 794-M7 | `frontend/core/composer/insert.js` | `tests/e2e/composer-lifetime.cjs` 579–628 Esc 和关闭按钮返回工具焦点，三次关闭后内容节点清空。填入正常追加并聚焦。另有弹窗时拒绝、提示且原稿不变。未模拟 OS 层弹窗。 |
| 794-M3 | `frontend/runtime/bridge.js` | `tests/e2e/runtime-queue.cjs` 15–56 网页和桌面各安排 32 个超时写入和 16 个中止请求，重连队列中两类均为零。有效请求有序、发出后取消忽略迟到回执、新请求可用。无法撤回已进入宿主处理的写入。 |
| 794-M4 | `frontend/inject/signal-desktop-guard.js` | `tests/e2e/runtime-queue.cjs` 110–137 40 个已拆 footer 经垃圾回收后弱引用存活数为零。保留目标仍可通知一次，退出守护后计数不增。显式回收不代表自然回收延迟。 |
| 794-W1 | `frontend/adapters/whatsapp/viewer.js` | `tests/e2e/media-viewer.cjs` 41–90 六种查看器下切图后阅读次数为二，安全框容器前后不可见、原生框空、零发送。关闭恢复原稿，再回车只发一次。这里测容器可见性，未单独量绿盾绘制。 |
| 794-P3 | `frontend/core/translation-render.js` | `tests/e2e/sites-bubbles.cjs` 120–145 Snapchat 150 行关闭翻译，复用第一行从单字汉字改为 OK 再改中文，警告出现、消失、再出现，非本机请求为零。未检测其他平台虚拟列表。 |
| 874-S4 | `frontend/adapters/messages.js` | `tests/e2e/route-identity.cjs` 10–61 Messenger、Facebook、Instagram、Badoo、POF 和 Snapchat 复用旧 DOM 编号。两条地址往返保持独立草稿与语言，展示参数、页签和尾斜线不干扰，站点零提交。该测试没有主动发消息。 |
| 874-S12 | `frontend/core/smart-reply.js` | `tests/e2e/sites-bubbles.cjs` 47–92、102–103 联查 provider-request.js 对回复通道的限制。模拟 DeepSeek 和自定义 AI 各返回三项。点击内转入本机通道后外部请求清单为空，无建议和提交。另测相同内容换消息编号后不能填入。无真实网络。 |
| 874-S14 | `frontend/core/rail-replies.js` | `tests/e2e/held-reply.cjs` 9–69 Messenger 鼠标和空格按住后切聊天，松手必须零核验、零提交、两输入框空。重新触发有 verifyDraft 且仅一条指定英文。关联 frontend/core/translate/quick-replies.js，未覆盖触屏或辅助技术激活。 |
| 874-T2 | `frontend/core/translation-scheduler.js` | `tests/e2e/prompt-budget.cjs` 34–67 含短地址的 12000 字符提示词保存成功，连续两次展开失败均保留中文、无网络和提交。改短后单次调用得到新译文。未实测 AI 服务吞吐。 |
