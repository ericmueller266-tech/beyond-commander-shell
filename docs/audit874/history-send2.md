# Build 874 历史 P2、P3 和其他标注回归复核 · 浏览器端

按 `tests/fixtures/regressions.tsv` 的等级字段筛选 P2、P3、重点复查和回归，再逐项核查 `tests/e2e/` 中触发条件及实质断言，包括本轮补入的编号。表中行号按审阅时工作树，范围只指对应场景。此表是断言审查，云端执行结果另列，未列出的现场情形没有据此验证。

## 客户面板与存储

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-19 | `frontend/crm/contact/timezone.js` | `tests/e2e/crm-city.cjs` 46–53 查询中把城市改为 Tokyo，旧结果不得写时区，按钮恢复且隐藏休斯敦旧结果。 |
| 761-D11 | `frontend/crm/contact-rows.js` | `tests/e2e/crm-city.cjs` 89–94 调用 __btCustomerStamp 必须得到 12:00，JSON.stringify 探针不见客户表序列化。未限定其余计算开销。 |
| 761-D10 | `frontend/crm/contact-model.js` | `tests/e2e/crm-no-loss.cjs` 459–464 normalizeRecord 遇缺编号、缺时间和内容带空格的旧记录，保存编辑后存储中只余一条新内容。 |
| 761-M01 | `frontend/storage/contacts.js` | `tests/e2e/crm-store.cjs` 26–32 合并保留本名、补录差异至备注、两条跟进均在，旧键移除并入回收站。VM 路径覆盖扩展存储层。 |
| 874-C2 | `frontend/crm/panel-state.js` | `tests/e2e/crm-no-loss.cjs` 344–349 阻塞首次打开再重建，clockProbe 开启后活跃数为一，关闭为零。统计客户秒钟，不代表所有计时任务。 |
| 874-C3 | `frontend/crm/contact/records.js` | `tests/e2e/crm-no-loss.cjs` 297–303 重开面板后 writeRecord 的旧回执必须同步当前时间线与存储。修改出现一次，删除归零。 |
| 874-C4 | `frontend/crm/contact/records.js` | `tests/e2e/crm-no-loss.cjs` 255–262 另一行回执到达时 renderRecords 保留正在组合的编辑框，同一节点保持连接、焦点，随后提交中文选字。 |
| 874-T1 | `frontend/runtime/messages.js` | `tests/e2e/runtime-queue.cjs` 57–84 调用及回传循环引用均因序列化失败而拒绝，排队两次调用保留各自载荷 1、2 和初始 URL。 |
| 874-T3 | `frontend/core/reply-import.js` | `tests/e2e/replies-import.cjs` 156–163 网页与 Signal 桥各恢复 131 条，第三次写入须完整等于 library，追加 8000 字后提示超限。 |

## 历史扫描、补丁入口与兼容场景

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-27 | `frontend/core/translation-scan.js` | `tests/e2e/history-scan-benchmark.cjs` 33–38 genericTexts 排除面板和自有节点，按钮随参数切换，容器有直属文字时只返回容器。 |
| 755-F1 | `frontend/core/translation-scan.js` | `tests/e2e/history-scan-benchmark.cjs` 89–105 分段正文合为单行，独立块仍独立，同时采新旧耗时。没有限制实测毫秒。 |
| 761-F1 | `frontend/core/translation-scan.js` | `tests/e2e/history-scan-benchmark.cjs` 108–128 按 100、1000、5000 行比较前后函数，逐项核 DOM 身份和顺序。记录各次及中位数，没有性能门禁。 |
| 779-L4 | `frontend/core/translation-scan.js` | `tests/e2e/history-scan-benchmark.cjs` 47–76 行节点增删和内容变更后，对照旧函数逐个核长度与引用一致。两个实现共有的问题无法仅靠相等排除。 |
| 794-P2 | `frontend/adapters/pof.js` | `tests/e2e/pof-membership.cjs` 76–83 pofTexts 稳定长列表再次枚举实时子项为零，阈值计数读取至多 20 次。核显示、文字和直属行变化。 |
| 746-38 | `frontend/workspace/settings.js` | `tests/e2e/bundle-references.cjs` 无专属定位。构建脚本仅核未解析标识符和 include 展开，旧管理项仍绑定合法函数时也能通过。缺少指定旧入口的行为断言。 |
| 761-C1 | `frontend/core/send-startup.js` | `tests/e2e/bundle-references.cjs` 无专属定位。整体构建静态引用检查无法证明启动锁数量与时机。另见 tests/patch-inject.cjs 的早期锁唯一性检查。 |
| 746-75 | `frontend/workspace/settings.js` | `tests/e2e/retired-diagnostics.cjs` 44–49 恢复旧状态后诊断包入口仍在，旧排查标题不得出现，已调用的模拟 API 中不得有 aiScan 或 health。 |
| 779-C1 | `frontend/core/rail-shell.js` | `tests/e2e/recovery-copy.cjs` 39–84 Messenger、POF、Badoo、Telegram K 和 A 五条路径复制拒绝后重试，模拟接口均只写一次。 |
| UX17 | `frontend/core/rail-menu.js` | `tests/e2e/google-mini.cjs` 33–38 toggleGoogle 保持翻译栏独立，开关两次宿主数据均为空对象，不得额外创建谷歌页。 |
| UX23 | `frontend/core/composer-placement.js` | `tests/e2e/gv-layout.cjs` 184–189 通过活动 #bt-safe-composer 定位后核输入框确有焦点。此处显式点击，连续操作见 775-GV。 |
| 775-GV | `frontend/adapters/google-voice.js` | `tests/e2e/gv-layout.cjs` 248–294、319–346、379–386 检查相邻附件的自然回车、顺序和身份变化后的重新确认，最后仅发送 replacement 和 b。 |

## 工作台、设置和旧入口

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-28 | `frontend/home/links.js` | `tests/e2e/signal-entry.cjs` 74–81 格式损坏的快捷链接不被覆盖，禁添加，混合数据只显示合法链接。 |
| 746-29 | `frontend/home/links.js` | `tests/e2e/signal-entry.cjs` 82–99 到 60 条后删一条，将下一次 setItem 模拟为失败，保留 59 条和新输入，解除失败再提交。 |
| 746-30 | `frontend/home/signal.js` | `tests/e2e/signal-entry.cjs` 约 140 行 Esc 后监听数回到初值。只证明已探测的监听收回。 |
| 746-34 | `frontend/patch/beyond-shell-v2/data.js` | `tests/e2e/signal-entry.cjs` 39–47 模拟导入完成后概览读取失败，提示分开显示，核有无暂存时的实际导入字段并恢复文件输入。 |
| 746-63 | `frontend/patch/home.css` | `tests/e2e/signal-entry.cjs` 126–138 对深浅模式采样菜单背景和粗体字颜色，加权色差大于 0.5。未按完整无障碍规范量测。 |
| 779-H3 | `frontend/patch/home.css` | `tests/e2e/signal-entry.cjs` 119–125 切换减动偏好，卡片、Signal 菜单和箭头三类过渡或动画时长先后均应对应偏好。 |
| 746-49 | `frontend/workspace/nav-clock.js` | `tests/e2e/nav-clock.cjs` 159–171 账号已选中但顶栏尚未更新时显示本机时间，切回恢复纽约。含同分钟百次刷新格式化开销上限。 |
| 746-50 | `frontend/workspace/api-keys.js` | `tests/e2e/host-loading.cjs` 426–433 aiKeyEditor 的旧操作报错不允许覆盖“保留当前操作”弹窗标题。已退役的体检功能由其他用例检查。 |
| 746-65 | `frontend/workspace/settings.js` | `tests/e2e/host-loading.cjs` 无专属定位。该文件多项交互仅验证现有入口，不能穷举已废弃工作台操作。有关旧体检入口的专测见 746-75。 |
| 746-74 | `frontend/workspace/scope.js` | `tests/e2e/host-loading.cjs` 225–239 恢复中账号的列表与卡片均送往 openWs。scopeSectors 的未分组 Signal 桌面账号在罗盘出现，分组和未分组并存时分别显示并核未读。 |
| 746-77 | `frontend/workspace/render-rest.js` | `tests/e2e/host-loading.cjs` 140–146 顶栏两次推送应分别显示比特浏览器编号 12 和 34。 |
| 746-78 | `frontend/workspace/styles/glass/dashboard.css` | `tests/e2e/host-loading.cjs` 147–149 正常 g-spin2 运转，流畅、兼容时去动画，静止或浏览时暂停。未核 GPU 实际占用。 |
| 746-83 | `frontend/workspace/lock.js` | `tests/e2e/host-loading.cjs` 487–503 首次待处理 PIN 失败应显示非空错误，可再次点击并接受成功回执。 |
| 746-84 | `frontend/workspace/lock.js` | `tests/e2e/host-loading.cjs` 462–483 锁与 aiKeyEditor 两类重复保存都只出现一条挂起调用，后续弹窗保持打开。AI 路径在 frontend/workspace/api-keys.js。 |
| 746-85 | `frontend/workspace/context-menu.js` | `tests/e2e/host-loading.cjs` 455–461 连续回退到网页菜单，旧菜单取消，当前仅一个监听，选择新项后监听为零。 |
| 749-H9 | `frontend/workspace/state.js` | `tests/e2e/host-loading.cjs` 331–338 新窗口已显示后注入旧 layoutEpoch 的回执，列表零重绘、当前标签仍为 2，加载层消失。 |
| 779-H4 | `frontend/workspace/styles/glass/launch.css` | `tests/e2e/host-loading.cjs` 46–53 减动下标题、状态和进度均可见，加载页移除后等待区域显示。未测原生启动画面。 |
| R05 | `frontend/workspace/workspace-menu.js` | `tests/e2e/green-mode.cjs` 37–74 按各类型核释放与取消，收回时保留独立绿色设置，旧 tabId 消息不回退，选择仅指向新标签。窗口回推为模拟。 |
| 779-W1 | `frontend/ui/menu.js` | `tests/e2e/native-download.cjs` 69–113 两页各下载一次无扩展名文件，删除后按钮继续计数，菜单中仅完成项可选，按下期间刷新、取消均核回调。未执行系统默认打开。 |

## 更新、个性化和翻译设置

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-57、769-U2 | `frontend/workspace/theme-storage.js` | `tests/e2e/personalization.cjs` 132–139、181–189 旧形象设置存在时预览、导入、重载未出现桌宠入口或触发模拟退役 API。 |
| 746-58 | `frontend/workspace/theme-storage.js` | `tests/e2e/personalization.cjs` 181–188 normalize 和 persist 路径保留本地姓名、旧图和皮肤，不引入主题的旧资产。 |
| 769-U1 | `frontend/workspace/theme-import.js` | `tests/e2e/personalization.cjs` 113–128 恢复图标失败显示警告，保持上次成功预览，旧读取不能覆盖，允许重试。只模拟宿主图标接口。 |
| 874-U2 | `frontend/workspace/wall-row.js` | `tests/e2e/personalization.cjs` 88–94 wallpaperRow 保存前故意延迟旧解码。较新的图片和恢复默认结果均须保持。 |
| 749-R3 | `frontend/workspace/wall-storage.js` | `tests/e2e/video-wallpaper.cjs` 166–182 预览另一视频后取消，IndexedDB 只含原文件键。未量测浏览器文件系统回收时间。 |
| 746-76、761-U1 | `frontend/workspace/translation-settings.js` | `tests/e2e/settings-layout.cjs` 118–120、263–267 中文必须明示允许原稿，粤语选项恰好一个且所有值唯一。只测设置文案，发送保护见 UX14。 |
| 746-86 | `frontend/workspace/updates.js` | `tests/e2e/settings-layout.cjs` 299–306 进入外观后模拟验证与完成，不能在隐藏的设置页挂确认框，当前导航仍可见。 |
| 749-R6 | `frontend/workspace/updates.js` | `tests/e2e/settings-layout.cjs` 168–175 模拟同一版本安装失败后迟到的启动检查，错误和重试入口仍可见。 |
| 874-U1 | `frontend/workspace/updates.js` | `tests/e2e/settings-layout.cjs` 182–223 新请求发现 512 后延迟返回的 511 安装包不能覆盖新提示，同时保留已有活动下载。覆盖前端状态，未运行安装器。 |

## 跨平台发送、资源与布局

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-87 | `frontend/core/composer-placement.js` | `tests/e2e/multi-page.cjs` 129–144 历史列表插入 700 行后，等待安全框可见、可点且中心落在原生编辑区域内。主动等待布局，不单独证明重排同帧按键不丢。 |
| 779-P1 | `frontend/core/send-gate.js` | `tests/e2e/multi-page.cjs` 241–278、303–325 五轮跨页选择，每页记录恰好一个携带本页最终审稿的 click。压测模式采输入、交接、滚动、发送分布，未测远程送达。 |
| UX10 | `frontend/core/events/media.js` | `tests/e2e/sites-send-safety.cjs` 1196–1202 配文模型仍有旧稿时纯图零提交，清空后一次空配文，主窗口草稿完整。 |
| UX12 | `frontend/core/composer-review.js` | `tests/e2e/telegram.cjs` 78–120 Telegram K、A 真实 ProseMirror 视图内翻译残留、空结果、网络和超时保留原稿。宿主校验期恢复旧稿不得提交，下一条新英文只提交一次。 |
| UX13 | `frontend/core/send-startup.js` | `tests/e2e/sites-send-safety.cjs` 1750–1773 只有启动锁时检查搜索和纯按钮弹窗操作独立，移除弹窗编辑区后按钮保存一次。 |
| 874-S13 | `src/Core/Core.DraftVerification.cs` | `tests/e2e/sites-send-safety.cjs` 913–929 共用 ReadSendEditor 的 uploadOnly 仅接受不可编辑的纯文件按钮。正文、value、隐藏配文、嵌套编辑器或 textbox 角色均返回 unavailable。 |
| UX15、775-UI | `frontend/core/composer-placement.js` | `tests/e2e/composer-render.cjs` 331–338、352–373 核单行、多行和长文滚动，盾牌不侵占正文，四档 CSS 缩放下发送框中心及尺寸误差小于 1px，原生稿和发送记录空。 |
| 779-F1 | `frontend/core/safe-composer-ui.js` | `tests/e2e/composer-render.cjs` 138–144 字库失败后的下一条表情输入仍在，安全框和按钮可用，加载只请求一次，无原生写入或提交。 |
| 794-P1 | `frontend/core/composer/buttons.js` | `tests/e2e/composer-render.cjs` 249–255 稳定重绘后外层样式和可见性变化为零，状态节点提示可清除和复用，监测属性写入为零。 |
| 779-M1 | `frontend/core/translation-render.js` | `tests/e2e/composer-lifetime.cjs` 351–386 原文移除后清除孤立译文，局部移动不重译，重新挂回只保留一行。模拟背景可见状态，未依赖真实后台节流。 |
| 794-M6 | `frontend/core/productivity-tools.js` | `tests/e2e/composer-lifetime.cjs` 579–607 重开可见术语，三种退出后列表子节点均为零，填入快捷回复仅向原稿追加一次。未断言所有 JS 引用回收。 |
| 874-S6 | `frontend/core/composer-review.js` | `tests/e2e/composer-lifetime.cjs` 513–552 配文审核用 captureAttachmentReview 的弱键保存。同页多次换聊天后旧行存活数为零，附件改变再次确认不发送，保留原稿。 |
| 769-U5 | `frontend/core/rail-listen.js` | `tests/e2e/listen-pane.cjs` 142–149 模拟复制被拒，出现复制失败提示，前后 textarea 数不增加。 |
| 779-L3 | `frontend/core/rail-translation.js` | `tests/e2e/listen-pane.cjs` 39–46 工具栏就绪而设置未展开时 #ct-bar 数为零。未直接断言隐藏数据对象数。 |

## WhatsApp 与共享输入框

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-26 | `frontend/adapters/whatsapp/sidebar.js` | `tests/e2e/wa-language.cjs` 280–286 侧栏重挂宽度 350，拖后 390，边界样式只有一份。该定位未核独立时区，顶栏按账号隔离另见 746-49。 |
| 746-69 | `frontend/core/translation-design.js` | `tests/e2e/wa-bubble-style.cjs` 74–80 气泡着色重载保留，切联系人恢复各自颜色，渲染和重载时无 pageerror。 |
| 749-C6 | `frontend/adapters/whatsapp/sidebar.js` | `tests/e2e/wa-language.cjs` 290–296 拖动中删除把手再松开，body 的 userSelect 和 cursor 恢复原来的 text 和 auto。 |
| 749-R7 | `frontend/core/translation-backoff.js` | `tests/e2e/wa-language.cjs` 147–153 触发快捷键而非读取隐藏预览，必须显示 OpenAI HTTP 429 和 60 秒提示，编辑器保留原中文。 |
| 769-U4 | `frontend/core/rail-translation.js` | `tests/e2e/wa-language.cjs` 96–102 两个聊天以不同发送模式往返，核实际选项、帮助文字和快捷键编辑器可见状态。 |
| 779-U1 | `frontend/adapters/whatsapp/sidebar.js` | `tests/e2e/wa-sidebar.cjs` 67–98 空抽屉、资料表单和配文按实际内容区别处理，拖动后边沿和把手坐标都为 294，旧分界线零宽。 |
| 874-S7 | `frontend/adapters/whatsapp/sidebar.js` | `tests/e2e/wa-sidebar.cjs` 65–71 给左右抽屉写入仅含空白和换行的文本，分别要求右、左计算边框宽度为零，排除仅匹配 :empty 的遗漏。 |
| 755-R8 | `frontend/core/reply-clock.js` | `tests/e2e/safe-composer.cjs` 347–353 页面未产生新发出气泡时，审核后的提交仍关闭对应倒计时。模拟正在输入状态仅向原会话发一次 off。 |
| 755-Q1 | `frontend/core/composer-placement.js` | `tests/e2e/safe-composer.cjs` 516–523 在引用工具栏变化后轮询按钮中心，与原生麦克风中心误差小于 1px。只要求最终对齐，未按帧检查全过程。 |
| 761-edit | `frontend/adapters/whatsapp.js` | `tests/e2e/safe-composer.cjs` 约 1545–1581 isEditConfirm 覆盖六套标签与图标。删句首标点，回车和点 SVG 各自核保存内容、宿主验证次数增加且不打开表情。 |
| 761-ST1 | `frontend/core/rail-shell.js` | `tests/e2e/safe-composer.cjs` 413–428 仅删 tab 和清空子节点都保持根连接，整根删除另测。重挂后原有草稿、单份样式及单个安全框均要保留。 |
| UX07 | `frontend/core/editor-write.js` | `tests/e2e/safe-composer.cjs` 1116–1123 粘贴被压平时只在允许的两种模式作一次原文替换。失败保留换行稿，原生另有新草稿时不得覆盖。 |
| UX08 | `frontend/core/composer-input.js` | `tests/e2e/safe-composer.cjs` 899–905 连续回车和提交中选字只发 First，下一条中文仍在安全框，原生空白。 |
| UX09 | `frontend/adapters/whatsapp/caption.js` | `tests/e2e/safe-composer.cjs` 约 1984–2014 回车或独立工具栏 SVG 点击仅提交对应媒体与已改配文，后台聊天稿保留。混入汉字重译，不能直接发。 |
| UX14 | `frontend/core/send-policy.js` | `tests/e2e/wa-send-safety.cjs` 534–560 未翻译普通中文不能按粤语批准。已核日文、粤语正常发送，中文目标允许原稿。 |
| UX16 | `frontend/core/composer-observers.js` | `tests/e2e/safe-composer.cjs` 402–408 延迟工具栏焦点和主动失焦后仍只发 Hello，下一条键入与组合输入没有进入网页编辑轨迹。 |
| UX20、769-Q2 | `frontend/core/composer/paint.js` | `tests/e2e/safe-composer.cjs` 284–297 反应菜单、替换和取消引用期间至少 12 帧，隐藏、丢失和选区改变次数均为零，保留同一草稿。 |
| 769-U11 | `frontend/core/composer/buttons.js` | `tests/e2e/safe-composer.cjs` 202–206 与首个 input 同一回调取隐藏和标签值，翻译按钮应立即可见。菜单连续性另见 769-Q2。 |

## Signal 桌面

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-70 | `frontend/inject/signal-desktop-guard/unread.js` | `tests/e2e/signal-desktop.cjs` 1250–1256 未读悬停请求针对 demo-B，移开后才返回，预览消失且未触发条目选择。 |
| 749-C5 | `frontend/adapters/signal-desktop.js` | `tests/e2e/signal-desktop.cjs` 713–744 给真实 Quill 追加静默换行与 .module-quote，心跳过期禁止发送，恢复后仍提示引用改变并拒发。1073–1079 的握手与候选事件断言不能独自证明这条。 |
| UX01 | `frontend/inject/signal-desktop-guard/surfaces.js` | `tests/e2e/signal-desktop.cjs` 391–404 两种浮层下连点图片表情两次，只替换安全框原选区。站点处理器没有收到事件，Quill 表情节点为零。 |
| UX02 | `frontend/inject/signal-desktop-guard/surfaces.js` | `tests/e2e/signal-desktop.cjs` 366–395 GIF 搜索框可填中文，结果收到完整按下、抬起和单击，另一媒体按钮未放行。模拟结果，不校验 GIF 服务搜索质量。 |
| UX03 | `frontend/core/reply-clock.js` | `tests/e2e/signal-desktop.cjs` 609–617 回车发 Hello 后隐藏当前计时框，停止输入信号只有 demo-A 一次，之前有启动信号。 |
| 746-68 | `frontend/core/composer-placement.js` | `tests/e2e/signal-picker-focus.cjs` 203–217 窄窗口中输入、盾牌和发送均可点且纵向不溢出，只有内部单滚动条，短文恢复 21px。定位本身未核全部选区清理。 |
| UX04 | `frontend/core/composer-input.js` | `tests/e2e/signal-picker-focus.cjs` 224–242 挂起翻译后用户改稿，再释放旧回执，双击与重复回车各提交一条确切的新内容。 |
| UX05 | `frontend/core/composer/switch-chat.js` | `tests/e2e/signal-picker-focus.cjs` 245–281 保持第二个同 ID 渲染器，最终校验中切人，旧审稿、新会话安全框及原生草稿、另一环境草稿各自保留，没有串发。 |
| UX06 | `frontend/inject/signal-desktop-guard/surfaces.js` | `tests/e2e/signal-picker-focus.cjs` 295–317 搜索、登录、电话、验证码、改名与纯按钮弹窗均按表单计一次，聊天提交数不增加，Quill 保持空。 |
| UX18 | `frontend/core/composer-review.js` | `tests/e2e/signal-picker-focus.cjs` 283–294 传输失败、超时、空或错误语种均回到安全框原稿并显示错误，Quill 为空，站点发送记录不增加。 |
| 769-U8 | `frontend/core/safe-composer-ui.js` | `tests/e2e/signal-picker-focus.cjs` 319–356 三个表情和缺字符号在系统回退链与单独离线字体下各有四种字形。回车原样提交一次，无原生表情写入。 |
| 794-W3 | `frontend/core/composer-review.js` | `tests/e2e/signal-picker-focus.cjs` 131–138 reviewOutput 要求确认按钮首次显示时即有“核对 · 英语”，不等下一帧弥补绿色盾牌标签。 |

## Signal 网页桥

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 746-20 | `tools/signal-city-ui.cjs` | `tests/e2e/signal-translation-panels.cjs` 681–711 先后查询巴黎和东京，迟到旧值和失败不得覆盖当前城市和时区，保存记录不得出现 Tokyo 配 Europe/Paris。 |
| 746-21 | `installer/signal-translation-accuracy.patch` | `tests/e2e/signal-translation-panels.cjs` 约 657–709 切到本机通道的另一聊天再返回，谷歌选项、旁边的内容去向和标题同时恢复第三方提示。 |
| 746-22 | `installer/signal-translation-accuracy.patch` | `tests/e2e/signal-translation-panels.cjs` 约 670–710 模拟同通道重试后输入为 Retry OK，标题同时给出重试成功及 OpenAI 失败原因。未凭提示推断实际外部服务请求。 |
| 749-S4 | `tools/assets/signal-translation-panels.css` | `tests/e2e/signal-translation-panels.cjs` 350–359 展开后栏宽不超过 360px，纵向排列并与工具入口错开。以测量的页面尺寸为限。 |
| R07 | `installer/signal-draft-recovery.patch` | `tests/e2e/signal-translation-panels.cjs` 775–817 按回车后可立即打 Next，点发送后焦点回输入框。再次发送中主动点击搜索，迟到响应不得抢焦点、停掉新计时器或重发。 |
| 761-W7 | `installer/signal-window-input.patch` | `tests/e2e/signal-recovery.cjs` 约 106–133 来电去重，挂断 500ms 后重拨可提示，新来电替换或手动关闭和超时均清理，只有主动点击才聚焦。通知及计时为模拟。 |
| 761-T4 | `tools/signal-review-relax.cjs` | `tests/e2e/signal-translation.mjs` 133–141 日文回填后无空译文误警，第一次 reviewGuard 要求核对并显示日文警告，第二次手势才放行。函数级检查。 |
| 761-S6 | `installer/signal-image-names.patch` | `tests/e2e/signal-translation.mjs` 612–660 普通发和转发仅替换发出副本中含中文的附件名，保留扩展名、类型和载荷。失败不得部分转发，中文正文及配文仍拦。 |
| 761-T3 | `tools/prepare-workspace-ui.cjs` | `tests/e2e/signal-translation.mjs` 约 674–685 全部 BT_WB_LANGUAGES 的修订 JSON 往返后按 scope 命中，另一 scope 不命中，无效目标拒绝。 |
| UX22 | `tools/translation-opener.cjs` | `tests/e2e/signal-translation.mjs` 53–61 独立肯定词开头的完整陈述只请求一次，保留原句含义。帮助翻译式回复判为回答。 |

## 补充的锁屏检查

| 历史 ID | 实际实现路径 | 原有测试的实际断言和缺口 |
| --- | --- | --- |
| 874-U3 | `frontend/workspace/styles/app/menu-lock.css` | `tests/e2e/settings-layout.cjs` 61–76 前台提示可见，renderLock 切入锁屏后先前及迟到的弹窗提示均不可见，PIN 仍可见，解锁后的新提示可见。未核 Win32 窗口层级。 |
