# 发版硬性规则

合并前检查最近一个正式 `build-*` 标签以来的全部改动。会触发正式发布的合并或手动发布，必须据此更新 `tools/assets/update-notes.txt`，并在发布前核对差异。按工作流不触发构建的纯 Markdown 修改、仅运行检查的提交，无需单独改写发布说明。下一次正式发布仍须检查期间全部改动。

- `tools/assets/update-notes.txt` 是软件内更新提示和 GitHub 发布页说明的唯一来源。主仓库和公开下载仓库共用自动生成的说明，不再维护 `dist/release-notes.md`。
- 使用 UTF-8 无 BOM，每行一条，标题与说明之间用一个全角空格（U+3000）分隔。
- 用面向用户的白话中文写清变化和使用影响，禁止提及反破解、加固或内部实现细节。
- 正式发布时，若内容与上一版相同，CI 会阻止发布。仅在明确需要沿用上一版说明时，才可在触发发布的提交信息中加入 `[keep-notes]`。分支检查和 `[checks-only]` 不触发此门禁。

# 代码注释维护规则

- AI 和开发者每次改代码时，必须同步检查改动文件及直接关联处的注释和文件头，按实际执行路径删除或重写已失效的说明。
- 新增或修改注释只写设计意图、关键不变量、边界条件和踩坑原因。禁止记录临时改动流水账或复述代码字面含义。
- 提交前逐文件复核 diff，确认改动处及直接关联处没有与现行代码矛盾的注释。

# 新增网站接入规范

接入新聊天网站时，以下内容都要完成。适配器和回归测试可以并行开发。

1. **新增并注册独立 Adapter**
   在 `frontend/adapters/` 下新增以平台 ID 命名的 JS 文件，在 `registry.json` 中登记同一 ID 和允许的站点及路径。禁止在公共发送、翻译核心里新增或改写平台特判，包括按域名或网站专属 DOM 分支。
2. **声明发送方式和 DOM 契约**
   在 Adapter 中显式声明按钮发送（`enterOnly: false`）或无按钮回车发送（`enterOnly: true`）、输入框与消息节点选择器、联系人标识与会话切换逻辑。无按钮平台必须实现 `isEnterOnly`，不能因一时找不到按钮就改用回车。通过统一接口 `matchHost`、`findComposer`、`findSendButton`、`triggerSend`、`readMessages`、`getContactKey`、`isEnterOnly` 接入 `frontend/core/send-gate.js` 和 `frontend/core/translation-pipeline.js`。必须保留五层防中文保护、宿主 `verifyDraft` 校验和同一事件内的 `bt-final-*` 放行。不得改变 CDP/NativeAOT 注入时序。ISOLATED 和 MAIN 必须继续隔离，MAIN 使用私有 `globalThis`，不得输出 `sourceURL`。
3. **补齐平台 E2E**
   在 `tests/e2e/` 按真实页面结构补齐该平台的防中文和发送回归，至少验证中文原文被拦、译文正常发出、IME 组合与选字不误发。使用构建后的注入包，确保用例由 `.github/workflows/build.yml` 的 `e2e` 任务执行。

## 验证和合并

- 开发中先运行受影响的测试。准备合并时，本地跑完可安全执行的全部测试。相同代码、构建产物和环境下已通过的检查可以复用。允许先推送开发分支并行运行 CI，合并前核对最终提交和本地验证范围。
- 程序改动必须通过当前提交的 E2E、防中文回归、`signal-compat` 全部版本、NativeGuard ABI、安装和运行中升级等必需检查。任何必需检查失败、取消、跳过或尚未完成，都禁止合并。仅当工作流明确排除纯文档变更时，核对文档差异和链接即可。
- 区分自动检查与现场验证。无法安全运行的场景要说明原因和剩余风险。未经许可不接触真实账号、聊天、草稿或剪贴板，不发送真实消息。

## 目录与依赖边界

- `frontend/` 维护工作台（`ui/`）、站点适配（`adapters/`）、发送和翻译（`core/`）、注入入口与兼容扩展（`inject/`、`patch/`、`send-guard/`）。直接修改源码，禁止在构建期对 `payload/resources/app/patch` 叠加字符串补丁。
- `tools/build-patch-bundle.cjs` 从 `frontend/` 生成双世界注入包、桌面入口和兼容目录。安装包必须保留 `resources/app/patch/contentscript/` 和 `resources/app/patch/background/`，供未迁移的环境加载扩展。`installer/Prepare-SignalBridge.ps1` 还要读取 `contentscript/bt-translate-core.js`。
- `tools/` 中的 `prepare-signal-node.cjs`、`prepare-workspace-ui.cjs` 的 `signal` 模式及其依赖（含 `translation-opener.cjs`、`translation-entities.cjs`、`translation-limits.cjs`、`send-safety.cjs`、`prepare-bubbles.cjs`、`reply-clock.cjs` 和 `signal-*.cjs`）、`prepare-panel-services.mjs`、`signal-panel-entry.cjs`、`Precompile-AddType.ps1` 和 `ffmpeg/build.sh` 仍服务于 Signal 网页桥或安装包，禁止误删。清理工具前必须沿安装脚本和工作流核对直接与间接依赖。`tools/assets/update-notes.txt` 按发版规则维护。
- `tests/` 维护 Adapter 契约、发送状态机和翻译管线的单元测试，以及宿主、Signal 网页桥、NativeGuard ABI 和升级回归。`tests/e2e/` 验证打包后的真实事件链，单元测试不能代替平台 E2E。

# 缺陷修复与回归验证

1. **先定位根因，再做最小改动**
   先追踪调用链，允许先写复现用例和不含用户内容的诊断。用证据定位问题，避免用延时或临时补丁掩盖症状。可同步修复同一根因影响的多条路径，不改无关产品行为。
2. **跨层核对契约**
   C# 宿主（`src/`）、前端及注入构建（`frontend/`、`tools/`）、外部资源及 Signal 网页桥（`payload/`、`installer/`）中，变更协议、字段、状态标记或拦截时机时，沿调用链核对各层的相关生产者和消费者。局部外观、文案等不涉及跨层行为的修改，验证实际影响范围即可。
3. **按真实触发场景补回归测试**
   每次修 bug 必须新增或更新对应测试，按问题还原真机编辑器结构、Emoji 节点、换行、引用、React 事件或真实 Win32 窗口切换等触发条件。禁止只用简化假 DOM 或空壳模拟。新入口和旧版回退路径分别验证。产品行为变更时同步更新断言，禁止为了通过测试而删除、跳过用例或降低验证标准。CI 无法完整模拟时，提交说明和最终回复都必须列明“未覆盖的风险点”，不得声称已完全修复。
4. **改发送、输入或窗口逻辑时验证正常路径**
   - 发送与输入要验证普通英文、快捷键、手动确认、登录与手机号关联、验证码、联系人改名和搜索仍按预期工作，绿色模式保持原样。
   - 窗口层级要验证前台交接正确、无响应窗口不卡住主界面、其他后台应用不会被顶到前台。
5. **只在确有决策需要时询问**
   已明确的用户选择直接执行。缺少现场资料时先查代码、构建产物和已有测试，用合成数据隔离复现。区分已证实的缺陷和未确认的现场原因。只有仍涉及未决定的产品取舍、不可逆操作或必要证据不足时，暂停依赖该决定的部分，说明事实、缺口和选项，继续其余工作。
