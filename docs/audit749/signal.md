# Signal 网页桥、账户面板及回退脚本审查

## 范围与结论

以 build-749 为基线，分别核对 build-746 到 adecf65 的差异和随后正式版对同一区域的修改。下表的旧问题在 749 仍有对应路径。对没有冲突的实现和测试按文件选取，对面板、账号存储和打包脚本按调用链调整。保留 749 的单字语言、会话切换更新及无配文图片测试。没有合并旧分支。

本地合成账户、回环桥接、损坏恢复、生成包和浏览器用例通过。**本组结果不足以批准发布**。网页桥、桌面注入和真实 Signal 客户端版本矩阵必须分别验收。此处仅说明网页桥、桌面启动及其管理面板，桌面网站适配由发送专项核对。

## 新发现与补充修复

| 编号 | 优先级 | 根因与影响 | 修改及证据 |
|---|---|---|---|
| S1 | P1 | 主表消失时直接视作新面板，下一次编辑会把仍有数据的完好副本也改成新列表。迁移后丢掉主表同样触发。旧分支只解决了部分损坏形式。 | PanelStore.cs 仅在主表、副本同时缺失时按首次使用处理。核对托管目录、导入资料、重复及已停用身份，写回失败停止操作。更新回退面板的读取和保存校验。Program.cs、DataTests.cs 新断言在补修前共失败 4 项，补修后全过。测试涵盖截断、乱码、全零、空、缺失、错误身份、显式空数组及损坏副本。 |
| S2 | P1 | C# 遇独立导入账号一律拒迁，旧 Node 迁移则跳过导入目录检查，清理旧目录可能连带删除原资料。Node 只更新主表也使副本仍指旧位置。 | PanelData.cs、prepare-signal-node.cjs 同步约束。导入资料须存在、无链接、与两个源目录及目标不重叠，保留原路径。只迁移托管资料，同时写主表与副本。仅存副本时要求先在面板恢复。DataTests.cs、signal-prepared-storage.mjs 在临时目录验证保留、清理、拒绝重叠与主表缺失。 |
| S3 | P2 | TEMP 位于仓库内时，git apply --no-index 仍可能发现外层工作树并跳过网页桥补丁。基线生成包在端口测试失败，同一输入限制 Git 向上搜索后通过。 | Prepare-SignalBridge.ps1 限定补丁阶段的 GIT_CEILING_DIRECTORIES，最终恢复原值。动态端口测试先确认已加载补丁，两个模拟监听均使用 127.0.0.1 的系统分配端口。工作树内临时目录从干净副本重建，端口切换、端口文件消失及显式端口路径均通过。 |
| S4 | P2 | 首次加载超时出现在自动化导航阶段。旧夹具用 Playwright 逐个拦截和转交所有脚本与样式，首屏依赖自动化协议参与每一次请求。历史机器发生延迟的具体原因未能还原。 | signal-translation-panels.cjs 用随机回环端口从内存提供同一组静态资源。保留 load 和 3500 ms，增加样式加载、响应错误及失败时间线检查。Edge、Chromium 均完成真实导航及后续交互。未以延迟、重试或放宽时限规避问题。 |
| S5 | P1 | 390×620 展开侧栏时，页眉账号标签及按钮将联系人名称挤到只剩 6.75 像素，难以辨认收件人。 | tools/assets/signal-translation-panels.css 在不超过 620 像素的窄窗将当地信息与账号移到第二行。最终生成包相同视口下标题获得 152 像素。signal-translation-panels.cjs 在明暗两种主题检查五字联系人无需截断，账号标签没有越入侧栏。 |

## 与上轮逐项核对

行内文件按仓库同名文件定位。C# 用例位于 tests/signal-panel-store/，构建生成的脚本通过 installer/Prepare-SignalBridge.ps1 从锁定输入准备。结果见下文测试记录。

| 旧序号 | 优先级 | 749 留存问题、采纳范围与回归 |
|---|---|---|
| 18 | P2 | 仅替换 APPDATA 无法隔离系统已知目录。signal-import.ps1 在测试内限定目录枚举，真实构造临时快捷方式，发现及去重通过。 |
| 19 | P2 | 同一联系人改城市时，旧请求成功或失败均可能覆盖新结果。signal-ui-fixes.cjs 按最新请求、节点、会话和输入判定，巴黎到东京乱序回归通过。 |
| 20 | P2 | 旧 Node 桥未回传已有经纬度。signal-local-info.js 补齐，与 C# 一致，东京实景链接回归通过。 |
| 21 | P2 | 切换会话仅刷新通道值。signal-ui-fixes.cjs 初始化、手选及切换共用目的地提示刷新，本机与谷歌往返通过。 |
| 22 | P2 | 同一服务的严格重试被描述成自动切换服务。signal-branding.patch、signal-translation-accuracy.patch、diagnostic-privacy.cjs 校正显示和诊断分类，页面与生成包验证通过，保持请求路由。 |
| 36 | P1 | HTTP 成功仍可能返回达到字数上限的片段。BridgeTranslation.Ai、Diagnostic、Hy 与共享翻译核心核对结束原因，拒绝展示或使用截断输出。合成回包及桥接差异检查通过。 |
| 37 | P2 | 通道忙时已取消任务仍占队列。BridgeTranslation.cs 在锁内立即摘除取消节点。TranslationTests.cs 连续取消 1000 项后只剩 3 个有效项，保留交互优先与同级先入先出。 |
| 39 | P1 | 账号文件空白、null 或坏行可能被当作空账号。PanelStore.cs 校验并从合格副本恢复，否则保留原件并阻止变更。兼容单对象、嵌套列表和合法空数组，另见 S1。 |
| 40 | P1 | 导入账号先移出后登记，登记失败可导致身份复用。PanelApp.Accounts.cs 在账号锁内先登记，PanelData.cs 复用持久写入。损坏登记表和导入账号移出测试通过。 |
| 41 | P2 | 桌面快照在账号变更后仍可能复用。PanelStore 变更版本参与桌面列表缓存判定，AccountTests.cs 验证迟到的旧快照失效。 |
| 42 | P2 | 等长媒体替换误命中旧 ETag。BridgeMedia.cs 将标记绑定已核验的缓存实体。MediaTests.cs 命中、撤回、同长度替换、范围读取通过。 |
| 43 | P1 | 统一库紧凑 JSON 通过校验，缩进后超过 2 MiB，随后无法打开。ChannelLibrary.cs 按最终字节数选用已校验的紧凑形式。本轮在生成的 Node 回退库另行复现并修复同一问题。ExtrasTests.cs 和 signal-prepared-storage.mjs 保存重读通过。 |
| 44 | P2 | 启动中的进程尚未入运行表，退出只查运行表会漏清理。PanelHost、PanelApp.Background、PanelAccounts 先关队列、取消并有界等待，再收尾。合成进程中途退出通过。 |
| 45 | P2 | GIF 失败后重复调用同一编码器。BridgeMediaFormat.cs 删除无意义的第二次调用，保留视频备用编码器。注入失败执行器后 GIF 仅调用一次。 |
| 46 | P3 | 删除启动队列原样重抛及坏文件测试 1.1 秒固定等待。不同损坏记录使用独立备份名，断言连续损坏留下两个文件，同一损坏不重复备份。 |
| 47 | P2 | 素材翻译失败只移除字典条目，旧排位积累且可能淘汰后续成功结果。BridgeAdultGifs.cs 在活跃结果中按序号淘汰。AdultGifTests.cs 覆盖容量及失败后成功。 |
| 48 | P1 | 首候选为空时正文和结束原因可能来自不同候选。BridgeTranslation.Ai.cs 等只取同一首候选，缺失时拒绝。翻译与诊断正反例及桥接差异通过。 |
| 51 | P1 | 离线共享回复的三份快照超过旧管道帧长。BridgeLibraries.cs 与宿主 SharedReplies 共用 4 MiB 上限，保留落盘限制，管道实测归宿主专项。 |
| 60 | P1 | 非法编辑可同时覆盖主表及副本。PanelStore.cs 和回退面板保存前校验记录。非法行不改原件，宿主 FinalHardening.cs 验证并发写入。 |
| 72 | P3 | Windows PowerShell 5.1 对无编码标记的中文脚本可能误解码。signal-startup.ps1、signal-independent.ps1 标明 UTF-8，两种 PowerShell 均执行通过。 |

另在 tests/e2e/signal-entry.cjs 选取与启动页相关的旧测试，覆盖链接、上限、重复监听、导入状态和明暗菜单。对应产品修改与统一 E2E 由主报告汇总。

## 语言及发送边界

- 网页桥的发送链经过输入事件、在途草稿和会话核对、一次性许可、原生队列及 BridgeSendApi。测试模拟切换聊天、引用变化、输入内容修改、IME、按住按键、重复操作、超时、断连恢复、原生内容不一致、纯图及 GIF 配文。无真实消息发送。
- 对含汉字或中文标点的正文，常规路径继续拦截。中文目标 zh-CN 的现有例外需要用户手工核对单条纯文本，许可绑定核对内容及会话，不能沿用到改动后的正文或其他附件。日语 ja 还要求含假名并经过既有核对。不能由此推断日文全汉字内容或所有含汉字配文均可发送。语言选择、译文审核和最终发送许可是不同判断。
- 网页桥的 BT_WB_LANGUAGES 与 BridgeTranslation.Languages 未提供粤语目标。术语库出现 yue 不能代表具备该发送路径。**粤语目标未覆盖，不能计为通过**。本轮未添加目标语言或放宽中文核对。

## 超时证据

上轮 checks-8783772 的 actions-161182204239.log 第 3883–3887 行显示，在 signal-translation-panels.cjs 原第 33 行等待 http://localhost/ 的 load 达到 3500 ms。夹具此时已剔除 app.js 和 lan-session.js，尚未调用 installWorkspaceTools。该日志不能证明用户翻译服务超时。原 749 夹具在本机未复现超时。Chromium 预先建页后，每批从准备资源到最后一个导航完成，1、5、10、20 页上界分别为 148、496、881、1317 ms。独立新夹具单页含样式检查，Edge 实测 371 ms、20 次请求，Chromium 实测 222 ms、19 次请求。两组时间口径和系统负载不同，不能据此计算提速比例。

另在同一 Chromium 和同一组静态资源下预建独立页面，交替执行旧、新、新、旧四批。记录从发出导航到批内最后一个 load 的时间，随后分别检查所有样式。下表来自 nav-pair.log，发生在 S5 的纯样式变更之前。采样窗口很短，机器同时有其他任务，系统整体 CPU 读数 96%–100%，不能归到网页桥进程或用作产品性能对照。单页两轮没有稳定快慢顺序。

| 导航批量 | 旧夹具两轮 | 回环 HTTP 夹具两轮 |
|---|---|---|
| 1 页 | 243、189 ms | 273、172 ms |
| 5 页 | 476、439 ms | 386、401 ms |

## 隔离验证记录

使用独立工作树及 .audit/signal 临时目录，合成账号、随机回环端口和无头浏览器。不读写真实聊天、草稿和系统剪贴板，复制测试用内存 DataTransfer。记录为运行标记行数或对应测试框架的统计，不等于全产品覆盖率。

| 验证入口 | 实测结果及本地日志 |
|---|---|
| build-patch-bundle.cjs 和 Prepare-SignalBridge.ps1，干净输入、工作树内 TEMP | fresh-build.log、fresh-prepare.log 通过。动态端口、隔离执行环境、翻译与历史、恢复、语音组件升级、存储迁移和容量检查通过。Node 框架另计 120/120，无跳过、取消或失败，最终包校验 128 个文件。 |
| dotnet build tests/signal-panel-store/PanelStoreTest.csproj 后执行 PanelStoreTest.exe，输入锁定的 SignalPanel.ps1 | after-build.log、after.log 通过。SDK 8.0.428，测试替身有 3 条 CS0649 警告。630 行 PASS 及 ALL PASS。与原 JS 对照的统一库 38/38、账号删除 6/6、迁移 7/7，另测故障和导入隔离。 |
| PanelStoreTest.exe --bridge-diff，生成包和内置 Node | bridge-diff.log 有 392 行 PASS 及 ALL PASS，覆盖读写、翻译、媒体、语音任务及面板等合成差异。 |
| PanelStoreTest.exe --panel-ui 与 signal-translation-panels.cjs | panel-ui.log、panel-after.log、panel-final.log 通过。真实回环管理面板的搜索、备注、自启、快捷方式、代理错误恢复、启停、增删与隔离。翻译页 1280×800、760×540、390×620 的控件尺寸与交互、头像、未读、抽屉、编辑和恢复。 |
| Windows PowerShell 5.1 和 PowerShell 7 | ps-suite.tsv 前三项原始存储、托盘、library-jobs 通过。首次批量运行其余脚本时参数被外层调用器错误拆分，按脚本参数重跑，ps-recheck.tsv 七项全过，含双版本启动和独立运行、更新监测、导入含打包后存储、内置 Node 修复。 |
| signal-panel-entry.cjs、Precompile-AddType.ps1 与 tests/launch/status-batch.cjs | precompile.log、status.log 通过，预编译 6 个程序集并复核批量状态。 |
| tests/bridge-upgrade-accounts.ps1 | 本机 7790 已占用。仅在隔离目录的 Update-RunningBridge.ps1 副本把该端口改到 60129，原测试 12 行 PASS，见 takeover-60129.log。覆盖合成双账号升级、残留进程重装、卸载及同名外部进程保留，不能替代原端口安装验收。 |

基线打包诊断需单独说明。旧版动态端口测试在补丁缺失时曾尝试访问其默认 19242，日志为回环 fetch failed，没有建立 Signal 会话。改后显式端口、端口文件来源均为两个正在监听的合成服务，缺失补丁在发起查询前由断言截停。测试完成关闭服务并删除临时文件。

最后复核发现 PowerShell 回退面板仍可恢复两条同名身份的副本。ps-dup-before.log 记录失败，改用与 C# 一致的不区分大小写的占用名称集合，ps-dup-after.log 和最终生成包的 ps-import-final.log 均通过。随后用最新工作树重新准备注入和网页桥，final-build.log、final-prepare.log 显示 120/120 及包校验通过。与上一次解包逐文件比较，网页桥归档仅 glass-theme.css 和对应清单变化。Chromium 在最终包重新执行全部翻译面板交互通过，screenshot-final.log 记录首屏 121 ms、19 次请求。头像侧栏实测 64 像素，未读数右缘 55.5 像素。截图及元素测量位于本地 .audit/signal/ 下的 thread-before.png、thread-after.png、capture-before.log、capture-after.log、avatar.png 和各视口的 theme-*.png。

## 待验证的风险

未接触真实二维码、短信、聊天或真实模型。不同 Signal 正式版本、真实桌面进程异常退出、固定端口现场升级、超过关闭等待上限的同步阻塞、磁盘写满或物理掉电、跨显示器焦点和持续数天多账号运行仍需独立环境。备份恢复对无法确认的旧自定义路径采取保留文件、停止自动恢复的处理。单文件持久替换不能保证主表、完好副本和身份登记三个文件在任意断电点同时更新。合成测试不能据此承诺零丢失或零误拦。
