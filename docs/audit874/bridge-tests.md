# 网页桥装配测试和浏览器夹具复核

此表是源码复核记录。装配命令由 `installer/Prepare-SignalBridge.ps1` 显式调用下列五个 Signal 或语音脚本，检查退出状态。复核时常规工作流的 `node --test tests/*.cjs` 没有包括 `panel-services.mjs`，已提示单独核实云端运行。脚本存在不代表本次已运行。

| 文件 | 阅读范围 | 实际断言和边界 |
| --- | --- | --- |
| `tests/panel-services.mjs` | 全文 | 读取失败返回 400，已销毁响应不写，合成管道关闭后待决调用返回 503。对重试时间直接提取补丁的表达式检查四个值，未重放远端 HTTP 失败。 |
| `tests/signal-dynamic-port.mjs` | 全文 | 通过两个临时回环监听器和临时端口文件检查装配脚本优先读取端口文件、切换事件、文件消失时不猜测及固定端口回退。只确认重连事件和页面发现，未完成真实 WebSocket 重接。 |
| `tests/signal-isolated-context.mjs` | 全文 | 装配后的 CdpClient 配合合成上下文事件和模拟探测。覆盖装载顺序、延迟初始化、歧义撤销、销毁重建、过期回执，拒绝非回环地址、站点同名页面及端口不符。未连接真实 Signal。 |
| `tests/signal-prepared-storage.mjs` | 全文 | 167 个多字节通道接近上限后回读一致。主表缺失、目录嵌套及外部账号重叠均拒绝，成功迁移更新主表和 last-good，外部配置原样保留。输入均来自临时目录。 |
| `tests/signal-recents.mjs` | 全文 | 从装配服务器抽出最近动图服务工厂及请求选择语句，验证局域网隔离、本机重读、重命名失败、损坏数据及重试。两个实例共用临时文件，未真正跨进程并发，也未验证外部网络身份认证。 |
| `tests/speech-upgrade.mjs` | 全文 | 替身探测旧版复用、新版探测失败回滚、中断残留 previous、缺少 DLL。Windows 额外用 Node 子进程验证两类退出码，未执行实际转写或媒体解码。 |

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
| `tests/fixtures/regressions.tsv` | 全文 | 从 746-1 读至 874-T3，核对五列编号、等级、范围、文件和定位文本。多组历史条目指向同一断言，如 761-async 与 761-WT1。独立证据按对应分区的历史表记录，不能按行数累加独立场景。 |
| `tests/stability-registry.cjs` | 全文 | 要求 P0 的来源是 tests 且锚点出现一次，R04 和 R06 也检查唯一性。其余非空定位串主要检查存在，未判断是否经过执行。另验种子轮转、截断或错配输出、资源统计和后段增长。 |

## 第三方和二进制

| 文件 | 阅读范围 | 依赖和使用边界 |
| --- | --- | --- |
| `tests/fixtures/fflate.js` | 全文 | 第三方压缩版，按字符 1–16500 和 16501–32665 分段。区分同步与工作线程实现，跟到 ZIP 中央目录、过滤器及解压分配。personalization.cjs 只以 unzipSync 读取装配 ZIP 的 HTML 与样式，无需执行桥账号脚本。未审计第三方发布来源。 |
| `tests/fixtures/fflate.js.LICENSE` | 全文 | 第三方 MIT 许可和署名，需随依赖保留。 |
| `tests/fixtures/wall.webm` | 二进制，仅核对引用 | video-wallpaper.cjs 读取后通过文件控件送入动态壁纸预览，并检查共享、透明度、静态图和缩放暂停。未在本机解码或播放。 |
