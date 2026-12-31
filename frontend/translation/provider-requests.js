  // ===== DeepL =====
  const DEEPL_TARGET = {
    en: "EN-US", pt: "PT-BR", "zh-CN": "ZH", ja: "JA", ko: "KO", es: "ES", fr: "FR", de: "DE", ru: "RU", it: "IT",
    nl: "NL", pl: "PL", tr: "TR", ar: "AR", id: "ID",
  };
  // context：DeepL 官方参数，只用来理解、不会被翻译、不计费；model_type 用 prefer_quality_optimized（不可用时 DeepL 自己退回）
  function deeplBody(text, to, { context = [], from = "" } = {}) {
    const base = { text: [text], target_lang: DEEPL_TARGET[to] || String(to).toUpperCase() };
    const extra = { model_type: "prefer_quality_optimized" };
    if (from === "zh-CN") extra.source_lang = "ZH";
    const ctx = (Array.isArray(context) ? context : []).filter((x) => typeof x === "string" && x.trim()).join("\n");
    if (ctx) extra.context = ctx.length > 4000 ? ctx.slice(-4000) : ctx;
    return { base, params: extra, keys: Object.keys(extra) };
  }

  // ===== 微软、谷歌（免费） =====
  // 微软：用 Edge 浏览器自带翻译现在用的接口。2026 年 7–8 月起，旧的“先取令牌（edge.microsoft.com/translate/auth）
  // 再请求 api-edge.cognitive.microsofttranslator.com”取令牌一律 404，旧写法一条都翻不出来。
  // 新接口不要令牌，一次 POST：请求体是字符串数组，回的格式和微软翻译 v3 一样 [{ translations: [{ text }] }]。
  // 这不是公开文档里的接口，微软可能再改；改了会在失败原因里看到状态码。
  const EDGE_URL = "https://edge.microsoft.com/translate/translatetext";
  const EDGE_CODE = { "zh-CN": "zh-Hans", tl: "fil" };
  function edgeQuery(to, from = "") {
    // from 留空 = 自动识别原文语言
    return "from=" + encodeURIComponent(from ? EDGE_CODE[from] || from : "") + "&to=" + encodeURIComponent(EDGE_CODE[to] || to) + "&isEnterpriseClient=false";
  }
  const edgeBody = (text) => JSON.stringify([String(text)]);
  function edgeParse(status, text) {
    if (status < 200 || status >= 300) return { ok: false, status, error: "翻译接口拒绝（" + status + "）" };
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, status, error: "回的内容读不懂（" + status + "）" };
    }
    const out = data?.[0]?.translations?.[0]?.text;
    if (typeof out !== "string" || !out.trim()) return { ok: false, status, error: "回的内容里没有译文（" + status + "）" };
    return { ok: true, status, text: out.trim() };
  }
  function googleQuery(text, to, from = "") {
    return "client=gtx&sl=" + encodeURIComponent(from || "auto") + "&tl=" + encodeURIComponent(to) + "&dt=t&q=" + encodeURIComponent(text);
  }
