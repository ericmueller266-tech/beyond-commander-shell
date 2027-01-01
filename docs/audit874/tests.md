# Build 874 顶层 JavaScript 测试审查

每行按本轮实际阅读范围登记，行号以审阅时工作树为准。顶层另有六个文件已单列。performance-budget.cjs 和 stability-registry.cjs 由总审查人复核。audit-hardening.test.cjs 和 release-version.cjs 见[宿主测试](host-tests.md)，translation-cache.cjs 见[桥接二审](bridge2.md)，translation-dialogue.cjs 见[发送二审](send2.md)。测试源代码可证明设计的断言，实际运行及版本结果见总报告。浏览器集成例见[浏览器与页面集成测试审查](browser-tests.md)。

## 发送和写入安全

| 文件 | 范围 | 断言及缺口 |
| --- | --- | --- |
| `tests/adapters.cjs` | 全文 | 从两类打包脚本截取适配器，按注册表展开代表 URL，核对七个函数、显式发送模式、TextNow 重查容器只读两次布局、兼容世界及 MAIN 无 sourceURL。比较 manifest 时过滤 badoo.com，不能据此证明其完整注册范围。 |
| `tests/composer-scope.cjs` | 全文 | 模拟引用 ID、遮挡弹窗、输入值变化后异步写入令牌失效。Signal 短暂、阅后即焚、错会话消息不入库，编辑和过期页缓存失效。中文气泡完成标志与缓存键按目标语区分。 |
| `tests/send-gate.cjs` | 全文 | 在 VM 内以注入依赖和对象引用模拟校验及派发。逐阶段核按钮、提交、回车单次许可、事件阶段、模型变化、断线与取消、空媒体、录音、人工确认及政策改变。核输入法 99/100ms 边界和脱离编辑器 WeakRef，真实派发看平台 E2E。 |
| `tests/write-checks.cjs` | 全文 | 宿主检查与编辑稳定并行，验 80ms 前不完成、同步粘贴模型证据、异步或忽略粘贴轮询、清空后多次复读。改稿或换聊天抛错。延时由模拟 sleep 记录，不是实测耗时。 |

## 工作台、诊断及媒体

| 文件 | 范围 | 断言及缺口 |
| --- | --- | --- |
| `tests/close-choice.cjs` | 全文 | 从构建取 askQuit，以假 API 检查锁状态优先于记住的退出操作，取消、确认及记住选择，托盘不可用恢复提问，名称与重置对应当前标题。 |
| `tests/compact-script.cjs` | 全文 | 压缩前后 VM 求值相同，核 Unicode 正则、自动分号插入、模板原样、许可及宿主边界、非法语法。样例要求保留现有 sourceURL，MAIN 是否无 sourceURL 另查构建产物。 |
| `tests/diagnostic-privacy.cjs` | 全文 | 模型快照别名和差异警告，三个自设敏感标记清除，二次清洗幂等，保留失败类别和长度。未遍历所有诊断出口或所有标记形态。 |
| `tests/eval-run.cjs` | 全文 | 预加载假 fetch，子进程离线写一条，续跑不重复，拒非法分片、重复行和版本差异且不改存量。未跑真实服务或多进程同时续写。 |
| `tests/listen-install.cjs` | 全文 | 截取录音面板，假定时器和宿主返回安装状态。连点安装一次，进度中禁录，失败可重试，旧 run 的失败不得覆盖就绪。 |
| `tests/media-format.cjs` | 全文 | 将 media-format 复制至临时 ESM 包，用假 runProcess 迫使 libx264 失败后 h264_mf 限帧 60。检查剪辑参数与返回类型，未解码结果文件。 |
| `tests/passkey.cjs` | 全文 | 清单与注册表匹配，管理范围内 publicKey 创建和读取拒绝，其他路径、密码与 OTP 委派且保持原参数对象。模拟 navigator，未接触真实凭据。 |
| `tests/settings-merge.cjs` | 全文 | 抽取兼容扩展 patchSettings 和 mergeById，检查不同页面新增修订共存，删除不覆盖并发新增，同一字段当前编辑优先，其余保留远端。未执行真实并发存储。 |
| `tests/whatsapp-gif.cjs` | 全文 | 抽取 attachWhatsApp，用简化 DOM 模拟 GIF 文档或视频，失效守卫不点菜单，有效仅触发一次附件菜单，核 change 与清理监听。可选 GIF 站点白名单用源码正则验证。 |

## 翻译边界

| 文件 | 范围 | 断言及缺口 |
| --- | --- | --- |
| `tests/retry-deepl.cjs` | 全文 | DeepL 502/503 仅重试一次，取消后不重启，过长 Retry-After、限流、配额、其他服务及定制回复不得触发重试。固定 500ms 后检查。 |
| `tests/translation-entities.cjs` | 全文 | 重复链接、邮件及含查询 URL 隔离与还原，不得把上下文占位符当正文。只含地址、数字及表情跳过。另核本地化金额等价和币种、前导零、重复次数、地址变更。 |
| `tests/translation-health.cjs` | 全文 | 抽取打包函数和 WhatsApp 消息规则，以模拟元素验证搜索框、日期标签、空内容不会标为有消息，真实文字才判聊天。侧栏只限制某一 selector 文本。 |
| `tests/translation-priority.cjs` | 全文 | 队列有百条历史时，草稿、手动提级及回译按顺序优先，重复提级与重复取消无效。恢复历史处理后只核队头。 |
| `tests/translation-review.cjs` | 全文 | translationChecks 截断或缺失需失败，有内容的反义、错金额和错语种在这一层均无提示，仅拦空译文。产物不存在时第二项明确 skip，需以装包后测试结果为准。 |
| `tests/local-translate-accuracy.cjs` | 全文 | 多语言口语参考、本地术语优先及八条上限，区分请求帮忙和请客。金额、日期、网址、重复出现数丢失时重试，检查回声剔除、保留原有标记和共用时间预算。模拟回复不能代表真实模型准确率。 |
| `tests/translation-pipeline.cjs` | 全文 | 5000 行下外层去重父级读取次数、每条一次布局、稳定排序。对照网页和桥接库占位符、域名与数字判断，核草稿及悬停优先、联系人颜色偏好和相同译文提示。 |

## 打包与组件生命周期

| 文件 | 范围 | 断言及缺口 |
| --- | --- | --- |
| `tests/media-drawer.cjs` | 全文 | 旧 worker 未识别操作时保护气泡，升级迁移、清缓存后迟到写入无效。假 chrome 和 fetch 限定回环桥、来源文档和文件 ID，只有缺少 worker 回应才切换 relay。搜索断言核路径和 src，未核实际 q。 |
| `tests/module-boundaries.cjs` | 全文 | 样式顺序、入口生成、共享片段、城市缓存 64/32 上限和 20/30 分钟到期、迟到草稿和保存回执、100 个聊天上限、确认过期、抢占队列、合并布局回调。以独立工厂和假定时器验证。 |
| `tests/patch-inject.cjs` | 全文 | 临时干净构建与仓库产物并用，核两世界一致正文读取、MAIN 私有全局、单次启动锁和兼容资源。VM 验 Badoo 看门狗、档案写失败、样式回收、取消监听、URL 匹配。部分宿主策略仅以源码正则约束。 |

## 时钟、缓存与翻译稳定性

| 文件 | 范围 | 断言及缺口 |
| --- | --- | --- |
| `tests/reply-clock.test.cjs` | 全文 | 旧选中、未知 ID、输入法和遮挡时不启动错误输入提示。网页与合成 Signal 四种发送回执核旧计时器隔离、超时、跳转、BFCache 与页面卸载。GIF 错收件人分支核不影响计时器，未据此证明发送本身被拒。 |
| `tests/stability.cjs` | 全文 | 429 时间单位、限流归属和脱敏，缓存逐出与清库竞争，校验期身份重读，异步粘贴遇到输入法或改稿不重试，废弃设置不能恢复中文授权。另核壁纸停播、250 次成功后中止监听清零及 Badoo 域名和路径限制。 |
| `tests/translate-core.test.cjs` | 全文 | 三份产物检查术语词界和读取开销，按 langid.jsonl 测中文识别。比对本地模板、截断重试、背景回声、多个 AI 家族参数、DeepL 和免费通道格式。离线断言固定样本，无法证明当前外部服务状态。 |
| `tests/web-bubble-history.cjs` | 全文 | VM 配合内存 Map 模拟历史库。100 次重挂共用一次请求、孤立队列上限 40、清理旧监听和跨代回执。按聊天、消息、上下文和目标语恢复，401/429 后换服务重试，临时消息不落盘。 |
