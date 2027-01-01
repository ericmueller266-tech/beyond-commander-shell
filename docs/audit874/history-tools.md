# 旧版高优先级问题复核补表

按 `tests/fixtures/regressions.tsv` 的关联入口筛选 P0、P1，去掉 tests/e2e、tests/launch、tests/securefile、tests/signal-panel-store、src、installer 及 PowerShell 入口后剩 20 项。表内沿实际调用追到上述目录的实现和补充断言。静态检查当前逻辑和测试内容，未将索引文本存在、合成反例通过当作实机或负载验证。

| ID | 实际实现路径 | 原测试和实际断言或缺口 |
| --- | --- | --- |
| 746-55 | `eval/run.mjs` | `tests/eval-run.cjs` 替换网络响应，首轮输出一行、另写 summary，续跑原文件字节不变且 ran 为零。缺换行时补齐，拒绝重复行、版本不同和六种非法分片，拒绝后仍核对原内容。实现先核对通道、版本和当前分片 ID 再追加。 |
| R04 | `src/Core/Core.UnreadSample.cs`、`src/Core/Core.UnreadCard.cs` | `tests/unread-card/Program.cs` 的 CheckPreviewSource 依次检查首个页面摘要、新页超时退回总数、同页超时保留摘要、两页同增退回总数。Candidate 只接受唯一增量页，Update 在来源改变或不明确时先清空旧摘要，LoadPreview 再查代次。 |
| R11 | `frontend/core/reply-clock.js` | `tests/reply-clock.test.cjs` 对打包网页片段及桥共用源码模拟高度 52、输入框上移、独立表单底边 92 和回位，断言 bottom 为 60、246、60 像素。定位取编辑器、表单及回翻最下边。未做真机 DPI 像素比对。 |
| 769-S4 | `frontend/background/profiles.js`、`frontend/patch/background/worker.js.in` | `tests/patch-inject.cjs` 从构建后的 worker 并行请求，两次首次打开共用落盘标识，写入失败均拒绝并释放 pending，三次再试和重启复用，含失败共写三次。双独立注入页用模拟宿主返回同一 scope，不会额外写入。 |
| 769-T3 | `frontend/translation/model-prompts.js`、`frontend/translation/hymt-response.js`、`frontend/translation/clean-output.js` | `tests/translate-core.test.cjs` 从五种真实模板提取带标记的标题，单独、前后拼接、标签包裹及 CRLF 混入时期待空结果。普通 Earlier 或 Previous messages 开场段落和原文确有同标题时保留。cleanOutput 先经 dialogueEcho。 |
| 779-S2 | `frontend/core/write-checks.js` | `tests/write-checks.cjs` 同步并有依据只等 80 ms，同步但无确认仍等 80、60、160、240 ms，普通粘贴等 60、80、160、240 ms。异步接收先轮询，未接管、忽略、清空分别查等待轨迹。这里是虚拟时间断言。 |
| 779-T2 | `frontend/translation/idioms.js`、`frontend/translation/hymt-response.js` | `tests/local-translate-accuracy.cjs` 检查四类核对或请求保留背景且不出现付款措辞，四种请客场景携带对应参考并排除背景。每种只调用一次并保留原文结尾。断言对象是请求提示，未评价真实模型输出。 |
| 779-D12 | `tools/signal-panel-folders.cjs`、`tools/signal-panel-recovery.cjs` | `tests/win/panel-records.mjs` 对装配后的删除和迁移脚本做嵌套、同级与有效迁移反例。核查嵌套子目录、配置、历史、指针和目标是否被改动，同级 Account2 删除后 Account20 仍在。旧面板另由 `tests/signal-panel-store.ps1` 两种顺序验证拒绝读写，两者均从 signal-import.ps1 进入。实现逐层检查父目录，未凭字符串前缀判定。 |
| 779-D14 | `src/Modules/AiKeys.cs` | `tests/key-recovery/Program.cs` 构造相同 id 不同密钥，Remove 须抛 InvalidDataException，原表文本及旧备份字节不变，stable 参与最终抛错。Remove 在写前调用 All，以 Ordinal 集合检查唯一性。 |
| 779-K1 | `src/Modules/AiKeys.cs` | `tests/key-recovery/Program.cs` 同站域名大小写变化、显式 443 且换路径可留空保存。换域或端口时必须提示重填、两份文件不变，显式重填后回读新值。SaveLocked 还比较 provider 和 scheme，此用例未直接切换 provider。 |
| 779-K2 | `src/Core/Core.V_Main.cs`、`src/Core/Core.W_AiKeys.cs`、`src/Modules/AiModels.cs` | `tests/key-recovery/Program.cs` 在实际程序集反射检查旧 AiScan、Health、HealthIssue 及五个旧方法不存在。启动 IPC 注册未见上述入口。ProviderError 仅读取受限的 429 分类字段并返回固定原因，另有 `tests/launch/Program.cs` 验证 401、429 分类。原锚点未直接断言含敏感标记的错误正文不回显。 |
| 779-L1 | `tests/e2e/performance-pairs.cjs` | `tests/performance-budget.cjs` 将单个顺序一组发送 P95 从 292.7 提至 486.2 ms，增加两条超过 500 ms，须触发 repeated send stalls。再将两侧都设 505，仍按独立硬上限拒绝。 |
| 779-L2 | `frontend/core/write-checks.js` | `tests/write-checks.cjs` 在首个 80 ms 核验等待时确认读取已启动，验证未结束，期间改正文即使模型返回真仍拒绝。另测读取中换正文、换会话和延迟二次确认。该用例只测写入核验，不直接断言最终网页点击次数。 |
| 779-L5 | `tests/e2e/performance-pairs.cjs`、`tests/e2e/stability-run.cjs` | `tests/performance-budget.cjs` 分别对 30、50 页的输入、发送、切换、滚动、CPU、堆和进程等指标注入异常。允许单组噪声，持续退化抛错，发送另有 500 ms 硬阈值。配对比较核对四组 AB、BA、BA、AB 顺序以及每路覆盖数。 |
| 794-M2 | `frontend/core/send-gate.js` | `tests/send-gate.cjs` 子进程执行 endComposition，先断言当前编辑器命中，下一轮显式 GC 后 WeakRef 应为空，新对象不得命中。实现只将结束的编辑器置于 WeakSet，另测 100 ms 边界。此处是 JS 对象回收探针。 |
| 794-G1 | `tests/e2e/performance-evidence.cjs` | `tests/performance-budget.cjs` 伪造发送峰值、插入分段、进程计数、均值和路由均须拒绝。verifyLoad 从原始延时重算均值、中位、峰值、P95 和超时数，核对五段输入及顺序。另测提交相同或检出错误。 |
| 794-G2 | `tests/e2e/performance-pairs.cjs` | `tests/performance-budget.cjs` 一组多一条慢发送可过，两组新增则被 recurring tail 拒绝。一路持续从 200 变 350 ms 被拒，恢复其中一组可过。路由门槛为每一组都超过原值的 1.25 倍再加 40 ms。 |
| 794-G3 | `tests/e2e/performance-evidence.cjs`、`tests/e2e/stability-run.cjs` | `tests/stability-registry.cjs` 生成 834 轮序列的首轮、每 50 轮和末轮资源样本，缺首轮拒绝，预热后小步增长允许，Linux 上匿名或私有内存后半程持续陡升均拒绝。另测截断日志、缺少保留堆、未释放页面。 |
| 794-G4 | `tests/e2e/multi-page.cjs`、`tests/e2e/performance-evidence.cjs` | `tests/performance-budget.cjs` 逐一修改关闭数、上下文及页面目标数均须失败。还拒绝页级样本缺失、长任务数量和时间不一致、未知阶段、滚动未启动及保留堆不符。实际驱动检查浏览器上下文及 CDP page 目标，不能证明渲染进程所有底层内存立即归零。 |
| 794-G6 | `tests/e2e/multi-page.cjs`、`tests/e2e/performance-evidence.cjs`、`tests/e2e/performance-pairs.cjs` | `tests/performance-budget.cjs` 缺 privateMiB、原始计数与汇总相差 1 MiB、两档持续增加均须拒绝。Linux 采集各进程 Private_Clean 和 Private_Dirty，合计后记样，配对阈值 1.04 倍加 10 MiB。后半程持续增长另由 `tests/stability-registry.cjs` 的 Linux 分支覆盖，Windows 工作集和句柄是另一口径。 |

当前 `.github/workflows/build.yml` 有顶层 Node 通配运行、分组回归、未读卡和密钥程序集测试，以及 Signal 装配脚本入口。`.github/workflows/stability.yml` 单列性能门禁单测。这里的性能用例检查门禁能否检测合成退化，实际负载数据、环境、执行状态及异常须另看对应云端作业。
