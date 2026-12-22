# 发版硬性规则

每次向 `main` 合并或触发非 `[checks-only]` 的正式发布前，必须检查最近一个 `build-*` 标签以来的全部改动，并据此更新 `tools/assets/update-notes.txt`。合并前核对该文件的差异，确保说明对应本次发布。

- `tools/assets/update-notes.txt` 是软件内更新提示和 GitHub 发布页说明的唯一来源。主仓库和公开下载仓库共用自动生成的说明，不再维护 `dist/release-notes.md`。
- 使用 UTF-8 无 BOM，每行一条，标题与说明之间用一个全角空格（U+3000）分隔。
- 用面向用户的白话中文写清变化和使用影响，禁止提及反破解、加固或内部实现细节。
- 正式发布时，若内容与上一版相同，CI 会阻止发布。仅在明确需要沿用上一版说明时，才可在触发发布的提交信息中加入 `[keep-notes]`。分支检查和 `[checks-only]` 不触发此门禁。

# 接手与复审

- 先核对目标提交、分支和最近的正式标签。区分已发布版本、当前分支和待验证的改动。仓库 README、公开下载仓库 README、历史发布说明及 eval/ 报告都可能对应不同版本。更新使用说明时，沿界面入口、实际处理逻辑和对应测试核实，不能把旧文案当作功能依据。
- 网站能力看 frontend/adapters/registry.json 和各 Adapter。九个网页站点、Signal 桌面端、Signal 网页桥分开核对。客户跟进看 crm 标记，群聊翻译开关看 inGroupChat。绿色模式不提供翻译和发送保护。
- 发送审查先读 [回归矩阵](tests/chinese-media-regression.md)。区分是否需要翻译和是否允许发送。纯外语可跳过翻译，仍要核对草稿。旧 payload 的媒体放行规则已失效。
- 核对语音功能时区分网页侧栏录音、原生语音消息发送和 Signal 网页桥转写。侧栏先开始录制再播放。核对 frontend/patch/contentscript/wbx-translate.js.in、src/Core/Core.W6_Listen.cs 和 tests/e2e/ 下的 listen-pane.cjs、wa-bare-ids.cjs。后者还检查消息下没有旧转写按钮。
- 公开使用指南在 [下载仓库](https://github.com/ericmueller266-tech/beyond-commander-releases) 的 README.md 中独立维护。发布说明由工作流生成，不能覆盖使用指南。构建后核对 resources/app/ui/app.js 的弹窗内容与更新文件逐行一致。build-680 的工作台沿用了 build-669 的旧文案，审查该版本请以对应标签下的更新文件为准。

# 代码注释维护规则

- AI 和开发者每次改代码时，必须同步检查改动文件及直接关联处的注释和文件头，按实际执行路径删除或重写已失效的说明。
- 新增或修改注释只写设计意图、关键不变量、边界条件和踩坑原因。禁止记录临时改动流水账或复述代码字面含义。
- 提交前逐文件复核 diff，确认改动处及直接关联处没有与现行代码矛盾的注释。

# 新增网站接入规范

接入任何新聊天网站必须依次完成以下四步。

1. **新增并注册独立 Adapter**
   在 `frontend/adapters/` 下新增以平台 ID 命名的 JS 文件，在 `registry.json` 中登记同一 ID 和允许的站点及路径。禁止在公共发送、翻译核心里新增或改写平台特判，包括按域名或网站专属 DOM 分支。
2. **声明发送方式和 DOM 契约**
   在 Adapter 中显式声明按钮发送（`enterOnly: false`）或无按钮回车发送（`enterOnly: true`）、输入框与消息节点选择器、联系人标识与会话切换逻辑。无按钮平台必须实现 `isEnterOnly`，不能因一时找不到按钮就改用回车。通过统一接口 `matchHost`、`findComposer`、`findSendButton`、`triggerSend`、`readMessages`、`getContactKey`、`isEnterOnly` 接入 `frontend/core/send-gate.js` 和 `frontend/core/translation-pipeline.js`。必须保留五层防中文保护、宿主 `verifyDraft` 校验和同一事件内的 `bt-final-*` 放行。不得改变 CDP/NativeAOT 注入时序。ISOLATED 和 MAIN 必须继续隔离，MAIN 使用私有 `globalThis`，不得输出 `sourceURL`。
3. **补齐平台 E2E**
   在 `tests/e2e/` 按真实页面结构补齐该平台的防中文和发送回归，至少验证中文原文被拦、译文正常发出、IME 组合与选字不误发。使用构建后的注入包，确保用例由 `.github/workflows/build.yml` 的 `e2e` 任务执行。
4. **全量检查通过后才允许合并**
   本地跑完可安全执行的全部测试，再推送并核对当前提交的全部 GitHub Actions 检查。必须通过 E2E、防中文回归、`signal-compat` 全部版本、NativeAOT 的 NativeGuard ABI、安装与运行中升级等检查。任何必需检查失败、取消、跳过或尚未完成，都禁止合并。

## 目录与依赖边界

- `frontend/` 维护工作台（`ui/`）、站点适配（`adapters/`）、发送和翻译（`core/`）、注入入口与兼容扩展（`inject/`、`patch/`、`send-guard/`）。直接修改源码，禁止在构建期对 `payload/resources/app/patch` 叠加字符串补丁。
- `tools/build-patch-bundle.cjs` 从 `frontend/` 生成双世界注入包、桌面入口和兼容目录。安装包必须保留 `resources/app/patch/contentscript/` 和 `resources/app/patch/background/`，供未迁移的环境加载扩展。`installer/Prepare-SignalBridge.ps1` 还要读取 `contentscript/bt-translate-core.js`。
- `tools/` 中的 `prepare-signal-node.cjs`、`prepare-workspace-ui.cjs` 的 `signal` 模式及其依赖（含 `translation-opener.cjs`、`translation-entities.cjs`、`translation-limits.cjs`、`send-safety.cjs`、`prepare-bubbles.cjs`、`reply-clock.cjs` 和 `signal-*.cjs`）、`prepare-panel-services.mjs`、`signal-panel-entry.cjs`、`Precompile-AddType.ps1` 和 `ffmpeg/build.sh` 仍服务于 Signal 网页桥或安装包，禁止误删。清理工具前必须沿安装脚本和工作流核对直接与间接依赖。`tools/assets/update-notes.txt` 按发版规则维护。
- `tests/` 维护 Adapter 契约、发送状态机和翻译管线的单元测试，以及宿主、Signal 网页桥、NativeGuard ABI 和升级回归。`tests/e2e/` 验证打包后的真实事件链，单元测试不能代替平台 E2E。

# 防回归与修 bug 硬性规范

1. **先定位根因，再做最小改动**
   沿真实触发路径追到根因再动手。禁止只靠表层补丁、延时或兜底掩盖症状。只改解决问题必需的文件和逻辑，禁止顺手重构、优化无关代码或改变未要求的行为。
2. **跨层核对契约**
   C# 宿主（`src/`）、前端及注入构建（`frontend/`、`tools/`）、外部资源及 Signal 网页桥（`payload/`、`installer/`）中，任一层变更协议、字段、状态标记或拦截时机，都必须核对另外两层的调用方和行为假设，确认三层一致。
3. **按真实触发场景补回归测试**
   每次修 bug 必须新增或更新对应测试，按问题还原真机编辑器结构、Emoji 节点、换行、引用、React 事件或真实 Win32 窗口切换等触发条件。禁止只用简化假 DOM 或空壳模拟。CI 无法完整模拟时，提交说明和最终回复都必须列明“未覆盖的风险点”，不得声称已完全修复。
4. **改发送、输入或窗口逻辑时验证正常路径**
   - 发送与输入要验证普通英文、快捷键、手动确认、登录与手机号关联、验证码、联系人改名和搜索仍按预期工作，绿色模式保持原样。
   - 窗口层级要验证前台交接正确、无响应窗口不卡住主界面、其他后台应用不会被顶到前台。
5. **保持注释与实现一致**
   按“代码注释维护规则”同步删改失效说明，保留解释设计意图、不变量、边界条件和踩坑原因的有效注释。
6. **无法确定时先停下询问**
   遇到产品行为取舍、跨模式冲突或缺少真机 DOM、日志等现场信息时，暂停相关改动，列出已确认事实、缺失信息及可选方案，请用户决定。禁止凭猜测改代码。
