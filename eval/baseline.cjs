// 优化前的请求写法，原样照抄自优化前的代码（翻译补丁 payload bcacc84 的 wbx-translate.js：
// hymtPrompt、startHymt、googleOptions、startEdge）。只用来跑“优化前”的对照，不改任何字。
"use strict";

const LANGS = [
  ["en", "英语"], ["ja", "日语"], ["ko", "韩语"], ["es", "西班牙语"], ["fr", "法语"], ["de", "德语"], ["pt", "葡萄牙语"],
  ["ru", "俄语"], ["it", "意大利语"], ["nl", "荷兰语"], ["pl", "波兰语"], ["tr", "土耳其语"], ["ar", "阿拉伯语"],
  ["id", "印尼语"], ["vi", "越南语"], ["th", "泰语"], ["ms", "马来语"], ["hi", "印地语"], ["tl", "菲律宾语"],
];
const LANG_EN = {
  en: "natural American English", ja: "Japanese", ko: "Korean", es: "Spanish", fr: "French", de: "German", pt: "Portuguese",
  ru: "Russian", "zh-CN": "Simplified Chinese", it: "Italian", nl: "Dutch", pl: "Polish", tr: "Turkish", ar: "Arabic",
  id: "Indonesian", vi: "Vietnamese", th: "Thai", ms: "Malay", hi: "Hindi", tl: "Filipino (Tagalog)",
};
const HYMT_ZH = Object.fromEntries([...LANGS, ["zh-CN", "简体中文"]]);
const HYMT_EN = { ...LANG_EN, en: "English" };

function hymtPrompt(text, to) {
  return to === "zh-CN" || /[一-鿿]/.test(text)
    ? "将以下文本翻译为" + (HYMT_ZH[to] || to) + "，注意只需要输出翻译后的结果，不要额外解释：\n\n" + text
    : "Translate the following text into " +
        (HYMT_EN[to] || to) +
        ". Note that you should only output the translated result without any additional explanation.\n\n" +
        text;
}
// startHymt：只有“消息翻译”带背景；背景从最新往前取，总共 ≤2400 字、单条 ≤600 字
function hymtBody(text, to, { lane, context = [], noHistory = false } = {}) {
  const raw = !noHistory && lane === "bubble" ? context || [] : [];
  const history = [];
  let budget = 2400;
  for (let i = raw.length - 1; i >= 0 && budget > 0; i--) {
    let m = String(raw[i]);
    if (m.length > 600) m = m.slice(0, 600) + "…";
    if (m.length > budget) break;
    history.unshift(m);
    budget -= m.length;
  }
  const prompt = history.length
    ? "背景对话（仅供理解语境）：\n" + history.join("\n") + "\n\n" + hymtPrompt(text, to)
    : hymtPrompt(text, to);
  return {
    hasHistory: history.length > 0,
    body: {
      model: "Hy-MT2-1.8B",
      stream: false,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.7,
      top_p: 0.6,
      top_k: 20,
      repeat_penalty: 1.05,
      max_tokens: Math.min(2048, Math.max(96, text.length * 4)),
    },
  };
}
// startHymt 收到结果后的处理：去掉 <think>；要翻成外语却还有中文、或把提示词抄出来的，都算没翻成（原代码会转去微软/谷歌）
function hymtAccept(out, to) {
  out = String(out || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!out) return { out: "", why: "模型没给出译文" };
  if (to !== "zh-CN" && to !== "ja" && /[一-鿿]/.test(out)) return { out: "", why: "模型没翻成目标语言（译文里还有中文）" };
  if (/只需要输出翻译后的结果|only output the translated result/i.test(out)) return { out: "", why: "模型把提示词也输出了" };
  return { out, why: "" };
}
// 原代码算的是 40 秒 + 每字 60 毫秒，但后台转发请求时最多等 45 秒（worker.js），实际生效的是两者中小的那个
const hymtTimeout = (text) => Math.min(45000, 40000 + Math.min(40000, text.length * 60));

const EDGE_LANG = { "zh-CN": "zh-Hans", tl: "fil" };
const edgeQuery = (to) => `to=${encodeURIComponent(EDGE_LANG[to] || to)}&api-version=3.0`;
const googleQuery = (text, to) => `client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`;

module.exports = { hymtPrompt, hymtBody, hymtAccept, hymtTimeout, edgeQuery, googleQuery };
