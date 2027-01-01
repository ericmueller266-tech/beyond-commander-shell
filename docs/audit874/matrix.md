# 发送场景覆盖矩阵

注册源 `frontend/adapters/registry.json` 有 10 个网站、1 个桌面适配器。Signal 网页桥单列。表内为云端隔离回放的设计范围，是否执行成功看同一提交的 jobs.csv、summaries 和原日志。每一行仅主张列出的场景。未指明平台的公共测试不能外推该平台有独立覆盖。浏览器收件终点为模拟表单、页面事件或 HTTP 替身。页面 DOM 来源是脱敏夹具，不能证明线上每个版本或网络最终送达。

| 入口 | 输入、确认与收件人 | 附件、编辑或正常使用 | 主要测试文件，省略 tests/e2e/ 及扩展名 |
| --- | --- | --- | --- |
| WhatsApp Web | 中文拦截、英文和表情、翻译后确认、手改、长按与撤销、选字、联系人暂缺、引用变化 | 纯图、多图、GIF、配文，编辑回车与对勾，后台稿、登录、验证码、搜索、联系人、抽屉 | safe-composer、wa-send-safety、wa-login-guard、wa-bare-ids、wa-language、wa-sidebar、media-viewer、edited-draft |
| Messenger | 普通正文和待核验提交，长按期间翻译完成，复用节点换会话 | 原生配文、媒体、非聊天区、列表 | sites-send-safety、route-identity、sites-bubbles |
| Facebook | 消息页与小窗分开，旧输入节点与新路径冲突、按会话回切 | 只在识别的消息区域走翻译，普通控件和表单单独验证 | sites-send-safety、route-identity、sites-bubbles |
| Instagram | 私信路径切换、原生残留、正文保护 | 消息区和非消息区、气泡 | sites-send-safety、route-identity、sites-bubbles |
| Google Voice | 会话、账号路径、输入框重建和按键 | 图片及配文、焦点、停放、旧节点回收和列宽 | sites-send-safety、gv-layout、composer-lifetime |
| TextNow | 号码及线程、普通发送、正文判断 | 附件预览与页面气泡，原生输入变化 | sites-send-safety、sites-bubbles |
| Snapchat | 两个站点入口，键盘提交和候选输入，地址中的收件人标识 | 按路径和草稿核验，不从缺失按钮推断回车 | sites-send-safety、route-identity |
| POF | 收件箱、会话复用、按键与普通发送 | 后台刷新时保留图片表情和无文字的附件 | sites-send-safety、route-identity |
| Telegram K、A | 普通发送、选择会话、输入法、回复目标 | 编辑与附件配文，重建输入区 | telegram、sites-send-safety、sites-bubbles |
| Badoo | 多语言路径、会话与编辑器复用、移动到另一联系人 | 聊天入口与普通页面分离 | badoo、route-identity、sites-send-safety |
| Signal 桌面 | 默认和 DeepL、Quill 正文、原生编辑、选字、不可确认时还原 | 纯附件及配文、换图、引用、动图、断联，官方安装文件另做兼容探针 | signal-desktop、edited-draft、signal-picker-focus、signal-entry |
| Signal 网页桥 | 独立输入区、按住后译文到达、编辑与取消、回执交错、重试 | 重编码、停放图、空及带字动图、换引用、旧回复与术语备份 | signal-translation.mjs、signal-translation-panels、replies-import、tests/signal-panel-store |

## 按场景查找

- `sites-send-safety` 同时覆盖中文保护和外语通过。`japanese-send`、`cantonese-send` 及其 `--chinese` 分支区分核验后的汉字译文和允许的中文目标。`safe-composer` 验证手动、自动、快捷键、组合、选字、换行、粘贴、特殊空格和重复动作。`held-reply` 使用鼠标及空格跨会话，`prompt-budget` 在两次超限后发送普通翻译请求。没有对每种语言、每个媒体类型与每个平台做笛卡尔积回放。
- WhatsApp 编辑分为原生旧入口和安全框。分别核验原消息节点消失、撤回或表情属性改变，保存按钮晚到、重建和多个候选时的行为，英文、简繁中文标识，普通发送与编辑回调分账。正常路径需查保存内容和次数、聊天回调为空、取消后的后台稿。保存标志受页面版本影响。登录与联系人编辑应保留正常回车和输入，不能借非聊天控件绕过聊天核验。
- 竖线验证用两档窗口宽度 980 与 1440、深浅页面、六档设备像素比 1、1.2、1.25、1.5、1.75、2，空白、嵌套、隐藏再显示、有内容面板和拖动均有样式或几何断言。另存 12 张空抽屉截图。工作台并发窗口在两档尺寸、深浅主题和五档比例下核对布局和过期回执。无实体多显示器跨屏 DPI 证据。
- 语音、录制、视频、动图、文件、转发、查看器与引用的部分场景仅验证控件隔离、格式转换、授权或请求体，不推断所有站点均支持同一入口。未访问真实麦克风、剪贴板、消息、离线账号或服务器。绿色模式按产品设计不提供发送保护，测试单列，不能计作受保护发送成功。
- 涉及断线、损坏、限流、磁盘锁、权限、未确认提交和恢复的锚点及断言见 history.csv 和分项记录。模拟回环端点代替公网不可用，不模拟真实断电或填满物理磁盘。
