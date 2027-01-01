# 其余历史问题复核补表

沿用 [高优先级补表](history-tools.md) 的关联入口范围。核对 `tests/fixtures/regressions.tsv` 中 26 条 P2、7 条 P3、1 条构建失败、4 条回归，含本轮补入的 874-G1 至 874-G6。按测试代码中的实际断言和当前实现说明静态复核结果。共用夹具和重复索引不折算为独立通过次数，云端执行情况另查对应提交的作业。

| ID | 实际实现路径 | 原测试和实际断言或缺口 |
| --- | --- | --- |
| 746-31 | `frontend/core/productivity-tools.js` | `tests/translation-review.cjs` 强制缺少目标函数或截断函数体时报错。独立的产物测试检查 translationChecks 只提示空白，非空时数字、否定和语言不符也返回空数组。这一层不负责语义校验。缺少 wbx-translate.js 时产物测试会跳过。 |
| 746-45 | `installer/media-format.js`、`src/SignalBridge/BridgeMediaFormat.cs` | `tests/win/media-format-real.mjs` 对 Node 装配版用 MP4、WebM、GIF 分别转整段和裁剪片段。GIF 断言 GIF89a 和至少两处控制扩展字节，弱于生产代码按图像描述符计帧。MP4 检查 ftyp，原样 MP4 除外，失败仅警告。工作流生成三个样本，874-G6 增加格式齐全检查。此脚本未强制失败后再试，未直接跑 C# 路径。 |
| 746-56 | `eval/run.mjs` | `tests/eval-run.cjs` 用离线响应检查首次写入一行、重跑 ran 为 0、补末尾换行。六种无效分片、重复记录、版本不符均须拒绝并保持原内容。实现还检查通道和分片所属 ID，未专门交叉两个合法分片。 |
| 746-64 | `frontend/runtime/styles.js` | `tests/patch-inject.cjs` 用 WeakRef 和样式表替身。50 个对象中 49 个回收，一个从断开到重新挂载，样式表数由 50 变 0 再变 1。清理后两次同步只读取两次引用。未观测浏览器实际回收时机。 |
| 746-66 | `src/Modules/DialogCover.cs`、`src/Core/Core.F3_Cover.cs` | `tests/dialogcover/Program.cs` 用独立 WinForms 窗口及 Panel 模拟停靠内容。对端阻塞两秒时检查 600 毫秒窗口内重复请求不超过三次，响应恢复后限时核对层级与隐藏，再停止监听。对应 SHOW、REORDER 监听、延后复查和重复隐藏限流，未操作正式 WebView。 |
| 746-67 | `src/Host/BrandDialog.cs`、`src/Host/BrandControls.cs` | `tests/branddialog/Program.cs` 对深浅主题的四种文本检查内容和按钮容纳、末行墨点或长文滚到最后一行的位置。实现按 DPI 测量，超高正文切到只读滚动控件。测试自身没有强制遍历各档 DPI。 |
| 746-71 | `tools/build-patch-bundle.cjs`、`src/Core/Core.PatchHealth.cs` | `tests/patch-inject.cjs` 在虚拟环境执行双世界脚本，检查页面全局未新增键、chrome、清单及开头的锁。部分注册由 `tests/launch/Program.cs` 另测，模拟绿色脚本拒绝、修复、撤销和不确定注册，核对注册数量与状态，单靠全局变量断言不能证明注册完整。 |
| 746-79 | `eval/score.py`、`eval/variants.py` | `tests/test_eval_score.py` 在两份文件中放入相同的通道、版本和 ID，另造两个同名 COMET 系统。读取重复结果和重复系统均应抛 ValueError，变体比较复用同一读取逻辑。 |
| 746-80 | `eval/score.py` | `tests/test_eval_score.py` 对 N033 参考答案要求字面匹配成功，交换大小写后失败。对应 rule_checks 将保留大小写的字面量与通用小写匹配分开。 |
| 746-81 | `eval/score.py`、`eval/variants.py` | `tests/test_eval_score.py` 两版各有两行，后版缺一条 COMET 分数。要求 n 仍为 2、chrF 两项持平且不报 COMET 配对。实现逐指标检查共同样本完整，变体平均也拒绝不完整分数。chrF 为替身。 |
| 746-82 | `eval/variants.py` | `tests/test_eval_score.py` 两条成功记录 10、30 毫秒的中位数必须为 20。缺少 RSS 时保留空值，另验 2048 KiB 折为 2 MiB。对应 median 和仅在有值时计算的内存峰值。 |
| 749-S3 | `installer/signal-dynamic-port.patch`、`installer/Prepare-SignalBridge.ps1` | `tests/signal-dynamic-port.mjs` 两个回环 HTTP 替身配合临时端口文件，检查装配后文件优先、五秒内发出端口变更事件、文件缺失时拒绝及无文件配置时用固定端口。生产事件触发 recover，测试未验证真实 WebSocket 重连。 |
| 755-T2 | `frontend/core/translation-request.js`、`frontend/core/translation-scheduler.js`、`frontend/core/bubble-storage.js` | `tests/translation-cache.cjs` 模拟清缓存和可选重置，旧调用与合并等待者得到旧结果，新代次请求及后续命中得到新结果，另一请求独立，共启动三次，active 和任务表归零。请求键带代次，调度器禁止过期写入。测试自行推进代次，未点击界面清理。 |
| 761-async | `src/Core/Core.NotificationCard.cs`、`src/Core/Core.ReplyReminder.cs` | `tests/unread-card/Program.cs` 的 RunOnUi 让异步预览保留外层 WinForms 消息循环，开启跨线程检查，异常经任务传回入口。最终断言双行后回复卡上移且两卡不重叠，与 761-WT1 是同一个场景。 |
| 761-W1 | `src/Core/Core.UnreadSample.cs` | `tests/unread-card/Program.cs` 从 A1、B0 变成 A0、B1 时总量不变，随后 A1、B1 只应选中 A。另测尚未确认的下降。对应 ApplyUnreadSample 在总数稳定时更新页面记录，待定下降除外。检查的是下次候选来源，未要求平移瞬间重绘文字。 |
| 761-W2 | `src/Core/Core.ReplyReminder.cs` | `tests/unread-card/Program.cs` 观察原生定位消息，静止状态重排须为零。将回复卡偏移五像素再重排，要求恢复原边界，偏移卡收到请求而静止卡仍为零。对应 Stack 比较窗口现有位置。 |
| 761-WT1 | `src/Core/Core.NotificationCard.cs`、`src/Core/Core.ReplyReminder.cs` | `tests/unread-card/Program.cs` 延迟返回长摘要使预览变双行。重排后回复卡的位移须等于通知卡增高量，间隙为十像素，短摘要恢复原高度和位置，两个阶段都核对打字焦点。 |
| 761-CI1 | `.github/workflows/hymt-variants.yml`、`.github/workflows/translation-eval.yml` | `tests/release-version.cjs` 提取两处写回脚本，替换 git 和 sleep，模拟首次成功、第三次成功和三次均失败，要求退出码分别为 0、0、1。pull 总成功，未制造真实冲突或推送。 |
| 761-T1 | `frontend/translation/idioms.js`、`frontend/translation/hymt-response.js` | `tests/local-translate-accuracy.cjs` 用请求替身读提示词，只有 No me cuadra 含“说不通”提示，Me cuadra 与 Sí, me cuadra 保留上下文且不得附负面提示。未评估模型实际输出。 |
| UX11 | `frontend/core/reply-clock.js`、`frontend/core/events/dispatch.js` | `tests/fixtures/reply-clock.cjs` 由 website-clock.cjs、telegram.cjs 调用，要求倒计时不遮输入、翻译待确认时仍运行且未发送，手动确认后模拟提交恰好一次并结束计时。对应事件通过后才排队完成提醒，不能证明外部服务器收件。 |
| UX19 | `frontend/core/composer/paint.js`、`frontend/core/events/capture.js` | `tests/fixtures/safe-panel.cjs` 聚焦合成消息菜单，跨两次绘制检查安全框和遮挡层可见、文本未动、焦点仍在菜单。Enter 激活菜单并关闭，草稿仍在。未覆盖任意站点自定义菜单拦截。 |
| UX21 | `frontend/core/composer-handoff.js`、`frontend/core/events/capture.js` | `tests/fixtures/safe-panel.cjs` 的 checkNativeResidue 阻塞宿主核验，把焦点移回残留表情的原生框再按 Enter，核验挂起和结束后提交数组都应为空。由 safe-composer.cjs、signal-picker-focus.cjs 分别调用。 |
| 769-F1 | `frontend/core/composer-review.js`、`frontend/core/translate/revision.js` | `tests/stability.cjs` 在虚拟环境检查会话范围和草稿对每份快照各采集一次，写入后正文不符或不可读时抛错且版本不变，成功仍复用原收件人函数，改变归属后判定失效。 |
| 769-M1 | `installer/media-format.js`、`src/SignalBridge/BridgeMediaFormat.cs` | `tests/media-format.cjs` 令 libx264 失败，整段与裁剪分别断言两次编码尝试，第二次为 h264_mf 并有 -fpsmax 60，仅裁剪带 -ss。两份实现对重试均限帧，测试使用 Node 替身，不验证真实编码输出。 |
| 769-L1 | `frontend/runtime/fetch.js`、`frontend/runtime/bridge.js` | `tests/patch-inject.cjs` 共用取消信号，依次完成、失败、再完成和取消，确认终态监听计数归零且取消返回 AbortError。桥的结束路径同步清定时器、监听和待决项。 |
| 769-K1 | `src/Modules/AiKeys.cs` | `tests/key-recovery/Program.cs` 两份合成环境使用同一 deepseek 密钥，首份模型非法、次份有效。首次导入 1，重复导入 0，库内仅余有效模型。对应 Save 成功后才将密钥标为已知。 |
| 769-P2 | `frontend/core/term-match.js` | `tests/translate-core.test.cjs` 在三份脚本中计量 1200 个重复候选的 slice 总长度不超过原长四倍。扩展汉字、补充平面字母、ü、数字、下划线阻止西文词内命中，表情边界及汉字子串可匹配。对应两边各取至多两个 UTF-16 单元。 |
| 769-U6 | `src/Host/BrandControls.cs`、`src/Host/BrandDialog.cs` | `tests/branddialog/Program.cs` 检查深浅主题标题、标签、副文与菜单的边缘像素，切换字体及滚动重建后读 LOGFONTW 质量字节为 4，仍可选中 123。对应 AntiAliasGridFit 和文本框处理 WM_SETFONT 时复制字体。 |
| 769-U10 | `src/Core/Core.UnreadCard.cs` | `tests/unread-card/Program.cs` 在发件人 24、摘要 120 上限附近放入带肤色、旗帜、家庭、键帽等六类组合表情。超界去掉整个元素，恰好容纳时保留。实现按 StringInfo 文本元素长度移动。 |
| 779-T1 | `frontend/core/reply-clock.js`、`tools/reply-clock.cjs` | `tests/reply-clock.test.cjs` 将四类发送回执注入合成 app.js，验证旧成功不关重开任务，失败、会话不符和语音缺少标识均保留，切会话后成功只关闭发起时的任务。captureSend 捕获任务身份，夹具未走完整网页桥。 |
| 775-EM | `frontend/core/composer-handoff.js`、`frontend/core/composer-review.js` | `tests/fixtures/safe-panel.cjs` 与 UX21 同一方法。放开旧表情核验后还须观察到宿主检查空串、原生文本与图片均清空、安全框恢复焦点且不忙。对应 clearWebDraft 清后重新读模型，空手势不得继续发送。 |
| 779-P2 | `frontend/core/translation-preferences.js` | `tests/translation-dialogue.cjs` 统计虚拟环境的 Object.keys 枚举量不超过 4400 的四倍。五个字典分别在 1000、2000、1000、200、200 条时接受，多一条拒绝，另查保留键、幂等和不改原对象。未端到端写入磁盘。 |
| 874-G1 | `tests/e2e/performance-pairs.cjs` | `tests/performance-budget.cjs` 对四组 B 逐组将最后一档的一个样本从 route0 转到 route1，均要求抛出 route coverage。配对器按首组 A 的各页数与各站点样本数比较所有组。所有组同时丢失同类样本的情况须另核原始清单。 |
| 874-G2 | `.github/workflows/build.yml`、`installer/panel-services.mjs`、`installer/signal-translation-accuracy.patch` | `tests/panel-services.mjs` 不在原 *.cjs 通配范围，现已显式列入常规 Node 命令。读取中断返回 400，已销毁响应不再写，关闭管道待决调用返回 503。另提取重试表达式，检查 0、1、130 和缺失时分别为 1、1、130、2 秒。未实连上游。 |
| 874-G3 | `eval/score.py` | `tests/test_eval_score.py` 对 N012 验证紧跟数字的 L、独立小写 l、连字符和复数单位可命中。无单位的 bottle、mL、lb、毫升及千升英文词不得命中。逐条核对各语参考答案及替换成毫升后的失败。对应 contains_term 单位边界。 |
| 874-G4 | `eval/variants.py` | `tests/test_eval_score.py` 只给四个预期系统之一提供结果，断言摘要按顺序列出另三个系统，报告逐名包含缺项。补齐后摘要缺项为空。实现按已有系统的共同样本计算指标，同时单列缺少的系统。 |
| 874-G5 | `.github/workflows/translation-eval.yml` | `tests/release-version.cjs` 从工作流逐段核对 source 一次解析提交，hymt 和 free 都依赖它并引用其输出。report 使用触发提交、记录同一输出，且不得自行查询远程分支。属于脚本文本约束，未启动外部翻译或写回。 |
| 874-G6 | `tests/win/media-format-real.mjs` | `tests/media-format.cjs` 用临时目录构造无样本、仅 MP4 和分别只缺一种格式的五组输入。要求退出 1、逐个列出缺少的格式，无成功或意外转码输出。 |
