  function guessLanguages(text) {
    const s = String(text || "");
    if (/[\u0400-\u04ff]/.test(s)) return ["ru", "en"];
    const words = s.toLowerCase().replace(/[’‘]/g, "'").split(/[^\p{L}']+/u).filter(Boolean);
    const score = {};
    for (const [lang, set] of Object.entries(LANG_SETS)) {
      score[lang] = words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0) + (LANG_MARKS[lang]?.test(s) ? 2 : 0);
    }
    const best = Math.max(...Object.values(score));
    if (best < 1) return IDIOM_LANGS.slice();
    const out = Object.keys(score).filter((k) => score[k] >= best * 0.75);
    if (!out.includes("en")) out.push("en");
    return out;
  }
  // 原文里出现的口语说法 → [原文里的说法, 该怎么翻]
  function idiomRefs(text, to) {
    const src = String(text || "").normalize("NFC").replace(/[’‘`]/g, "'");
    const out = [];
    if (!src.trim()) return out;
    if (to === "zh-CN") {
      if (isChineseText(src)) return out;
      // 多个词的说法各语言都试；单个短词（缩写之类，容易和别的语言撞上）只用看起来是这种语言的那组
      const likely = guessLanguages(src);
      for (const lang of [...likely, ...IDIOM_LANGS.filter((l) => !likely.includes(l))]) {
        (CHAT_IDIOMS[lang] || []).forEach(([pat, zh], i) => {
          const m = src.match(idiomRe(lang, i, pat));
          if (!m || (!likely.includes(lang) && !/\s/.test(m[0]) && m[0].length <= 6)) return;
          if (!out.some(([a]) => a.toLowerCase() === m[0].toLowerCase())) out.push([m[0], zh]);
        });
      }
    } else if (isChineseText(src)) {
      CHAT_IDIOMS.zh.forEach(([pat, map], i) => {
        const target = map[to];
        if (!target) return;
        const m = src.match(idiomRe("zh", i, pat));
        if (m && !out.some(([a]) => a === m[0])) out.push([m[0], target]);
      });
    }
    return out;
  }
  // 交给模型的参考译法：术语库在前（用户自己定的），口语词典在后；同一个说法只留一条；最多 8 条
  function hymtRefs(text, to, terms = []) {
    const out = [];
    const add = (a, b) => {
      a = String(a || "").trim();
      b = String(b || "").trim() || a;
      if (!a || a.length > 100 || b.length > 160 || out.length >= HYMT.maxRefs) return;
      if (out.some(([x]) => x.toLowerCase() === a.toLowerCase())) return;
      out.push([a, b]);
    };
    for (const r of Array.isArray(terms) ? terms : []) Array.isArray(r) ? add(r[0], r[1]) : add(r?.source, r?.target);
    for (const [a, b] of idiomRefs(text, to)) add(a, b);
    return out;
  }
