# 出海指挥舱开发交接 · 2026-12-12

## 发布前自检

用户要求先自检到没有已知问题再推包。提交消息含 [checks-only] 时 main 工作流完整跑测试、编译、安装、升级，不执行发布、发布校验或公开同步。不要用未带标记的修复提交试跑。360 已在发布前取消；361 仅自检发现 translation-bottom.cjs 的底部偏差 234 px。改为按滚动容器合并同批变化，通过上次位置区分滞后滚动事件与用户向上翻。新增连续多帧变高测试并保留原断言。已增加生成后 GV 消息初筛和二次筛选联测，及 Chrome 中文组合输入紧跟标点的测试，避免仅测试辅助函数。

## 359 后第二轮修复（优先于下方旧记录）

- tools/assets/parallel-download.js 回退时区分文件与网页。只有原链接指定 download 且服务器确认文件类型时才沿用下载名。检测到重定向、HTML 或错误时以普通链接打开。已在本机 HTTPS 验证普通链接、显式下载、302 跳转到登录页及普通小文件的原指定文件名。仍需客户环境复测登录态、代理和下载站点差异。
- Core.B_Win32、Core.F1_Tabs 和 Core.R_Theme 调整浏览器停靠、切换与遮罩的 NOOWNERZORDER；跨窗口切换先检查双方 owner，跳过自身定位和借用置顶窗口层级。重点在多应用叠放、快速切换账号、时区菜单和跨屏拖动时验证，尤其关注一体机。
- tools/prepare-experience.cjs 的 voiceBody 读取实际 DOM 的可见文本，按块元素和 br 换行，附件内保留 caption、figcaption。compositionFilter 在 30ms 内按同一编辑器交叉事件与短时内容指纹去重，不保存正文。tests/e2e/parallel-download.cjs 有对应回归场景。GV 仍需用客户实际 DOM 验证。

## 正式版 67.0.359

[GitHub Actions 359](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/49001828387) 全部通过，包括普通用户首次安装、运行中升级和发布摘要校验。[正式发布页](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-359) 对应源码 8125a8136a34cf7e921864752250a5d11f2c7d08，安装包 SHA-256 为 9e2a60d3a46a340258b79ef3a1369203cf55c2885e701d1ef4d1f73af370e81d。本次 RELEASES_TOKEN 仍未配置，独立公开仓库跳过同步。

- Core.O_Lift 将手势与起始账号绑定，结束时同步清理，并用序号阻止旧回调影响下一次拖动。Core.D_Nav 在隐藏测量失败时保留 3 秒冷却，常规轮询仍继续，后续重新显示可重试。复测拖动中切账号、连续两次拖动、弹窗焦点，以及启动时切账号。
- 下载改成仅同源并沿用浏览器登录状态，低内存或未报告内存的设备同一时间一个加速任务、两路、8–64 MiB，其他设备最多两任务、每个四路、8–128 MiB。超出范围走原生下载。旧版“不带 Cookie、512 MiB”已失效。tests/e2e/parallel-download.cjs 覆盖同一 URL 按会话返回不同文件、超限回退、乱序合并与实体变更、IME 提交去重、GV 图文正文。
- 桌宠漫游位置读写均使用当前显示器工作区。tests/pet 增加拖动后隐藏再显示位置断言。输入法去重仅针对同一编辑器 30ms 内两类等长交叉提交事件，不保存正文。GV 测试使用模拟页面结构，请在客户实机复测实际 DOM。
- 工作流链接见 [正式构建](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/workflows/build.yml)。注意独立公开仓库需要 RELEASES_TOKEN。

## 正式版 67.0.358 已发布

[构建 358](https://github.com/ericmueller266-tech/beyond-commander-shell/actions/runs/48996790076) 的 ffmpeg、e2e、Windows build 全部成功。正式源码提交 5bd3f5e1fa6eaea834dce10a2a7fc779eaf08ae1。[正式发布页](https://github.com/ericmueller266-tech/beyond-commander-shell/releases/tag/build-358) 的 BeyondCommander-Setup.exe 为 136226603 字节，SHA-256 为 8199806e8842440d1288de0fad78c1ca47e8c0d6bb3bf57daea0121eb814ea79。安装和运行中升级、上传后摘要校验均通过。**独立公开仓库没有同步**，日志明确提示 RELEASES_TOKEN 未设置。下次公开分发前先处理凭据，不要直接重跑已发布的同名标签。

GitHub 的 Windows 加密测试通过。受限本地环境曾出现 DPAPI 错误码 2，代理测试改用内存中的虚拟密钥和本机模拟 SOCKS5 服务，认证、域名传递、拒绝连接、不同 API 隔离均通过。尚未使用真实服务计费或在客户一体机上验证。下载引擎直接由项目源码实现，不依赖 aria2、Neat 或外部下载进程。下载测试验证文件一致性，未测试公网提速倍数。

## 开发方式

用户指定直接在 main 推进正式版，用 GitHub Actions 验证并发布。不要另开测试版。基线 build-356、702885c7，界面基于工作流锁定的 payload 954ab0eb。改界面请改 tools 的生成步骤，不能只改临时生成的 JS。正式构建编号以 Actions 的 run_number 为准。日志和客户截图保留在本地，不要提交。

## 窗口问题优先回归

诊断包 20261211-0949 和 commander.log 对应美东 09:48:38.990，出现 own bar measure timeout ads switched away。原本在开始测量时就记成测完。Core.D_Nav、F1_Tabs、Tab 现在区分测量进行中与完成，切走后重新测。需在 150% DPI 下连续开多个 AdsPower 环境，刚出加载动画就切账号，再切回。检查原生标签栏、窗口边缘、白屏、焦点及中文输入法。日志只能证实测量中断，尚不能证明所有露框原因相同。

Core.O_Lift 先降为子窗口再隐藏，定位时保留所有者层级。Core.T_Menu 收起前检查前台归属。复测时区菜单后点击网页、外部应用、拖动、最大化和跨屏，检查其他应用的最小化状态。低配一体机和笔记本分别跑 100/125/150/175% 缩放，验证授权页和玻璃边。未关闭 Windows 全局功能。

## 功能范围

- 托管 Chrome、AdsPower、比特启动参数启用 ParallelDownloading 并请求禁用浏览器翻译提示。仅重新启动的兼容内核有效。Core.R_Theme 在浏览器连接时指定用户目录下 Downloads/出海指挥舱。验证并发重名、需登录附件、无法分段和各自代理。Neat 仅提供官网及扩展入口，没有捆绑、提取或自动安装第三方程序。若需默认 Neat，先确认厂商集成方式和再分发授权。
- tools/prepare-experience.cjs 在已有生成步骤之后处理 GV 文本筛选、标签右键结构导出、玻璃边、桌宠。用户提供的 GV 参考是展示层，没有真实消息 DOM。需要在英语、西语界面验证纯文字、纯图片、图文混合、本人消息和读屏文本。结构报告排除正文、输入值、完整 URL，保留主机名和部分 class，分享前检查。仅当前顶层页面和开放的 shadow root。
- AI 密钥编辑器提供 SOCKS5，凭据随密钥经 SecureFile 存储。按请求内实际 API key 识别，重名密钥存在代理时拒绝歧义。覆盖主程序转发的翻译、桌宠、AI 排查。未覆盖独立 Signal 网桥直连及不经过主程序的接口。用自有测试端点实测认证、错误密码、无代理通道和请求出口。禁止记录真实客户密钥或代理密码。
- 自定义桌宠接口选择首页已存的 OpenAI 兼容自定义服务，需 HTTPS、图像编辑接口和 b64_json PNG 返回。选服务后再选照片。空描述沿用 Q 版，图像固定四格，AI 动作八帧。ZIP 仅含 pet.json 和 spritesheet.png。点击、待机、拖动和漫游随动作导出。角色成长计数存在本机 pet-state.json，跨桌宠共享，不随包导出。受支持页面只上报输入事件字数，不保存原文，粘贴不计。1000、5000、20000 字变化体型和装饰。不是重新生成多套角色。动作名包含“绕屏”或“全屏飞”触发约八秒沿所在屏工作区飞行，“喷火”触发独立透明特效层。尚无通用粒子编辑器。复测拖动中断、锁屏、休眠、低配机器负载和中文输入法计数。

## 验证

本地对选定源码运行 dotnet build、tests/pet，使用固定 payload 执行 prepare-wa-contacts、prepare-workspace-ui 和 build-patch-bundle。tests/e2e/pet-actions.cjs 用本机 Chrome 运行，增加 ZIP 导出后重读并验证动作、预设和不带密钥。完整正式版结果查本次提交的 GitHub Actions 与 Releases。优先处理失败的 job，再继续实机回归。不要把构建成功当作实机复现通过。

## 内置下载引擎与构建记录

357 因 tests/e2e/personalization.cjs 仍查找原来的 Q 版按钮而中止，未发布。随后同步测试标签。用户明确要求下载引擎源码内置，不附带第三方下载进程。Core.Downloads.cs 调度每个任务最多四路、整机最多两任务，tools/assets/parallel-download.js 在浏览器隔离上下文走原浏览器网络，按 4 MiB 分段，核对强 ETag、Content-Range、长度和顺序。适用正常注入的顶层 HTTPS 页面、同源无参数链接，明确 download 的受支持文件和直接压缩包链接，8–512 MiB。探测不带 Cookie。其他下载由浏览器处理。绿色模式不注入。关闭源标签会中断合并前的下载，暂不支持跨重启续传。测试 tests/e2e/parallel-download.cjs 用真实浏览器和模拟调度验证乱序分段、版本变化回退、临时链接绕过，仍需实机验证大文件、断网、取消、登录和代理。
