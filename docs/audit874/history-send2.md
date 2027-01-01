# Build 874 历史P2、P3 和其他标注回归复核 · 浏览器端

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
| 874-T1 | `frontend/runtime/messages.js` | `tests/e2e/runtime-queue.cjs` 79–84 反序列化失败时两侧均须结束，排队两次调用保留各自载荷 1、2 和初始 URL。 |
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
