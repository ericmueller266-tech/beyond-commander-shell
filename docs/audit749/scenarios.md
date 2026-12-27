# 发送场景核对与现场边界

逐平台的编辑器、入口、附件、表情和会话归属见 [chat.md](chat.md)。这里按需求序号列出直接证据及边界。文件简称默认位于 `tests/e2e/`，浏览器入口加载构建产物。通用事件链复用合成站点，某个平台在矩阵中出现，只能说明对应夹具受测。不能据此认定每一个原生菜单、账号灰度版本和媒体组合都已在所有站点实测。

|序号|场景|证据与范围|
|---:|---|---|
|1|安全框输入与中文隔离|`composer-render` 检查原生框保持空、模拟发送为空。`multi-page` 保留原生旧稿到用户触发核验，`sites-send-safety` 检查中文拦截及输入法。|
|2|目标中文|`cantonese-send --chinese`、`safe-composer` 覆盖切换为中文后发送和切回。Signal 网页桥保留单条人工核对要求。|
|3|日语及粤语|`japanese-send`、`cantonese-send` 核对译文和原文。桌面 Signal 单独走保护。网页桥无粤语目标，日语受假名条件限制。|
|4|英文、数字、网址、标点、表情|`safe-composer`、`sites-send-safety`、`wa-send-safety` 及 `tests/send-gate.cjs` 检查普通正文、标点免翻译和纯表情，未穷举所有混合字符集。|
|5|回车、按钮、快捷键、二次确认|`draft-shortcut`、`wa-language`、`signal-desktop`、`sites-send-safety`、`multi-page`。有按钮和明确的无按钮入口分开验证。|
|6|换行与输入法|`safe-composer`、`signal-desktop`、`telegram`、`tests/fixtures/random-input.cjs` 包含组合、候选回车和继续输入，未操作系统输入法。|
|7|多行、空行、末尾换行、长消息|`composer-render` 用 550 行测布局，`safe-composer`、`wa-send-safety` 检查 Lexical 段落、空行和最终正文。未测试真实服务器字数上限。|
|8|残留原稿、表情、译文|`safe-composer`、`multi-page` 和 `LaunchSmoke --send-guard` 复核原生残留、可见值与模型不同步，清不掉时不提交。|
|9|安全框为空|`safe-composer` 验证旧稿、空编辑、已清空但仍有模型输入等情况，保留独立媒体入口。|
|10|聊天切换、草稿恢复|`sites-send-safety`、`safe-composer` 覆盖复用编辑器、同号不同账号、查询参数、路径和历史回退，`crm-no-loss` 额外确认旧资料。|
|11|在途请求、账号、目标切换|`wa-language`、`signal-desktop`、`signal-translation-panels`、`sites-send-safety` 及翻译管线单元检查迟到结果和目的地。|
|12|发送后继续输入|`safe-composer` 检查 WhatsApp 发送后真实键盘下一键、延迟焦点与输入法，`signal-picker-focus` 单独检查选择器。|
|13|用户主动移焦|`safe-composer`、`wa-login-guard` 验证用户移至搜索、资料编辑时放弃恢复。Win32 前台切换另有未通过项。|
|14|原生表情|`multi-page --all` 同一面板连续选两次，检查安全框和原生状态，另测 Telegram A/K、Signal 桌面与 WhatsApp 恢复。|
|15|纯媒体、GIF、贴纸、文件、声音|`sites-send-safety`、`safe-composer`、`signal-desktop` 覆盖模拟入口，Signal 媒体和语音任务另做桥接差异。未进行网站实传、真实录音和每站每个原生贴纸菜单实测。|
|16|多图和独立配文|`wa-send-safety`、`safe-composer`、`telegram`、`sites-send-safety` 覆盖相册、图片、视频和 GIF 配文、原正文保留与确认。|
|17|引用、编辑、取消和转发|`edited-draft` 分别由 WhatsApp 和 Signal 调用，另有 Telegram 编辑及通用转发弹窗。有中文字的转发配文受保护，标题与收件人不计正文。|
|18|附件取消、换图和改配文|`sites-send-safety`、`wa-send-safety` 核对 Google Voice 单图按钮和回车、缩略图替换、视频源及相册选择变化。|
|19|定时发送|`safe-composer` 验证明示的原生定时设置按钮可点击，其他可疑发送入口仍受保护。未安排真实定时消息或核对服务端到点投递。|
|20|登录、验证、搜索、改名和普通弹窗|`wa-login-guard`、`wa-send-safety`、`sites-send-safety`、`composer-less-cover` 分别检查页面就绪、早期保护、联系人资料、非聊天输入和无编辑器页面。|
|21|保护未就绪和恢复|站点启动锁测试、`signal-desktop` 心跳失效及续约、`LaunchSmoke --send-guard` 检查恢复后的核验。绿色模式另跑 `green-mode`。|
|22|编辑器、工具栏或页面重建|`safe-composer`、`sites-send-safety`、`translator-single-instance` 覆盖整栏、部分子树、样式重挂和重复初始化。|
|23|翻译失败、超时、取消、断开|`wa-language` 429 与人工重试、`signal-desktop` 保护断开、`signal-recovery`、`tests/translation-pipeline.cjs` 和宿主超时检查。网络回包由测试控制。未切断真实网络。|
|24|重复操作、响应迟到、死锁|`safe-composer`、`wa-send-safety`、`multi-page --all` 及 `--soak=60` 覆盖快速键鼠、输入中改稿、连续确认和延迟重复事件。关闭与退出由桥接队列、进程和页面卸载测试分层覆盖。未做整机通宵运行。|
|25|菜单、引用、联系人和文件名|`sites-send-safety`、`wa-send-safety`、`telegram`、`signal-desktop` 分离待发正文、引用、工具栏和附件描述。无法确定正文或归属时保留草稿。|

## 本地执行约束

- 仅使用隔离配置、本地构建、合成账号、模拟消息和受控请求。测试中的“发送”指夹具接到事件并记录预期正文。
- 选区与听译用内存中的复制替身，Signal 复制事件在独立桌面由测试回调处理。首次将受信事件替换成脚本合成事件时被产品拒绝。保留受信事件检查，改在隔离桌面运行原用例。
- `tests.csv` 的工作流部分按命令去重。工作台单元子集也包含在 Node 全量内。重跑前的失败、定位和复核分列在[总报告](README.md)、[聊天专项](chat.md)、[宿主专项](host.md)和[Signal 专项](signal.md)。
