  // ===== AI 通道：生成参数（按各家官方文档；没把握的不设） =====
  // 返回要合并进请求体顶层的字段；keys 是这些字段名（服务商拒绝时据此去掉重发）。
  const LOW_TEMPERATURE = 0.2;
  function aiParams(provider, model = "", apiFormat = "chat") {
    const m = String(model || "").toLowerCase();
    const family = modelFamily(provider, model, apiFormat);
    let p = {};
    if (/^custom:/i.test(String(provider))) p = {}; // 自定义通道：接的是什么不确定，不加参数
    else if (provider === "openai") {
      if (family === "openai-reasoning") {
        // gpt-5 / o 系列不支持 temperature；翻译不需要推理：用最低推理强度
        const effort = /^gpt-5(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/.test(m) ? "minimal" : "low";
        p = apiFormat === "responses" ? { reasoning: { effort } } : { reasoning_effort: effort };
      } else p = { temperature: LOW_TEMPERATURE };
    } else if (provider === "anthropic") p = { temperature: LOW_TEMPERATURE }; // 只设 temperature，不和 top_p 同时设
    else if (provider === "gemini") {
      if (/gemini-2\.5-flash/.test(m)) p = { generationConfig: { temperature: LOW_TEMPERATURE, thinkingConfig: { thinkingBudget: 0 } } };
      else if (/gemini-2\.5-pro/.test(m)) p = { generationConfig: { temperature: LOW_TEMPERATURE, thinkingConfig: { thinkingBudget: 128 } } };
      else if (/gemini-3/.test(m)) {
        // Gemini 3 官方：温度保持默认 1.0；Flash-Lite 默认思考等级已是最低，不动
        p = /flash-lite/.test(m) ? {} : { generationConfig: { thinkingConfig: { thinkingLevel: "low" } } };
      } else p = { generationConfig: { temperature: LOW_TEMPERATURE } };
    } else if (provider === "deepseek") {
      // DeepSeek 官方：思考模式默认开启（翻译不需要，关掉）；关掉后温度生效，官方给翻译的推荐值是 1.3
      p = { thinking: { type: "disabled" }, temperature: 1.3 };
    } else if (family === "gpt-oss") {
      if (provider === "groq") p = { reasoning_effort: "low", include_reasoning: false };
      else if (provider === "openrouter") p = { reasoning: { effort: "low", exclude: true } };
      else p = { reasoning_effort: "low" };
    } else if (provider === "openrouter") {
      if (family === "openai-reasoning") p = { reasoning: { effort: "low", exclude: true } };
      else if (family === "openai" || family === "claude" || family === "gemini" || /llama|mistral/.test(m)) p = { temperature: LOW_TEMPERATURE };
    } else if (["groq", "together", "fireworks", "venice"].includes(provider)) {
      if (/llama|mistral|gemma|command/.test(m) && !/deepseek|qwen|r1|reason|think/.test(m)) p = { temperature: LOW_TEMPERATURE };
    } else if (provider === "mistral" || provider === "cohere") p = { temperature: LOW_TEMPERATURE };
    return { params: p, keys: Object.keys(p) };
  }
  // 新加的参数被服务商拒绝（400 / 422，报错里提到参数或“不支持”）：去掉参数重发一次，并记住这个模型
  const OPTIONAL_WORDS = [
    "temperature", "top_p", "reasoning", "reasoning_effort", "include_reasoning", "thinking", "thinkingconfig", "thinkingbudget",
    "thinkinglevel", "thinking_level", "generationconfig", "model_type", "context", "source_lang",
  ];
  function paramRejected(status, bodyText) {
    if (status !== 400 && status !== 422) return false;
    const t = String(bodyText || "").toLowerCase();
    return (
      OPTIONAL_WORDS.some((w) => t.includes(w)) ||
      /unsupported|not supported|unrecognized|unknown (?:field|parameter|name|argument)|extra inputs|additional propert|invalid (?:parameter|argument|value)/.test(t)
    );
  }
  const rejected = new Map();
  const paramsAllowed = (provider, model) => !rejected.has(provider + "|" + String(model || ""));
  const rememberRejected = (provider, model) => rejected.set(provider + "|" + String(model || ""), Date.now());
