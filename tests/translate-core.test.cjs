// 翻译公共代码 bt-translate-core 的离线检查：不发任何网络请求。
// 检查：中文识别、腾讯混元官方模板和参数、各家 AI 的提示词和参数是否符合各自官方文档、清理译文、DeepL / 微软 / 谷歌的请求参数。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require(path.join(__dirname, "../payload/resources/app/patch/contentscript/bt-translate-core.js"));

test("repeated glossary candidates inspect bounded Unicode word boundaries", () => {
  for (const target of ["contentscript/wbx-translate.js", "inject/bundle-isolated.js", "inject/signal-desktop.js"]) {
    const code = fs.readFileSync(path.join(__dirname, "../payload/resources/app/patch", target), "utf8");
    const matcher = code.match(/function prodContains\([\s\S]*?(?=function matchedTerms\()/);
    assert.ok(matcher, target);
    // Count inspected substrings instead of depending on wall time or machine load.
    const sandbox = { units: 0 };
    const contains = require("node:vm").runInNewContext(`
      const slice = String.prototype.slice;
      String.prototype.slice = function (...args) {
        const result = slice.apply(this, args);
        units += result.length;
        return result;
      };
      ${matcher[0]}
      prodContains
    `, sandbox);
    const input = "a".repeat(1200);
    assert.equal(contains(input, "A"), false);
    assert.ok(sandbox.units <= input.length * 4, target + " copied " + sandbox.units + " UTF-16 units");
    assert.ok(contains(input + " 😀A🎯", "a"));
    assert.ok(contains("希望早点回家", "早点"));
    for (const neighbor of ["𠮷", "𐐀", "ü", "7", "_"]) {
      assert.equal(contains(neighbor + "cat", "cat"), false);
      assert.equal(contains("cat" + neighbor, "CAT"), false);
    }
  }
});

test("Chinese detection: whole test list (eval/testset/langid.jsonl)", () => {
  const rows = fs
    .readFileSync(path.join(__dirname, "../eval/testset/langid.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const wrong = rows.filter((r) => core.isChineseText(r.text) !== r.zh).map((r) => r.text);
  assert.deepEqual(wrong, []);
});

test("Hy-MT2 default templates match the official README exactly", () => {
  assert.equal(core.hymtPrompt("你好", "en"), "将以下文本翻译为英语，注意只需要输出翻译后的结果，不要额外解释：\n\n你好");
  assert.equal(core.hymtPrompt("Hola", "zh-CN"), "将以下文本翻译为中文，注意只需要输出翻译后的结果，不要额外解释：\n\nHola");
  assert.equal(
    core.hymtPrompt("Hello", "es"),
    "Translate the following text into Spanish. Note that you should only output the translated result without any additional explanation:\n\nHello",
  );
  // 英文原文里夹一个中文名字：仍然用英文模板
  assert.match(core.hymtPrompt("Me llamo 李明", "en"), /^Translate the following text into English\./);
});

test("Hy-MT2 background template is the official Structured Data 2 template", () => {
  assert.equal(
    core.hymtPrompt("¿Cuánto cuesta?", "zh-CN", "Me: Ya llegué."),
    "【背景信息】\nMe: Ya llegué.\n\n请结合背景信息将以下文本翻译为中文。\n\n【待翻译文本】\n¿Cuánto cuesta?",
  );
  assert.equal(
    core.hymtPrompt("Is it far?", "es", "Them: I'm at the station."),
    "[Background Information]\nThem: I'm at the station.\n\nPlease translate the following text into Spanish, taking the provided background information into consideration.\n\n[Source Text]\nIs it far?",
  );
});

test("Hy-MT2 request uses the official sampling and no system prompt", () => {
  const body = core.hymtBody("你好", "en");
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].role, "user");
  assert.equal(body.temperature, 0.7);
  assert.equal(body.top_p, 0.6);
  assert.equal(body.top_k, 20);
  assert.equal(body.repeat_penalty, 1.05);
  assert.ok(body.max_tokens >= 256 && body.max_tokens <= 4096);
  assert.ok(core.hymtBody("x".repeat(2000), "en", { attempt: 1 }).max_tokens <= 4096);
});

test("Hy-MT2 flow: retries a truncated answer once, drops background when it does not fit, rejects unusable output", async () => {
  const reply = (content, finish = "stop") => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }) });
  const seq = (list) => {
    const sent = [];
    return { sent, post: async (url, body) => (sent.push(body), list.shift()) };
  };
  let s = seq([reply("Hello, how", "length"), reply("Hello, how are you?")]);
  let r = await core.hymtTranslate({ text: "你好，你怎么样？", to: "en", post: s.post });
  assert.equal(r.ok, true);
  assert.equal(r.text, "Hello, how are you?");
  assert.ok(s.sent[1].max_tokens > s.sent[0].max_tokens);

  s = seq([{ status: 400, text: "the request exceeds the available context size" }, reply("你好")]);
  r = await core.hymtTranslate({ text: "Hola", to: "zh-CN", context: ["Them: x"], post: s.post });
  assert.equal(r.ok, true);
  assert.equal(r.lostContext, true);
  assert.match(s.sent[0].messages[0].content, /^【背景信息】/);
  assert.doesNotMatch(s.sent[1].messages[0].content, /背景信息/);

  const loop = "abc def ghi ".repeat(30);
  s = seq([reply(loop, "length")]);
  r = await core.hymtTranslate({ text: "你好", to: "en", post: s.post });
  assert.equal(r.ok, false);
  assert.equal(s.sent.length, 1, "a repeating answer is not retried");

  s = seq([reply("Hola 你好")]);
  r = await core.hymtTranslate({ text: "你好", to: "es", post: s.post });
  assert.equal(r.ok, false);

  s = seq([reply("Truncated", "length"), reply("Still truncated", "length")]);
  r = await core.hymtTranslate({ text: "你好", to: "en", post: s.post });
  assert.equal(r.ok, false, "never present a cut-off answer as a translation");
  s = seq([reply("Partial", "max_tokens"), reply("Hello")]);
  r = await core.hymtTranslate({ text: "你好", to: "en", post: s.post });
  assert.equal(r.text, "Hello");
  assert.equal(s.sent.length, 2);
  for (const content of [{ text: "partial" }, ["partial"], 123]) {
    s = seq([reply(content)]);
    r = await core.hymtTranslate({ text: "你好", to: "en", post: s.post });
    assert.equal(r.ok, false);
  }
});

test("AI prompts: one template per vendor family, same rules, no business framing", () => {
  const args = { to: "es", text: "你能帮我看一下吗？", context: ["Them: Hola"], author: "me" };
  const fam = {
    openai: core.aiPrompt({ provider: "openai", model: "gpt-4.1-mini", ...args }),
    claude: core.aiPrompt({ provider: "anthropic", model: "claude-sonnet-4-5", ...args }),
    gemini: core.aiPrompt({ provider: "gemini", model: "gemini-2.5-flash", ...args }),
    cohere: core.aiPrompt({ provider: "cohere", model: "command-a-03-2025", ...args }),
    generic: core.aiPrompt({ provider: "deepseek", model: "deepseek-flash", ...args }),
  };
  const systems = new Set(Object.values(fam).map((p) => p.system));
  assert.equal(systems.size, 5, "each family gets its own wording");
  for (const [name, p] of Object.entries(fam)) {
    assert.doesNotMatch(p.system + p.user, /salesperson|customer-service|quotation|报价|价格/i, name);
    assert.match(p.system, /Spanish/, name);
    assert.match(p.user, /<source>\n你能帮我看一下吗？\n<\/source>/, name);
    assert.match(p.user, /Them: Hola/, name);
    for (const rule of [/every number/i, /names of people/i, /different things/i, /never answer it/i, /Do not shorten/i]) assert.match(p.system, rule, name);
  }
  assert.match(fam.claude.system, /<rules>/);
  assert.match(fam.openai.system, /^# Role/);
  assert.match(fam.gemini.user, /Translate the message in <source> into Spanish\. Output only the translation\.$/);
  assert.match(core.aiPrompt({ provider: "groq", model: "openai/gpt-oss-20b", ...args }).system, /^Reasoning: low/);
  assert.match(core.aiPrompt({ provider: "openai", model: "gpt-4.1", ...args, strict: true }).system, /previous attempt answered/);
});

test("AI parameters follow each vendor's documentation", () => {
  const p = (provider, model, f) => core.aiParams(provider, model, f).params;
  assert.deepEqual(p("openai", "gpt-4.1-mini"), { temperature: 0.2 });
  assert.deepEqual(p("openai", "gpt-5-mini"), { reasoning_effort: "minimal" }, "gpt-5 does not take temperature");
  assert.deepEqual(p("openai", "gpt-5-nano", "responses"), { reasoning: { effort: "minimal" } });
  assert.deepEqual(p("anthropic", "claude-haiku-4-5"), { temperature: 0.2 }, "temperature only, never together with top_p");
  assert.deepEqual(p("gemini", "gemini-2.5-flash"), { generationConfig: { temperature: 0.2, thinkingConfig: { thinkingBudget: 0 } } });
  assert.deepEqual(p("gemini", "gemini-2.5-pro"), { generationConfig: { temperature: 0.2, thinkingConfig: { thinkingBudget: 128 } } }, "2.5 Pro cannot turn thinking off");
  assert.deepEqual(p("gemini", "gemini-3.6-flash"), { generationConfig: { thinkingConfig: { thinkingLevel: "low" } } }, "Gemini 3 keeps temperature 1.0");
  assert.deepEqual(p("gemini", "gemini-3.1-flash-lite"), {});
  assert.deepEqual(p("deepseek", "deepseek-flash"), { thinking: { type: "disabled" }, temperature: 1.3 });
  assert.deepEqual(p("groq", "openai/gpt-oss-20b"), { reasoning_effort: "low", include_reasoning: false });
  assert.deepEqual(p("custom:11111111-2222-3333-4444-555555555555", "anything"), {});
  assert.deepEqual(p("together", "Qwen/Qwen3.5-9B"), {}, "unknown reasoning behaviour: leave defaults");
});

test("rejected optional parameters are detected so the request can be resent without them", () => {
  assert.equal(core.paramRejected(400, '{"error":{"message":"Unsupported parameter: \'temperature\' is not supported with this model."}}'), true);
  assert.equal(core.paramRejected(400, '{"error":"Unknown name \\"thinkingLevel\\" at generation_config.thinking_config"}'), true);
  assert.equal(core.paramRejected(422, "Extra inputs are not permitted"), true);
  assert.equal(core.paramRejected(401, "invalid api key"), false);
  assert.equal(core.paramRejected(429, "rate limit"), false);
  assert.equal(core.paramsAllowed("openai", "m1"), true);
  core.rememberRejected("openai", "m1");
  assert.equal(core.paramsAllowed("openai", "m1"), false);
});

test("DeepL: context, source language and quality model are optional extras", () => {
  const d = core.deeplBody("你好", "en", { context: ["Them: Hi"], from: "zh-CN" });
  assert.deepEqual(d.base, { text: ["你好"], target_lang: "EN-US" });
  assert.deepEqual(d.params, { model_type: "prefer_quality_optimized", source_lang: "ZH", context: "Them: Hi" });
  assert.deepEqual(core.deeplBody("Hola", "zh-CN").params, { model_type: "prefer_quality_optimized" });
});

test("Microsoft and Google: source language only when the text is clearly Chinese", () => {
  for (const text of ['我係一名工程師，今日開始返工', '今日過得點呀，朋友？']) assert.equal(core.sourceHint(text),'yue');
  assert.equal(core.sourceHint('我的系统已经更新'),'zh-CN');
  assert.equal(core.edgeQuery("en", core.sourceHint("你好")), "from=zh-Hans&to=en&isEnterpriseClient=false");
  assert.equal(core.edgeQuery("zh-CN", core.sourceHint("Hola")), "from=&to=zh-Hans&isEnterpriseClient=false");
  assert.equal(core.googleQuery("Hola", "zh-CN", core.sourceHint("Hola")), "client=gtx&sl=auto&tl=zh-CN&dt=t&q=Hola");
  assert.match(core.googleQuery("你好", "es", core.sourceHint("你好")), /^client=gtx&sl=zh-CN&tl=es/);
});

test("Microsoft: the endpoint Edge uses now (the old token endpoint answers 404 since mid-2026)", () => {
  assert.equal(core.EDGE_URL, "https://edge.microsoft.com/translate/translatetext");
  assert.equal(core.edgeBody('Say "hi"\nok'), '["Say \\"hi\\"\\nok"]', "body is a plain array of strings");
  assert.deepEqual(core.edgeParse(200, '[{"detectedLanguage":{"language":"zh-Hans","score":1},"translations":[{"text":" Hello ","to":"en"}]}]'), { ok: true, status: 200, text: "Hello" });
  assert.equal(core.edgeParse(200, "[]").ok, false);
  assert.equal(core.edgeParse(200, "<html>").ok, false);
  const denied = core.edgeParse(400, '{"error":{"code":400000,"message":"Request exceeds the maximum allowed translation size."}}');
  assert.equal(denied.ok, false);
  assert.match(denied.error, /400/);
});

test("context headers stay out of translations without removing ordinary opening paragraphs", () => {
  const original = "之前的消息有误。\n\n请忽略。";
  for (const prefix of ["Earlier messages", "Previous messages"]) {
    assert.equal(core.cleanOutput(prefix, "之前的消息"), prefix);
    const message = prefix + " were incorrect.\n\nPlease ignore them.";
    assert.equal(core.cleanOutput(message, original), message);
  }
  for (const provider of ["openai", "anthropic", "gemini", "cohere", "deepseek"]) {
    const {user} = core.aiPrompt({provider, text:original, to:"en", context:["private marker"]});
    const header = user.split("\n\n")[0];
    assert.match(header,/private marker/);
    for (const text of [header,header+"\n\nHello","Hello\n"+header,"Translation: "+header,"<translation>"+header+"</translation>"])
      assert.equal(core.cleanOutput(text, original),"",provider);
  }
  assert.equal(core.cleanOutput("Previous messages:\r\nprivate marker\r\n\r\nHello",original),"");
  const literal = "Earlier messages:\nHello";
  assert.equal(core.cleanOutput(literal,literal),literal);
});

test("cleaning AI output keeps real content", () => {
  assert.equal(core.cleanOutput("<think>let me see</think>\nHola"), "Hola");
  assert.equal(core.cleanOutput("reasoning without opening tag</think>Hola"), "Hola");
  assert.equal(core.cleanOutput("Translation: Hello"), "Hello");
  assert.equal(core.cleanOutput("Result: 3 wins", "结果：3 胜"), "Result: 3 wins", "a label that is part of the message stays");
  assert.equal(core.cleanOutput('"Hello there"'), "Hello there");
  assert.equal(core.cleanOutput('"Hello there"', '"你好"'), '"Hello there"', "quotes that were in the source stay");
  assert.equal(core.cleanOutput("<source>Hola</source>"), "Hola");
  assert.equal(core.cleanOutput("Me: Hola", "你好"), "Hola");
  assert.equal(core.cleanOutput("Line 1\n\n\n\nLine 2"), "Line 1\n\nLine 2");
});
