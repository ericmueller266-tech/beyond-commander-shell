# 翻译代码审查（优化前）

> 历史翻译评测资料。范围和版本见 [当时的审查](AUDIT.md)。当前功能、构建入口和回归要求请查 [接手与复审](../AGENTS.md#接手与复审)，勿将本目录的旧路径或计划当成现行实现。

审查对象：优化前的代码。指挥舱 `migration/full-stability-installer` 2626e7e，翻译补丁 `payload` bcacc84，Signal 网页端按安装包里的补丁打好后的源码。
只看翻译相关的部分；授权、客户资料、加密模块不在本项目范围内，没有改动。

## 一、翻译代码在哪里

| 位置 | 用在哪 | 文件 |
|---|---|---|
| 网页聊天翻译 | WhatsApp、Telegram、Messenger、Instagram、Google Voice、TextNow、Snapchat、POF 网页 | 翻译补丁 `resources/app/patch/contentscript/wbx-translate.js` |
| Signal 翻译 | Signal 网页端（Node 服务） | Signal 网页端 `src/translation-service.js`、`public/translation-*.js` |
| 腾讯混元运行 | 本机 llama-server，两边共用 | 指挥舱 `src/Core/Core.C_Engines.cs` |

两套翻译逻辑基本是互相照抄的，各自维护，已经有细小差别（例如 DeepL 的语言代码、提示词措辞）。

## 二、渠道清单（代码里实际接入的，不多不少）

| 渠道 | 类型 | 怎么调用 |
|---|---|---|
| 腾讯混元 Hy-MT2 1.8B Q4_K_M | 本地 | `http://127.0.0.1:8991/v1/chat/completions`（llama-server，`-c 8192 -np 2 --jinja`） |
| 微软翻译 | 免费 | `edge.microsoft.com/translate/auth` 取令牌，再调 `api-edge.cognitive.microsofttranslator.com/translate` |
| 谷歌翻译 | 免费 | `translate.googleapis.com/translate_a/single?client=gtx` |
| OpenAI | 需密钥 | Chat Completions 或 Responses（用户可选），默认 gpt-4.1-mini |
| Claude (Anthropic) | 需密钥 | Messages，默认 claude-sonnet-4-5 |
| Gemini | 需密钥 | generateContent，默认 gemini-3.1-flash-lite |
| DeepL | 需密钥 | /v2/translate（Free / Pro 按密钥区分） |
| DeepSeek | 需密钥 | Chat Completions，默认 deepseek-flash |
| Groq | 需密钥 | OpenAI 兼容，默认 openai/gpt-oss-20b |
| OpenRouter | 需密钥 | OpenAI 兼容，默认 openai/gpt-4.1-mini |
| Together AI | 需密钥 | OpenAI 兼容，默认 openai/gpt-oss-120b |
| Fireworks AI | 需密钥 | OpenAI 兼容，默认 deepseek-v4p1-flash |
| Mistral | 需密钥 | OpenAI 兼容，默认 mistral-small-2603 |
| Cohere | 需密钥 | /v2/chat，默认 command-a-03-2025 |
| Venice AI | 需密钥 | OpenAI 兼容（已关掉思考和联网） |
| 自定义通道 | 用户自己填 | OpenAI Chat / Responses、Claude Messages、Gemini 四种协议 |

翻译分三个用途（通道各自可选）：输入翻译（自己写的中文 → 对方语言）、消息翻译（对方发来的 → 中文）、中文回翻（把自己的译文再翻回中文核对）。默认三个用途都选腾讯混元。

## 三、发现的问题

### A. 所有渠道共有的问题

1. **不经同意换渠道**（违反第七条第 4 项，也违反第 2 项）
   - 选了腾讯混元，但混元没下载、没启动、在加载、忙或超时：自动改用微软翻译，微软不通再用谷歌（`startHymt` → `startEdge` → `googleOptions`；Signal 端 `translateHymt` → `translateFree`）。默认三个用途都是混元，没下载混元的用户其实每条消息都在发给微软/谷歌，自己不知道。“本地翻译”把聊天内容传到了第三方。
   - 选了微软翻译，微软不通：自动改用谷歌。
   - 选了 AI 通道，AI 两次都“回答”而不是翻译：自动改用微软（`translateDraft`）。
   - Signal 端的 `local` 通道本身就是“微软→谷歌”链。
2. **没有告知数据会发给第三方**（违反第七条第 3 项）：选 AI / 微软 / 谷歌通道时，界面没有说明消息会发到哪家服务商。
3. **判断对方消息是不是中文太粗**：消息翻译里只要出现一个汉字就当成中文、改为翻成对方语言（`translateBubble` 里的 `HAN.test(src)`）。西语或英语消息里夹一个中文名字、地名，就不会翻成中文。
4. **输出清理会误删内容**：`cleanTranslation` 把整段被引号包住的译文去掉引号，原文本来就带引号时，引号被删了。
5. **推理模型的思考内容可能混进译文**：混元那条路会去掉 `<think>…</think>`，AI 通道和自定义通道不会；接推理模型（如自定义通道接 Qwen3、DeepSeek-R1 类）时译文前面会带一大段思考过程。

### B. 腾讯混元 Hy-MT2（本地）

对照官方说明（github.com/Tencent-Hunyuan/Hy-MT2 README）：

1. 默认模板中文版和官方一致；英文版结尾官方是冒号“:”，代码里是句号“.”（小差别）。
2. **带上下文时没用官方模板**：代码是“背景对话（仅供理解语境）：…”加默认模板；官方有专门的背景信息模板（【背景信息】…请结合背景信息将以下文本翻译为…【待翻译文本】…）。用自造格式，模型有时会把背景也翻出来，或者受背景干扰。
3. **输出被截断没有检查**：`max_tokens` 按原文长度估（最多 2048），没看 `finish_reason`，被截断时把半句话当成完整译文。官方建议 `max_tokens` 4096。
4. 采样参数（temperature 0.7、top_p 0.6、top_k 20、repetition_penalty 1.05）和官方一致；服务端也设了同样的默认值。
5. 选中文模板还是英文模板只看原文里有没有汉字，英语↔西语的原文里夹个汉字就会用中文模板（影响不大，但不符合“原文或译文有中文才用中文模板”的本意）。

### C. 微软翻译、谷歌翻译（免费）

1. 都只传目标语言、原文语言自动识别。自己输入的中文其实是已知语言，很短的输入（“好”“嗯嗯”“收到”）自动识别偶尔会出错。
2. 微软、谷歌之间互相兜底（见 A1）。
3. 引擎本身是黑盒，能改的地方很少：除了语言提示，翻译质量主要取决于引擎本身。

### D. AI 通道（OpenAI、Claude、Gemini、DeepSeek、Groq、OpenRouter、Together、Fireworks、Mistral、Cohere、Venice、自定义）

1. **所有 AI 通道共用同一段提示词**，没有按模型区分。
2. **提示词写死了商务场景**：“customer-service chat tool”“a chat message that a salesperson wrote to a customer”，例句是“写一份报价”“这个价格我们做不到”。项目要求不针对商务、外贸；而且翻译对方发来的消息时也用这段，身份是反的（对方的消息被说成销售员写给客户的）。
3. **例句只有“翻成英语”**，翻成西班牙语、中文时没有对应示例。
4. 提示词没有明确要求：不漏译、不增译、数字/日期/单位/专有名称原样保留、多义词按上下文理解、语气和人称保持。
5. **没有设置任何生成参数**，全用服务商默认值：
   - 温度多数默认 1.0，随机性偏大，同一句话每次译法不同。
   - DeepSeek（deepseek-flash / deepseek-v4-pro）默认开“思考”（官方文档：thinking 默认开启），慢、贵，而且思考模式下温度不起作用。
   - Gemini 2.5 Flash 默认先思考；Gemini 3 系列默认思考等级各不相同（3.x Flash 默认 medium）。
   - Groq 上的 gpt-oss 默认带推理过程（放在单独字段，不影响译文，但多耗时）。
   - OpenAI gpt-5 系列默认推理强度 medium，翻译用不上，只增加耗时。
6. **DeepL 没用它自带的能力**：没传 `context`（官方：只影响翻译、不计费），没传原文语言。
7. 上下文（前几条消息）只给 AI 和混元，格式是 “Them: … / Me: …”；保存的“修正并记住”按这个格式匹配，改格式会让旧的修正失效（优化时要保持不变）。

### E. 其他

1. 自定义提示词、语气、术语表会接在系统提示词后面（`composePrompt`），这一套逻辑本身没问题，保留。
2. 中文防误发（译文里还有中文就拦截）和翻译准确性无关，保留不动。
