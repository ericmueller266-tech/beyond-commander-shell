  function hymtParse(data) {
    const content = data?.choices?.[0]?.message?.content;
    const text = typeof content === "string" ? stripThinking(content).trim() : "";
    const truncated = incompleteOutput(data);
    return { text, truncated, repetitive: truncated && looksRepetitive(text), usage: data?.usage || null };
  }
  const HY_PROMPT_ECHO =
    /只需要输出翻译后的结果|only output the translated result|【待翻译文本】|\[Source Text\]|【背景信息】|\[Background Information\]|背景对话（仅供理解语境）|参考下面的翻译|Reference the following translations/i;
  // 译文能不能用：空的、被截断的、该是外语却还有中文的、把提示词抄出来的，都不能当译文
  function dialogueEcho(output, source) {
    // Background turns may be translated too. Preserve dialogue pasted as the source.
    const turns = value => (String(value || "").match(/^[ \t]*(?:[-*•][ \t]*)?(?:\*\*)?(?:【(?:我|对方|對方|他们|他們)】|\[(?:me|them|我|对方)\]|(?:me|them|我|对方|對方|他们|他們|她们|她們|本人|用户|用戶)[ \t]*[:：])/gim) || []).length;
    // A copied context heading can introduce even a single private turn. Reject the whole candidate so
    // callers can retry without context. A sentence starting with the same words is ordinary message text.
    const header = /<\/?context>|(?:earlier|previous) messages[ \t]*\((?:for understanding only|context only)\b|^[ \t]*(?:#{1,6}[ \t]*)?(?:earlier|previous) messages[ \t]*(?:[:：][ \t]*)?\r?\n/im;
    return (header.test(output) && !header.test(source)) || (turns(output) >= 2 && turns(source) === 0);
  }
  function promptEcho(output, source) {
    if (dialogueEcho(output, source)) return true;
    const original = String(source || "").toLowerCase();
    const markers = String(output || "").match(new RegExp(HY_PROMPT_ECHO.source, "ig")) || [];
    return markers.some(marker => !original.includes(marker.toLowerCase()));
  }
  function hymtProblem(parsed, to, source = "") {
    if (!parsed.text) return "模型没给出译文";
    if (parsed.truncated) return parsed.repetitive ? "模型一直在重复同一段话，没翻完" : "译文太长被截断，没翻完";
    if (to !== "zh-CN" && to !== "ja" && to !== "yue" && /[\u3400-\u4dbf\u4e00-\u9fff]/.test(parsed.text)) return "模型没翻成目标语言（译文里还有中文）";
    if (promptEcho(parsed.text, source)) return "模型把提示词也输出了";
    return "";
  }
  // 混元翻一条的完整流程（网页、Signal、测试程序都走这里）：
  //   背景太长、模型装不下：去掉背景再翻一次；被截断且不是在重复：放大输出上限再翻一次；最后检查译文能不能用。
  // post(url, body, timeoutMs) 返回 Promise<{ status, text }>；超时或连不上时应当抛出错误，由调用方处理。
  async function hymtTranslate({ text, to, context = [], terms = [], post, timeoutMs = 60000 }) {
    const deadline = Date.now() + timeoutMs;
    const refs = hymtRefs(text, to, terms);
    const background = !refs.length && Array.isArray(context) && context.length ? hymtBackground(context) : "";
    let useBackground = !!background,
      attempts = 0;
    const usage = { prompt_tokens: 0, completion_tokens: 0 };
    // 翻一次（被截断且不是在重复：放大输出上限再翻一次；背景太长装不下：去掉背景再翻）
    async function once(useRefs) {
      let attempt = 0;
      for (;;) {
        const remaining = deadline - Date.now();
        if (attempts >= 2 || remaining <= 0)
          return { fail: { ok: false, error: "本次翻译未完成，请重试" } };
        attempts++;
        const r = await post(HYMT.url, hymtBody(text, to, { background: useBackground && !useRefs.length ? background : "", refs: useRefs, attempt }), remaining);
        if ((r.status === 400 || r.status === 500) && useBackground && !useRefs.length && /context|n_ctx|exceed|kv cache|too long/i.test(r.text || "")) {
          useBackground = false;
          continue;
        }
        if (r.status === 503) return { fail: { ok: false, status: 503, error: "模型还在加载（503）" } };
        if (r.status < 200 || r.status >= 300) return { fail: { ok: false, status: r.status, error: "模型服务报错（" + r.status + "）" } };
        let data;
        try {
          data = JSON.parse(r.text);
        } catch {
          return { fail: { ok: false, status: r.status, error: "模型服务回的内容读不懂" } };
        }
        const last = hymtParse(data);
        usage.prompt_tokens += last.usage?.prompt_tokens || 0;
        usage.completion_tokens += last.usage?.completion_tokens || 0;
        if (last.truncated && !last.repetitive && attempt === 0 && attempts < 2) {
          attempt = 1;
          continue;
        }
        // 只丢弃确定是模型指令的回复。原文中本来就有的标签应保留。
        if (!last.truncated && promptEcho(last.text, text) && attempts < 2 && (useBackground || useRefs.length)) {
          useBackground = false;
          useRefs = [];
          continue;
        }
        const error = hymtProblem(last, to, text);
        return { last, error, missing: error ? [] : missingTokens(text, last.text) };
      }
    }
    let run = await once(refs);
    if (run.fail) return { ...run.fail, attempts, usage };
    let checked = false;
    // 数字、网址等丢了：作为“原样保留”的参考再翻一次，取丢得少的那次
    if (!run.error && run.missing.length && attempts < 2 && Date.now() < deadline) {
      checked = true;
      const keep = run.missing.slice(0, HYMT.maxRefs).map((t) => [t, t]);
      const again = await once([...keep, ...refs].slice(0, HYMT.maxRefs + keep.length));
      if (!again.fail && !again.error && again.missing.length < run.missing.length) run = again;
    }
    const { last, error } = run;
    return {
      ok: !error,
      text: error ? "" : last.text,
      raw: last.text,
      error,
      truncated: last.truncated,
      attempts,
      usage,
      refs,
      missing: run.missing,
      checked,
      lostContext: !!background && !useBackground,
    };
  }
