# 中文发送与媒体回归

## 从哪里开始

- 站点输入框和会话标识看 `frontend/adapters/`。手动发送、译文及最终核验看 `frontend/core/send-events.js` 和 `frontend/core/send-gate.js`。宿主核验见 `src/Core/Core.R2_Inject.cs`。
- Signal 桌面端还要核对 `frontend/inject/signal-desktop-guard.js`，网页桥核对 `tools/send-safety.cjs`。网页桥依赖由安装脚本准备。
- `payload/resources/app/patch/` 是生成目录。在临时工作区安装构建依赖 `npm install --no-save --ignore-scripts acorn@8.14.1`，再用 `node tools/build-patch-bundle.cjs payload/resources/app/patch` 生成测试包，避免覆盖在用的文件。

- 在资源允许的隔离机上运行 `node tests/e2e/multi-page.cjs payload/resources/app/patch/inject --load` 可分别验证 1、5、10、20、25 个页面。记录就绪、操作、输入响应、主线程任务耗时、长任务数、布局次数、JS 堆、节点和监听数量。只比较相同机器、浏览器和并发条件下的结果。此测试不包含原生窗口、真实网络或 GPU 占用。
- 运行 `node tests/e2e/composer-render.cjs payload/resources/app/patch/inject` 核对明暗两套主题在五档设备像素比下的编辑区和发送按钮几何关系。Windows 的系统缩放和跨屏移动另在专用桌面验证。
- 运行 `node tests/e2e/multi-page.cjs payload/resources/app/patch/inject --soak=60` 在同一批 12 个页面上连续翻译、修改、确认 60 轮。每轮核对从第一轮开始的全部模拟提交记录，检查迟到的重复提交和跨页混写。可按机器可用时间指定 1 至 99999 轮。

## 发送保护开启时

| 场景 | 预期 | 可复查的测试 |
|---|---|---|
| 普通英文、平台表情、英文加表情 | 已核实当前聊天和正文的手动发送不因缺少输入事件而弹窗 | signal-desktop.cjs、sites-send-safety.cjs |
| Signal 桌面端的表情与 GIF 面板 | 新旧弹窗里可连续选表情，保留选区和聊天草稿。GIF 搜索结果可点，配文仍须单独确认 | signal-desktop.cjs |
| Signal 桌面端收起表情面板 | 用 Radix 弹窗实际归还焦点，按 Esc 或点击空白处后直接回车。面板内的搜索和选表情仍可用，原文不进入聊天输入框 | signal-picker-focus.cjs |
| WhatsApp 多行正文和旧草稿 | 自定义段落、行内换行和空行都应保留。网页将换行变成空格时，只重写已核实的这一份草稿。正文仍不一致就停止，下一条可独立发送 | safe-composer.cjs |
| WhatsApp 核对失败后的恢复 | 发送前核对失败时，仅回收本次写入且未变的正文。下一次提交可清除已核实的旧稿，须重新核实网页与编辑器均为空。其他会话、变动或隐藏的内容不得删除 | safe-composer.cjs、launch/Program.cs |
| WhatsApp 预览中带所选数量的发送按钮 | 回车和点击均只提交当前预览及核对过的配文。按钮不唯一时保留配文 | safe-composer.cjs |
| WhatsApp 独立附件预览 | 聊天外的「添加配文」也接入安全框。时钟只打开定时设置，切换到同名联系人后不得提交原配文 | safe-composer.cjs |
| 受控编辑器两次全选失败 | 保留原稿，切换焦点后不能继续向其他输入框发送退格。重试成功时只发一次 | wa-send-safety.cjs |
| 预览媒体复用、附件处理中切换聊天 | 视频子来源或附件身份变化后取消旧配文。粘贴和拖放回退不跟随到新聊天 | wa-send-safety.cjs、sites-send-safety.cjs |
| 安全框重建和后台刷新 | 重建工具栏保留当前草稿。POF 不应在草稿、输入法或翻译仍在使用时刷新 | safe-composer.cjs、sites-send-safety.cjs |
| 切换页面并连续选表情 | 每个页面保留自己的输入和译文，底层旧草稿不会混入最终提交 | multi-page.cjs、telegram.cjs |
| 中文原文、输入法选字、编辑器模型残留中文 | 不得误发原文，输入法选字不触发发送 | wa-send-safety.cjs、sites-send-safety.cjs、signal-desktop.cjs |
| 切回原会话，找不到输入记录 | 只对能重新核实的手动纯外语草稿静默恢复，引用和附件不可沿用该路径 | wa-send-safety.cjs、signal-translation-panels.cjs |
| 媒体带说明文字 | 核验实际待发说明。不能用纯图片逻辑绕过中文保护。收件人无法确认时停止 | wa-send-safety.cjs、sites-send-safety.cjs |
| 引用、收件人或正文在核验期间变化 | 旧许可失效，检查最终实际发送事件 | wa-send-safety.cjs、signal-translation-panels.cjs |
| 登录、验证码、搜索和联系人资料 | 正常输入，旁边的聊天发送框仍有保护 | wa-login-guard.cjs |

表中脚本位于 `tests/e2e/`。普通网页和 Signal 桌面端按 `build.yml` 里的参数传入构建目录，Signal 网页桥使用准备后的网页桥目录。

中文发送保护不对图片像素做 OCR。截屏工具只把图片交给附件区，发送前仍需检查图片内容。真实网站改版、文件拖入和系统粘贴行为需要另行实测，不能从编辑器回归推断所有媒体都能发送。

## 复现多页回归

在临时工作区按 `build.yml` 的 `regression` 分组安装测试依赖和 Chromium，构建注入包后运行以下命令。

```sh
node tests/e2e/bundle-references.cjs payload/resources/app
node tests/e2e/multi-page.cjs payload/resources/app/patch/inject
```

第一条检查打包后八个入口中的未定义变量。第二条同时打开 12 个隔离页面，使用合成草稿和模拟的翻译结果，覆盖 Messenger、Facebook、Instagram、Google Voice、TextNow、Snapchat、POF 和 Badoo 的聊天路径。测试只记录页面本地提交，不连接真实账号。

默认执行固定流程和三组固定种子，CI 再从提交号取一个种子。失败时用日志中 `Replay` 后的整条命令重跑。也可在第二条命令末尾加 `--fixed` 只跑固定流程，或加 `--all` 跑固定流程和 15 组预设种子。种子可复现操作顺序，浏览器的实际调度可能有差异。

WhatsApp、Telegram Web A 和 K、Signal 桌面端、Signal 网页桥分别使用专门的测试。Signal 的官方客户端升级测试只用未关联的空配置，不能证明已登录会话中的实际发送结果。
