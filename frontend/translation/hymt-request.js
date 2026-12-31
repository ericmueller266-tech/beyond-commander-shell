  // 原文或译文有一边是中文：用官方中文模板；否则用官方英文模板
  const hymtChineseTemplate = (text, to) => to === "zh-CN" || isChineseText(text);
  function hymtPrompt(text, to, background = "", refs = []) {
    const zh = hymtChineseTemplate(text, to);
    if (Array.isArray(refs) && refs.length) {
      // 官方“参考译法”模板（README：Terminology Intervention）
      return zh
        ? "参考下面的翻译：\n" + refs.map(([a, b]) => a + " 翻译成 " + b).join("\n") + "\n\n将以下文本翻译为" + (HY_NAME_ZH[to] || to) +
            "，注意只需要输出翻译后的结果，不要额外解释：\n" + text
        : "Reference the following translations:\n" + refs.map(([a, b]) => a + " translates to " + b).join("\n") +
            "\n\nTranslate the following text into " + (HY_NAME_EN[to] || to) +
            ". Note that you must ONLY output the translated result without any additional explanation:\n" + text;
    }
    if (background) {
      // 官方“背景信息”模板（README：Structured Data 2）
      return zh
        ? "【背景信息】\n" + background + "\n\n请结合背景信息将以下文本翻译为" + (HY_NAME_ZH[to] || to) + "。\n\n【待翻译文本】\n" + text
        : "[Background Information]\n" + background + "\n\nPlease translate the following text into " + (HY_NAME_EN[to] || to) +
            ", taking the provided background information into consideration.\n\n[Source Text]\n" + text;
    }
    // 官方默认模板
    return zh
      ? "将以下文本翻译为" + (HY_NAME_ZH[to] || to) + "，注意只需要输出翻译后的结果，不要额外解释：\n\n" + text
      : "Translate the following text into " + (HY_NAME_EN[to] || to) +
          ". Note that you should only output the translated result without any additional explanation:\n\n" + text;
  }
  // 背景：从最新的消息往前取，总共不超过 2400 字（单条最多 600 字），按原来的先后顺序拼回去
  function hymtBackground(contextMessages, budget = HYMT.backgroundChars) {
    const raw = Array.isArray(contextMessages) ? contextMessages : [];
    const out = [];
    let left = budget;
    for (let i = raw.length - 1; i >= 0 && left > 0; i--) {
      let m = String(raw[i] || "");
      if (!m.trim()) continue;
      if (m.length > HYMT.backgroundItemChars) m = m.slice(0, HYMT.backgroundItemChars) + "…";
      if (m.length > left) break;
      out.unshift(m);
      left -= m.length;
    }
    return out.join("\n");
  }
  // 输出上限：先按原文长度给（防止模型偶尔一直重复、在 CPU 上算好几分钟）；被截断且不是在重复时，第二次给足
  function hymtMaxTokens(text, attempt = 0) {
    const n = String(text || "").length;
    return attempt > 0 ? Math.min(HYMT.maxTokens, Math.max(512, n * 12)) : Math.min(HYMT.maxTokens, Math.max(256, n * 5));
  }
  // 一次请求等多久：CPU 上跑，长句要多给时间（一条最多 2 分钟）
  const hymtTimeout = (text) => 40000 + Math.min(80000, String(text || "").length * 120);
  function hymtBody(text, to, { background = "", refs = [], attempt = 0 } = {}) {
    return {
      model: HYMT.model,
      stream: false,
      messages: [{ role: "user", content: hymtPrompt(text, to, background, refs) }],
      ...HYMT.sampling,
      max_tokens: hymtMaxTokens(text, attempt),
    };
  }
