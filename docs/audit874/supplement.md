# 复核方法、资源与验收限制

## 文件范围补表

| 文件 | 范围 | 审阅要点 |
| --- | --- | --- |
| `.gitattributes`、`.gitignore`、`AGENTS.md`、`CLAUDE.md` | 全文 | 资源补丁按实际行尾处理，旧授权忽略项只排除本地文件。发布规则、依赖边界与本次分支权限逐项核对。 |
| `README.md`、`docs/stability.md` | 全文 | 目标语言、草稿保存、绿色模式、异常退出、发布来源与日周测入口。用户明确要求只用云端。 |
| `global.json`、`Directory.Build.targets`、`BeyondShell.csproj`、`app.manifest` | 全文 | SDK 8.0.408 同补丁线、WinForms 去 WPF 引用、启动锁嵌入与单文件缺包检查、项目排除目录、UI 完整性元数据和普通用户运行。 |
| `.github/workflows/build.yml`、`.github/workflows/stability.yml` | 全文 | PR 的五组合成页面、三档 Signal、性能前置、Windows 真实安装及发布条件。周测失败能令后续七档负载未执行。独立双机负载不会因此中断。 |
| `.github/workflows/audit-874.yml`、`docs/audit874/collect.py` | 全文 | 本轮临时工作流从分支推送运行，只读云端数据，对照两个确定提交，始终留存异常；归档不把静态覆盖或转录当作通过。 |
| `tests/e2e/audit-load.cjs`、`tests/e2e/multi-page.cjs`、`tests/e2e/stability-run.cjs`、`tests/fixtures/random-input.cjs` | 全文 | 提交前后每条事件与草稿序号，固定随机种子，分离空闲、滚动、输入与关闭阶段，失败路径仍保存驱动日志。 |
| `tests/e2e/performance-pairs.cjs`、`tests/e2e/performance-evidence.cjs`、`tests/performance-budget.cjs`、`tests/stability-registry.cjs` | 全文 | 样本数、平台分布、重算分位数、释放浏览器目标、持续增长、P0 锚点与截断输出。30 页和 50 页另有成对预算。 |
| `tests/test_eval_score.py`、`tests/win/media-format-real.mjs`、`tests/media-format.cjs`、`tests/panel-services.mjs` | 全文 | 缺失单位和配置、零成绩与分母，缺失样本和媒体失败边界，管道关闭与重试。 |
| `tests/e2e/settings-layout.cjs`、`tests/e2e/host-loading.cjs`、`tests/e2e/personalization.cjs` | 全文 | 更新、帮助与锁屏提示，窗口切换和序号、焦点与菜单、同一窗口 100 次切页不重建，图片导入、快捷方式、主题、重载与 Signal 标志。宿主为合成接口。 |
| `frontend/runtime/messages.js`、`frontend/runtime/bridge.js`、`frontend/runtime/callbacks.js`、`frontend/runtime/storage.js`、`frontend/runtime/fetch.js`、`frontend/runtime/apis.js`、`frontend/runtime/shell.js` | 全文 | 注入前后请求时序、快照、异步返回、断联、存储隔离和调用者边界。 |
| `frontend/home/icons.js` | 全文 | 仅对脚本逻辑，包括存储回退、属性写入、内置域名和默认首字母。内嵌图标字节按生成资源单列，不做商标校勘。 |
| `tests/e2e/runtime-queue.cjs`、`tests/e2e/inject-host.cjs`、`tests/e2e/replies-import.cjs`、`tests/e2e/prompt-budget.cjs` | 全文 | 宿主合成回执、同步异常释放、导入冲突、超限恢复。Signal 从实际链接读取 Blob，网页端验证落盘。 |
| `frontend/workspace/updates.js`、`src/Core/Core.Release.cs`、`src/Core/Core.ReleaseCheck.cs`、`src/Modules/FastDownloader.cs`、`tests/launch/TransportChecks.cs` | 全文 | 自动轮询、取消重试、最新及指定链接、校验、断点和部分文件。浏览器启动、复制按钮由模拟接口返回，无真实剪贴板操作。 |

## 资源与先前失败

- [正式构建第一次](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53086128526/attempts/1)在 50 页发送 P95 243.60 → 282.05 ms 未过，[第二次](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53086128526/attempts/2)通过。两次都留存，[对照摘要](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53091053356/job/164402446388)。195.40、55.35、5.76 ms 与约 1848 MiB 是历史线索，不作为不同主机的直接分母。
- [原标签本轮周测](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53090681035)完成 100 个种子、12 页各 834 轮，匿名内存增长触发周测，后面的标准负载没有执行。[无筛选摘要](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093292993/job/164409548727)后半程私有 791 → 901 MiB，增长 13.91%，匿名 840 → 949 MiB，RSS 2331 → 2440 MiB，JS 82 → 86 MiB，监听器 4732 → 5214，节点 43352 → 44489。
- [进程和回收探针](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53093449750)比较固定函数和原有宿主应答，350 轮时渲染器 638/634 MiB，结束后单独采样回收为 417/417 MiB，关页后所有进程 88/88 MiB。没有支持修改实际注入协议的证据。[堆引用](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53095496715/job/164416431600)和[保留路径](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53096190442/job/164418620629)显示部分旧段落、换行和文本经浏览器原生节点持续可达。编辑历史可能有关，未证明单一根因。诊断在最后测量之后才请求回收，实际长测中没有插入回收、重载或冻结。不能靠清空撤销栈掩盖增长。
- 已定位的对象问题分别处理。8 个旧配文行存活数从 8 到 0，销毁 256 个目标后导航和固定页记录从 257 到 1，客户时钟打开与关闭时从 2 与 1 到 1 与 0，网页桥大帧回落见 BR-7。上述对象的改善不能换算成总进程内存改善。
- 扩展九档在每台机器固定执行四对 AB、BA、BA、AB。A、B 使用各自打包脚本构建，两个版本用同一驱动和相同页面数量、交互、确认与滚动屏障。每档重新开页，关闭后复核 CDP 目标和上下文。同一次九档复用浏览器进程，标准七档逐档重启进程。测量设计不同，分开判定。额外两档无历史预算。第 1 页的 P95 与最大值可能相同。输入分解、各路由与长任务见逐轮日志。空闲 CPU 是两秒窗口的进程 CPU 增量。work 是模拟宿主请求数、峰值与积压，无法表示公网或 Win32 的真实队列。
- 每台长测机交替跑两个版本，两台采用相反顺序。按第 450 至 834 轮实测私有内存，以 10% 为独立目标，既有持续增长检查另行保留。浏览器切换用 bringToFront 到命令完成的时间，不能换算为 Win32 嵌入窗口的屏幕出图时间。RSS 含共享页，不能视作独占。
- 早期失败的证据保留在 jobs.csv 和 logs。包含云端日志控制字符读取、阶段提交缺少客户时钟入口、暂存目录和 POF 夹具错误、未打包即跑单测、个性化测试缺外部 zip。均补齐条件后验证。空上传控件的两次失败没有跑到换图步骤，分别建立控件与换图反例。更新修复中遗漏启动时已经下载的状态，经反例后继续修正。Edge 的文件回导成功后仍出现辅助目标关闭异常，拆分上下文未解决，直接请求 blob 地址也失败。最终在网页桥截获实际下载动作和同一 Blob，另在独立网页验证实际下载，见[面板回放](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/53096748728/job/164420354740)。Ubuntu 26.04 不兼容额外诊断用 Playwright 1.57.0 的依赖安装器，改在 Ubuntu 24.04 上对照两个版本，保留原失败。正式门禁不换版本。首次预检汇总时选用了早期仅含 pilot.log 的九档探针，缺少后加的 measurements.json，预检报错。最终汇总只读取同一候选提交的完整配对输出，缺测将进入 archive-gaps.json。

## 架构、复核和未覆盖的风险点

1. 拆分后的公共核心仍依赖加载顺序和闭包。此次收拢纯媒体与配文的附件身份比较、客户时钟和行级操作、宿主主题样式清理及持久化回退。原生编辑与安全框保留不同入口，校验终点沿用宿主 verifyDraft 和同一次最终事件。未改变双世界隔离、CDP 时序、配文稳定窗口或安全策略。宿主 partial class 仍共享选择、窗口和进程状态，增加的是所有者与代次检查，未整体拆分。
2. 桌宠、电脑排查、体检和授权码的入口与构建资源按调用关系检查。旧配置兼容字段、忽略规则、针对移除的断言和旧面板回退仍有用途。旧主题中的重叠 CSS 与可能未加载的资源见 bridge2.md。动态路径及整目录复制不能排除所有消费者，未批量删除。安装器及 Node 回退读取的工具和兼容目录保留。
3. 相互独立的模块审查后按差异重走触发路径。二次复核补到原生编辑长按、桌面附件、选中态、手改和撤销、临时缺联系人、旧弹窗及锁屏、旧版本就绪和已有传输等旁路。复现时以未修路径或独立原包为准，早期开发分支可能已有其他模块改动，不能将所有失败都标为同一原始提交。详情分散在 reports 下的模块补表及各历史表。所有分支推送和复核时间见提交清单。
4. 真实浏览器在线改版、聊天账号及网络送达、外部翻译质量、真实桌面客户端交接、物理设备录音、系统剪贴板、真实断电、低磁盘和外部进程的最后写入竞争、长时间跨屏与系统级钩子崩溃均不能由合成断言推断通过。公共发布、外部模型评测写回、真实升级用户资料和所在机器上的验证均未执行。
5. 无统一业务评分定义。不换算主观分数。发送安全看保护回调和正常对照，正常聊天看实际页面输入与恢复，内存看私有及回收，流畅度和切换看成对尾延迟，架构看逐项依赖与实测对象，数据看锁定、重试与恢复，长期稳定性看种子、提交与资源。缺少专门测量的现场项目标记为未验证。
