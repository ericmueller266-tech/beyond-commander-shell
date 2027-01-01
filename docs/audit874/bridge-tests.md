# 网页桥装配测试和浏览器夹具复核

此表是源码复核记录。装配命令由 `installer/Prepare-SignalBridge.ps1` 显式调用下列五个 Signal 或语音脚本，检查退出状态。基准常规工作流的 `node --test tests/*.cjs` 没有包括 `panel-services.mjs`，本轮 `build.yml` 已显式补入该脚本。脚本存在不代表本次已运行。

| 文件 | 阅读范围 | 实际断言和边界 |
| --- | --- | --- |
| `tests/panel-services.mjs` | 全文 | 读取失败返回 400，已销毁响应不写，合成管道关闭后待决调用返回 503。对重试时间直接提取补丁的表达式检查四个值，未重放远端 HTTP 失败。 |
| `tests/signal-dynamic-port.mjs` | 全文 | 通过两个临时回环监听器和临时端口文件检查装配脚本优先读取端口文件、切换事件、文件消失时不猜测及固定端口回退。只确认重连事件和页面发现，未完成真实 WebSocket 重接。 |
| `tests/signal-isolated-context.mjs` | 全文 | 装配后的 CdpClient 配合合成上下文事件和模拟探测。覆盖装载顺序、延迟初始化、歧义撤销、销毁重建、过期回执，拒绝非回环地址、站点同名页面及端口不符。未连接真实 Signal。 |
| `tests/signal-prepared-storage.mjs` | 全文 | 167 个多字节通道接近上限后回读一致。主表缺失、目录嵌套及外部账号重叠均拒绝，成功迁移更新主表和 last-good，外部配置原样保留。输入均来自临时目录。 |
| `tests/signal-recents.mjs` | 全文 | 从装配服务器抽出最近动图服务工厂及请求选择语句，验证局域网隔离、本机重读、重命名失败、损坏数据及重试。两个实例共用临时文件，未真正跨进程并发，也未验证外部网络身份认证。 |
| `tests/speech-upgrade.mjs` | 全文 | 替身探测旧版复用、新版探测失败回滚、中断残留 previous、缺少 DLL。Windows 额外用 Node 子进程验证两类退出码，未执行实际转写或媒体解码。 |
| `tests/win/media-format-real.mjs` | 全文 | 874-G6 要求目录中同时有 MP4、WebM、GIF，缺任一种在转换前抛错。用已装配的 Node 模块分别将整段与裁剪片段转 GIF 和 MP4。GIF 头及控制扩展计数为硬断言，MP4 失败仅警告。未直接执行 C# 转码分支。 |
| `tests/media-format.cjs` | 全文 | 874-G6 构造空目录、仅 MP4、以及分别缺一种格式共五种情况，分别要求子进程退出 1、报告所缺格式，且无 PASS 或尝试转换的提示。另用编码替身验证 WebM 回退参数。 |

## 测试资料

其他分区已逐项登记 safe-editors、safe-panel 和 translation-pane。这里记录其余夹具及注册表读取逻辑。

| 文件 | 阅读范围 | 实际用途和边界 |
| --- | --- | --- |
| `tests/fixtures/frontend.cjs` | 全文 | 从兼容扩展产物 wbx-translate.js 按函数名和闭合行截取 retryDeepL、translationCache，交给隔离上下文。保留生产实现，但格式变化会影响截取，且不能检查真实闭包依赖。 |
| `tests/fixtures/page-structure.cjs` | 全文 | 按 format、host、limited、节点总数、根节点、父子顺序、嵌套层数和类名与属性白名单重建指定弹窗，内容及事件由测试另行生成。 |
| `tests/fixtures/wa-edit-portal.json` | 全文 | WhatsApp 窗口结构保留标题、原消息行、编辑工具和按钮，textbox 与后续按钮同属 line 子树，无聊天正文。 |
| `tests/fixtures/wa-edit-nested-portal.json` | 全文 | 更深嵌套的原消息、隐藏图标、段落和对勾容器，输入区保留可选文字标记。与前者共同由 safe-composer.cjs 重放，不能替代真实站点生命周期。 |
| `tests/fixtures/random-input.cjs` | 全文 | 多页按固定种子洗牌，重复点表情、组合选字、追加、滚动、翻译、改稿与确认。每步对安全框和原生草稿做断言，末尾逐页确认仅一次本地提交。选字后等待 130 ms，无法据此证明最短间隔输入或真实输入法候选兼容。 |
| `tests/fixtures/reply-clock.cjs` | 全文 | website-clock 和 telegram 共用。检查计时区域与正文不重叠、待确认时仍运行且未发送、确认后模拟提交一次并停止。独立发送按钮的几何避让须看其他断言。 |
| `tests/fixtures/regressions.tsv` | 全文 | 从 746-1 读至 874-G6，核对五列编号、等级、范围、文件和定位文本。多组历史条目指向同一断言，如 761-async 与 761-WT1。独立证据按对应分区的历史表记录，不能按行数累加独立场景。 |
| `tests/stability-registry.cjs` | 全文 | 要求 P0 的来源是 tests 且锚点出现一次，R04 和 R06 也检查唯一性。其余非空定位串主要检查存在，未判断是否经过执行。另验种子轮转、截断或错配输出、资源统计和后段增长。 |

## 第三方和二进制

| 文件 | 阅读范围 | 依赖和使用边界 |
| --- | --- | --- |
| `tests/fixtures/fflate.js` | 全文 | 第三方压缩版，按字符 1–16500 和 16501–32665 分段。区分同步与工作线程实现，跟到 ZIP 中央目录、过滤器及解压分配。personalization.cjs 只以 unzipSync 读取装配 ZIP 的 HTML 与样式，无需执行桥账号脚本。未审计第三方发布来源。 |
| `tests/fixtures/fflate.js.LICENSE` | 全文 | 第三方 MIT 许可和署名，需随依赖保留。 |
| `tests/fixtures/wall.webm` | 二进制，仅核对引用 | video-wallpaper.cjs 读取后通过文件控件送入动态壁纸预览，并检查共享、透明度、静态图和缩放暂停。未在本机解码或播放。 |

## 网页桥对照与独立脚本

`build.yml` 分别通过 `--panel-ui` 交给 AppTests 和 `--bridge-diff` 交给 BridgeDiffTests。后者从装配归档调用 Node 侧脚本，在 C# 侧比对结果。核对 `tests/signal-panel-store/Program.cs` 分派、`AppTests.cs` 79–99、`BridgeDiffTests.cs` 16–36 和 81–109、`ReadDiffTests.cs` 180–205、`SpeechTests.cs` 78–100、`TranslationTests.cs` 241–256 和 364–408。生成器另写仓库内的静态数据，未在常规构建找到自动重生成步骤。

| 文件 | 阅读范围 | 实际断言和边界 |
| --- | --- | --- |
| `tests/bridge-diff/generate-idioms.mjs` | 全文 | 截取 idioms.js 中词条、语言、词汇和正则源，隔离求值后生成主工程与对照工程共同嵌入的 BridgeIdioms.json。依赖声明文本格式，不能自动保证现有文件与新词条同步。 |
| `tests/bridge-diff/generate-reactions.mjs` | 全文 | 检查 Unicode 17.0 和 3944 条完整表情，按 Node 端谓词生成单码点范围和多码点集合。BridgeSendApi 引用生成的 BridgeReactions.Valid，判断前还有 32 个 UTF-16 单元限制。未下载数据或重新生成。 |
| `tests/bridge-diff/panel-driver.mjs` | 全文 | 借 C# 继承管道，核对私有登录恢复成功及失败不重放、非目标路由不被接管、24 个并行错误响应、超长翻译与诊断、无效目标语言。外层 C# 等待限制 25 秒。 |
| `tests/bridge-diff/panel-http.mjs` | 全文 | 复制装配服务器到临时目录，使用回环端口和拒绝会话的调试端口。异源请求应被 403 拒绝且未过管道，同源收到一次模拟面板回复，结束输入后原路由恢复并对坏 JSON 返回 400。最终终止子进程、释放端口、清理目录。 |
| `tests/bridge-diff/read-driver.mjs` | 全文 | 截取 14 段服务器路由，加载实际联系人、备注和规范化模块。合成读写、发送、设备关联和离线失败，记录调用顺序、档案头、状态、字节、缓存及正文，归一化读取时间。接口未命中直接抛错。未走 HTTP 监听及外层鉴权。 |
| `tests/bridge-diff/speech-driver.mjs` | 全文 | 以固定账号、附件索引和指纹读取并清除 C# 生成的合成转录结果。SpeechTests 比对键、内容、删除和文件消失。脚本本身未进行音频推理。 |
| `tests/bridge-diff/store-driver.mjs` | 全文 | 递归替换隔离根目录，按序调用实际存储，记录身份、时区、联系人迁移、备注、大小写、数字和 JSON 行为，保留逐项异常文本和状态码。仅生成 Node 端结果，差异判定由外层 C# 负责。 |
| `tests/bridge-diff/translation-driver.mjs` | 全文 | 原始错误请求走截出的 API，翻译与通道诊断使用预置响应。采集地址、方法、请求体、鉴权字段和重试轨迹，诊断去掉耗时。未请求外部服务，单靠这一侧成功退出不能证明两端一致。 |
| `tests/signal-panel-store/panel-ui.cjs` | 全文 | 无头 Edge 限定单个回环源，阻止服务工作线程。核对搜索、刷新、备注、自动启动、快捷方式、无效代理保存失败与恢复、启动停止、新增删除和其余两账号保留，最后检查页面异常为空。AppTests 另检查隔离桌面的快捷方式实际存在。 |
| `tests/live/microsoft-translate.cjs` | 全文 | 可选外部接口探测，使用五组固定例句。旧接口只记令牌状态与长度，新接口要求 200、非空、内容变化和字符范围匹配。拉丁字母不能区分英西语，未评估语义。本轮未调用该外部探测，也未发现常规工作流显式引用。 |

## Signal 网页集成

| 文件 | 阅读范围 | 实际断言和边界 |
| --- | --- | --- |
| `tests/e2e/signal-translation.mjs` | 全文，1–260、261–545、546–793 | 直接加载装配模块，另从 workspace-tools.js 和 app.js 截取处理逻辑。检查本地翻译取消后解锁、链接和邮箱隐藏及还原、肯定回答和隔离重试、缓存键、数字和日语核对、长按、一次授权与过期、输入法事件、手工改稿和底层值不符。继续检查切会话、文件替换、迟到连接状态、中文复核、原生排队、失败后恢复单次查看、整组转发、跨语言修订和全局默认值。末段挂起编辑和图片编码回执，核对重试、恢复停放的附件和实际尝试发送的文件名。事件可信标记、时钟和接口均可由夹具设定。 |
| `tests/e2e/signal-translation-panels.cjs` | 全文，1–230、231–490、491–739、740–978 | 回环页面先运行回复导入，后装入工作台并分段绑定装配脚本。检查复制范围和空白、语音回执、折叠与未读、搜索、谷歌小窗及隔离世界、三档尺寸和明暗主题、快捷填入不发送、断线锁、动图重试、编辑保存和长按、图片编辑、服务切换及迟到城市结果。/full 再装载完整应用，观察本地请求中的目标会话、正文和附件字节，以及倒计时、焦点、旧失败恢复、编辑重试和编码期间未发旧图。图片编辑器影子根为测试改为开放，复制使用合成 DataTransfer，通信截止到本地接口。 |
| `tests/e2e/replies-import.cjs` | 全文 | 共享数据在文件读取期间变更时以新版本合并。坏 JSON、被后选文件取代的慢读取和超限库均不得追加写入。检查 130 条长回复及一条术语导出、清空、回导后逐项一致。当前 Signal 路径从点击的下载锚点截获 Blob，另核名称、MIME、字节和字段，未验证 Edge 实际文件落盘。普通网页路径从 Chromium 的下载流读取。 |
