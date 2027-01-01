# 工具构建、依赖和历史入口复核

按实际读取的源文件登记。全文指代码阅读范围，运行证据由主报告的云端作业给出。静态风险和已复现缺陷分列。安装过程可能读取解包后的外部资源。这里的全文只指仓库内这一份文件，未下载外部依赖。

## 构建入口和离线生成

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `tools/build-patch-bundle.cjs` | 全文 | 工作流 build、stability、audit-874 的实际入口。先铺兼容目录、展开 .in、删除四个旧转写脚本，再按 manifest 分组打包。早期锁先于隔离运行时，MAIN 共享私有对象且无 sourceURL。额外生成桌面、绿色、工作台和旧 send-guard 入口。 |
| `tools/frontend-source.cjs` | 全文 | 按 registry 展开 scope、路由和站点工厂。staticSource 限单层目录，compile 递归查环、按目标过滤、动态展开媒体修剪和字体，工作台 CSS 按清单顺序拼入，须保留片段。 |
| `tools/compact-script.cjs` | 全文 | acorn 令牌压缩保留早期锁分隔、调试来源和许可，处理 UTF-16 转义、模板和自动分号，重新解析后比较语法树。 |
| `tools/guard-manifest.cjs` | 全文 | 由 src/NativeGuard/BeyondGuard.csproj 调用，四资源顺序固定，拒绝空或超过 16 MiB 的输入并生成 GuardHashes.g.cs。 |
| `tools/assets/update-notes.txt` | 全文 | 七行说明。build.yml 的发布校验和生成发布说明以及构建工作台同时引用。这里检查现有说明格式和入口，合并发布前需另查完整差异。 |
| `tools/Precompile-AddType.ps1` | 全文 | build.yml 在面板入口处理后调用。PowerShell 5.1 AST 匹配静态声明，分进程生成预编译 DLL，原命令作为缺失回退。倒序替换，复查语法与保留 BOM。 |
| `tools/ffmpeg/build.sh` | 全文 | build.yml 缓存键依赖脚本，未命中时传入绝对输出路径。默认 n7.1.1，禁网络、启用文件及管道，按清单启用 GIF、H.264 与 Media Foundation，另写配置和许可说明。未构建或下载。 |
| `tools/prepare-notification-emoji.py` | 全文 | 按 fonts/README.md 手动更新。核对两个输入摘要、3963 个键和单字形，验证 PNG 大小、记录索引和原字体摘要，另存 WOFF2 子集。 |
| `tools/Update-SignalTimeZones.ps1` | 全文 | 离线生成 src/SignalBridge/TimeZoneNames.cs。枚举 Windows ICU 和 Node，加入别名后按 Node 可用性过滤，记录版本，清理临时目录。 |
| `tools/update-js-lower-map.cjs` | 全文 | 离线生成 src/SignalBridge/JsLowerMap.cs。排除代理项、保留多码点映射并记录版本。词尾 Sigma 另由 JsCompat 处理。 |
| `tools/prepare-signal-node.cjs` | 全文 | installer/Prepare-SignalBridge.ps1 首先调用。固定配套 Node 摘要，依次装配账号、端口、导入、迁移、恢复和状态服务，统一库任务队列上限 16，按启动后 15 秒期限串行处理，退出释放进程。 |
| `tools/prepare-workspace-ui.cjs` | 全文 | 同一安装脚本仅调用 signal 模式。按固定顺序调整解包的公共脚本、服务和测试。引入前端的联系备注、手机截屏及翻译公共模块。部分 replace 无单独命中断言，需继续做装配后行为回归。 |
| `tools/prepare-panel-services.mjs` | 全文 | 在 Signal UI 改写后检查登录与服务入口唯一性以及本地请求检查位置，复制 installer/panel-services.mjs。服务仅在环境标志、重定向管道及非 LAN 请求下接入。 |

## 翻译、诊断和会话授权

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `tools/translation-opener.cjs` | 全文 | Signal 译文开头的主语和句界，避免把模型自述当回复，引入严格重试时清空背景，异常对用户显示固定提示。 |
| `tools/translation-entities.cjs` | 全文 | 服务调用前将正文、背景和指令分别遮盖，恢复时只认源文本编号。翻译要求每个原始链接出现一次，智能回复可省略。发送前对地址、金额和编号按出现次数比较。 |
| `tools/translation-limits.cjs` | 全文 | Signal 构建仅抽出 limitMessage、draftFailure。requestLimits 仍由 tests/stability.cjs 引用，网页运行用 frontend/core/translation-backoff.js，单测通过不能替代运行包验证。 |
| `tools/translation-priority.cjs` | 全文 | 草稿、互动和后台分队列，条目悬停升优先级，出队和执行前各查有效性。Promise 的 finally 释放名额，另处理配文草稿的有效性。 |
| `tools/translation-vault.cjs` | 全文 | 本地缓存描述符拒绝阅后即焚、删除、限时消息，页面内 Map 最多 2048 项和估算 4 MiB。清理远端本机缓存与账号级 IndexedDB，换会话不拿不完整快照当删除。 |
| `tools/diagnostic-privacy.cjs` | 全文 | 旧记录与新增记录皆按字段投影、提取固定错误分类，删除报告中的账号及偏好。检查服务端输出和模型不符警告，复用前端截断检测。 |
| `tools/compact-channels.cjs` | 全文 | 筛选免费、已配置及允许免密的通道。面板使用脱敏摘要，移除密钥编辑入口，保存提示词失败时还原旧配置。 |
| `tools/draft-shortcut.cjs` | 全文 | 录制与执行排除 AltGraph、组合输入和系统键。会话模式、默认和旧存储分开。原始函数只返回 enabled，后由 send-safety 加上 chord 和 restoreMode，不能单独移除这一步。 |
| `tools/assets/signal-choices.js` | 全文 | 按账号、按字段版本更新，已绑定通道检查待同步项与密钥。设置可见时暂缓，保存失败回退，刷新请求共用 Promise。 |
| `tools/europe-languages.cjs` | 全文 | 语言三元组同时填入工作台、术语菜单和服务名称。脚本重复插入先检查内容，锚点不唯一时报错。 |
| `tools/europe-languages.json` | 全文 | 语言三元组同时填入工作台、术语菜单和服务名称。脚本重复插入先检查内容，锚点不唯一时报错。 |
| `tools/composer-scope.cjs` | 全文 | Signal 构建只提取 modalBlocks 和 signalScope，绑定聊天、编辑对象、引用修订及附件。翻译和回复写回前校验草稿，超时只清理原任务。另有 watchComposer 导出。 |
| `tools/reply-clock.cjs` | 全文 | 直接读取前端时钟源码，追踪四类发送回执。语音绑定选择时的会话，旧动图回执允许缺失会话编号，有编号则比对。 |
| `tools/signal-source-edit.cjs` | 全文 | 供发送两条改写链引用，替换要求唯一锚点，整段要求唯一开头和可定位的结束标记。 |
| `tools/send-safety.cjs` | 全文 | 构建时使用函数源码串接草稿证据、主发送入口和 GIF 配文检查。写后复核输入和会话，许可仅限当前手势，服务端核对中文及日语。相关独立模块另见 send2.md。 |
| `tools/signal-review-relax.cjs` | 全文 | 金额符号与不同币种、千分位、汉字数值和时刻按次数消费。警告后的 30 秒复核状态与手动就绪检查分开。 |

## Signal 网页桥界面、历史与资源

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `tools/prepare-bubbles.cjs` | 全文 | 引入 bubble-design，写入外观、接收与发送方向、术语及翻译色板设置，挂接工作台刷新和消息操作按钮。 |
| `tools/bubble-design.cjs` | 全文 | Signal 网页桥使用函数源码。独立复核颜色、图片、按钮宽度和阴影 DOM 设置。与 frontend/core/translation-design.js 大段相似，前者内置色表、后者调用 translationTint。不能只改其一。 |
| `tools/signal-chat-split.cjs` | 全文 | 补入 installer/signal-tests/chat-split.test.mjs，按聊天时区和自然周或字数分卷，保留整条消息和部分历史标识。ZIP 采用内存构造及经典 32 位偏移，未覆盖超大导出。 |
| `tools/signal-ui-fixes.cjs` | 全文 | 装配联系人点击身份、失焦、城市和时间线、侧栏。复制 installer/signal-local-info.js，合并 city-view.js 和样式，translationPanels 在其它通道变换后再执行。 |
| `tools/signal-timeline.cjs` | 全文 | 加载历史时确认最早和最新边界及重叠消息。服务核对本机、CDP 端口、对话 UUID 和每条消息归属，过滤过期、删除与阅后即焚，桌面资料提交另查账号和绑定字段。 |
| `tools/signal-city-ui.cjs` | 全文 | 请求 30 秒上限，按版本、会话、城市名和 DOM 再核对，空时区才补填。新闻和地震外链依赖上游地址，未实际联网。 |
| `tools/assets/city-view.js` | 全文 | 天气码和固定地点距离估算，12 公里外需提示近似位置，新窗口使用 noopener noreferrer。 |
| `tools/signal-login-wording.cjs` | 全文 | 处理启动、恢复、同步和设备关联提示。恢复时清空旧字段和二维码，连接超过 45 秒且当前页可见时尝试一次重连，人工重试互斥。 |
| `tools/signal-sidebar.cjs` | 全文 | 保留原生行，宽度取折叠 64 或 200 至 520。鼠标、键盘、失去捕获和默认宽度回退，窄窗使用抽屉。 |
| `tools/signal-translation-panels.cjs` | 全文 | 弹框互斥与关闭、工具栏复用。读取前端 rail 的 JS 和 CSS、术语匹配与 productivity 样式，改写插入函数和控件挂载位置。 |
| `tools/assets/signal-rail.js` | 全文 | 复用原控件和时钟就绪事件，切换侧栏、联系人和快捷回复。当前上下文交给原插入函数，明确不允许快捷回复直接发送。 |
| `tools/assets/signal-translation-panels.css` | 全文 | 侧栏、暗色、1100 宽窗与 620 窄窗布局、折叠、工具弹框和隐藏规则。部分选择器依赖具体 aria-label，改标签需同步检查。 |

## 媒体与兼容面板

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `tools/media-trimmer.cjs` | 全文 | frontend-source 的媒体指令和 signal-media-clip 共用一个函数。选段最小间隔、键盘和指针交互、时间轴采样与释放、GIF 和视频分别检查时长。指针拖动未存 pointerId，多指和失去捕获仍需专测。 |
| `tools/signal-media-clip.cjs` | 全文 | 改写播放器、预览及服务器转换参数链。还承担语音工具安装、先保留旧目录再放新目录及失败还原，不能按媒体功能单独删掉该脚本。 |
| `tools/signal-panel-entry.cjs` | 全文 | build.yml 在面板装配测试后单独调用，区分新建、选择和同页管理，离开前冲刷备注。复用待打开账号，移除导入账号传 detachOnly，旧版 Node 入口继续保留。 |
| `tools/signal-panel-replace.cjs` | 全文 | 多个旧面板工具调用，锚点数量必须为一，以回调返回值防止替换字符串二次展开。 |
| `tools/signal-panel-startup.cjs` | 全文 | 把 SignalNodeRepair.ps1、SignalStartup.ps1、SignalDesktopStart.ps1 按指定位置嵌入。区分现有桌面、仅桌面和网页端启动，启动桥失败保留已就绪桌面。 |
| `tools/signal-panel-ports.cjs` | 全文 | 动态调试端口与资料编号分开，启动前清理旧端口文件，桌面快捷方式逐次兼容，加载 SignalUpdateIndex.cs 和 SignalUpdateWatch.ps1。 |
| `tools/signal-panel-import.cjs` | 全文 | 导入原目录保留并标 imported，移出后登记旧编号、只从列表移除。创建时检查 LAN、联系人、备注、缓存和转录目录，迁移时原样保留导入记录。 |
| `tools/signal-panel-migration.cjs` | 全文 | 导入目录与迁移目录不能互含，检查链接和原始资料。先写副本再写主表。还从 bt-pack.js 抽取重复字段检查给旧统一库，超过排版预算改紧凑输出。 |
| `tools/signal-panel-recovery.cjs` | 全文 | 主表缺失优先核实 last-good，副本须排除退役名称和路径冲突。坏文件拷贝失败停止，主表、副本和保存均核对端口重复和资料目录互含。 |
| `tools/signal-panel-folders.cjs` | 全文 | 独立账户删除和迁移工具严格解码 UTF-8，依据绝对路径及逐级父目录拒绝重复和嵌套，允许同前缀兄弟目录。 |
| `tools/signal-panel-status.cjs` | 全文 | 存储指针、账号表和副本严格解码，半字符截断必须字节前缀一致才进入恢复。读取 SignalLocations.ps1 与 SignalStatusBatch.cs，批量失败可回退逐个查询。 |
| `tools/signal-panel-storage.cjs` | 全文 | prepare-signal-node 绑定目录后交给 folders 和 migration，按标记跳过已处理步骤，逐处检查唯一锚点。 |

## 发送和共享话术依赖复查

installer/Prepare-SignalBridge.ps1 先取兼容目录的 bt-translate-core.js 作为 Node 公共模块，再运行 signal 模式并准备本机服务。send-safety、prepare-bubbles、signal-translation-panels 等读取函数源码或前端片段后拼入目标。旧版回退面板和现行原生宿主共用资料格式。即使工具只见于工厂调用、构建锚点或升级回退，也有实际消费者。未据文件名或静态 import 数量移除工具。

| 文件 | 实际阅读范围 | 复核证据与边界 |
| --- | --- | --- |
| `tools/signal-web-send.cjs` | 全文 | 桥连接和输入控制、HTTP 与推送回执顺序、编辑与原草稿隔离、输入法期间编辑回执、仅单击触发人工核验。编辑态禁止预填新动图，附件回写按当前编辑状态分流。 |
| `tools/signal-input-gate.cjs` | 全文 | 手势授权只用一次且 300 ms 内有效，核对真实输入值、当前版本、会话与附件。编辑失败保留对比快照，不复用放行凭据。恢复草稿清除旧授权，组合结束期间的回车最多安排翻译。 |
| `tools/signal-caption.cjs` | 全文 | 配文译文仅写回原控件。空配文仍按打开预览的会话和引用复查。保护两类按钮的指针按压、点击、输入法与键盘。 |
| `tools/signal-draft-evidence.cjs` | 全文 | 原生属性与当前值比对，可保留受信编辑和符合条件的表情增量。按下时记录指针、配置和作用域，取消、拖离和点击均清空按压记录。 |
| `tools/shared-replies.cjs` | 全文 | 串行化同步、离线暂存、焦点及可见性刷新、IPC 限制和连接超时。Signal 读入 frontend/core/reply-import.js，但合并方法来自外部包，另查 installer/signal-branding.patch 两端导入上限。 |
