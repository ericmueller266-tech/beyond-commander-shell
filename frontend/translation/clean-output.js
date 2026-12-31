  // ===== 清理 AI 译文 =====
  function stripThinking(text) {
    let s = String(text || "");
    const close = s.toLowerCase().lastIndexOf("</think>");
    if (close >= 0) s = s.slice(close + 8); // 有的模型只输出结尾标签
    s = s.replace(/<think>[\s\S]*$/i, ""); // 没写完的思考
    return s;
  }
  const QUOTE_PAIRS = [['"', '"'], ["“", "”"], ["「", "」"], ["'", "'"], ["«", "»"]];
  function wrappedInQuotes(s) {
    const t = String(s || "").trim();
    return QUOTE_PAIRS.find(([a, b]) => t.length > 1 && t.startsWith(a) && t.endsWith(b)) || null;
  }
  const LABEL = /^(?:translation|translated text|translated|output|result|译文|翻译|traducción|traduccion)\s*[:：]\s*/i;
  // 原文自己就以“结果：”“Translation:”这类词开头时，译文开头的同类词是正常内容，不能删
  const SOURCE_LABEL = /^(?:translation|translated|output|result|译文|翻译|输出|结果|traducción|traduccion|resultado|salida)\s*[:：]/i;
  function echoedInstruction(out, src) {
    const marker = /# Message to translate(?: \(written by [^)]*\))?\s*<source>|You translate chat messages into [^\n]+\n+## Style guide|<rules>[\s\S]*?<\/rules>\s*<context>|只需要输出翻译后的结果，不要额外解释|only output the translated result without any additional explanation/i;
    return dialogueEcho(out, src) || (marker.test(out) && !marker.test(src));
  }
  function cleanOutput(out, source = "") {
    let text = stripThinking(out).trim();
    if (!text) return "";
    const src = String(source || "").trim();
    if (echoedInstruction(text, src)) return "";
    if (!SOURCE_LABEL.test(src)) text = text.replace(LABEL, "");
    text = text
      .replace(/^\s*<\/?(?:source|translation|target|output)>\s*/gi, "")
      .replace(/\s*<\/?(?:source|translation|target|output)>\s*$/gi, "");
    if (!/^(?:Me|Them)\s*:/.test(src)) text = text.replace(/^(?:Me|Them)\s*:\s*/, "");
    const q = wrappedInQuotes(text);
    if (q && !wrappedInQuotes(src)) {
      const inner = text.slice(q[0].length, text.length - q[1].length);
      if (!inner.includes(q[0]) && !inner.includes(q[1])) text = inner;
    }
    return text.replace(/\n{3,}/g, "\n\n").trim();
  }
