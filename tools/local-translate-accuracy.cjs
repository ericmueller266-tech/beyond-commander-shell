const fs = require('node:fs');
const path = require('node:path');

// 本机混元（Hy-MT2 1.8B）翻得更准：
// 1. 参考译法：原文里出现了口语词典（英、西、法、德、意、葡、俄、荷、波）或“术语库”里的说法，
//    就按官方“参考下面的翻译”模板把“这个说法该怎么翻”一起交给模型（最多 8 条，术语库优先）。
// 2. 数字、金额、日期、网址、邮箱不能丢：翻完核对一遍，少了就把它们作为“原样保留”的参考再翻一次，取丢得少的那次。
// 官方没有“参考译法 + 背景信息”合在一起的模板：有参考译法时用参考模板，不带背景。
const MARK = '/* BT_LOCAL_ACCURACY_V1 */';

const HELPERS = MARK + `
  // ===== 本机翻译的参考译法：口语词典 + 术语库 =====
  __IDIOMS__
  const IDIOM_LANGS = ["en", "es", "fr", "de", "it", "pt", "ru", "nl", "pl"];
  const IDIOM_RE = {};
  const idiomRe = (lang, i, pat) => {
    const key = lang + i;
    if (!IDIOM_RE[key]) {
      IDIOM_RE[key] = lang === "zh"
        ? new RegExp(pat, "u")
        : new RegExp("(?<![\\\\p{L}\\\\p{N}])(?:" + pat + ")(?![\\\\p{L}\\\\p{N}])", "iu");
    }
    return IDIOM_RE[key];
  };
  // 拉丁字母的消息大概是哪种语言：看常用小词和特有字母；认不出就都试
  const LANG_WORDS = {
    en: "the and you is are to of it that have what this for with my me don't can i'm just",
    es: "el la que de y es por para con una los está qué pero muy yo tú como estoy",
    fr: "le la les et est je tu pas que une des du c'est ça pour avec mais oui très vous suis m'a j'ai on ai il elle",
    de: "der die das und ist ich du nicht ein eine es mit auch aber wir sie was ja nein mir dich",
    it: "il lo la che è non di e sono un una per con ma ci mi ti io tu sei molto anche",
    pt: "o a que não de é um uma eu você vc com para pra mas muito está tá tô sim também",
    nl: "de het een en is ik je niet dat van op met wat maar ook jij zijn heb ben wel",
    pl: "i w nie się to jest że na z co ja ty jak ale tak już mam jestem czy",
  };
  const LANG_SETS = Object.fromEntries(Object.entries(LANG_WORDS).map(([k, v]) => [k, new Set(v.split(" "))]));
  const LANG_MARKS = { es: /[ñ¿¡]/i, pt: /[ãõ]/i, de: /[ßäöü]/i, pl: /[łąęśźżćń]/i, fr: /[çœêëîï]/i, it: /[ìò]/i };
  function guessLanguages(text) {
    const s = String(text || "");
    if (/[\\u0400-\\u04ff]/.test(s)) return ["ru", "en"];
    const words = s.toLowerCase().replace(/[’‘]/g, "'").split(/[^\\p{L}']+/u).filter(Boolean);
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
    const src = String(text || "").normalize("NFC").replace(/[’‘\`]/g, "'");
    const out = [];
    if (!src.trim()) return out;
    if (to === "zh-CN") {
      if (isChineseText(src)) return out;
      // 多个词的说法各语言都试；单个短词（缩写之类，容易和别的语言撞上）只用看起来是这种语言的那组
      const likely = guessLanguages(src);
      for (const lang of [...likely, ...IDIOM_LANGS.filter((l) => !likely.includes(l))]) {
        (CHAT_IDIOMS[lang] || []).forEach(([pat, zh], i) => {
          const m = src.match(idiomRe(lang, i, pat));
          if (!m || (!likely.includes(lang) && !/\\s/.test(m[0]) && m[0].length <= 6)) return;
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
  // ===== 数字、金额、日期、网址、邮箱：翻完核对 =====
  const RE_LINK = /\\bhttps?:\\/\\/[^\\s<>"'）)]+|\\bwww\\.[^\\s<>"'）)]+|[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/gi;
  function protectedTokens(text) {
    const src = String(text || "").normalize("NFKC");
    const links = src.match(RE_LINK) || [];
    const rest = src.replace(RE_LINK, " ");
    const numbers = (rest.match(/[^\\s\\u3400-\\u9fff，。！？；：、（）]*\\d[^\\s\\u3400-\\u9fff，。！？；：、（）]*/g) || [])
      .map((t) => t.replace(/^[.,!?;:()"'\\[\\]]+|[.,!?;:()"'\\[\\]]+$/g, ""))
      .filter(Boolean);
    return [...new Set([...links, ...numbers])];
  }
  // 千位分隔符去掉后的数字串：1,500 / 1.500 / 1 500 都算 1500
  const digitRuns = (t) => (String(t).replace(/(\\d)[,.' ](?=\\d{3}(?!\\d))/g, "$1").match(/\\d+/g) || []);
  // 译文里少了哪些（宽松：网址邮箱要原样；数字只看两位以上、或带着符号的数字有没有出现）
  function missingTokens(text, translated) {
    const out = String(translated || "").normalize("NFKC");
    // Compare whole addresses, preserving case-sensitive paths and query values.
    const address = value => value.replace(/[.,!?;:，。！？；：、]+$/, "").replace(/\\/$/, "")
      .replace(/^(?:https?:\\/\\/|www\\.)[^/?#]+/i, host => host.toLowerCase())
      .replace(/^([^/:?#@]+)@([^/]+)$/, (_,user,domain) => user+"@"+domain.toLowerCase());
    const links = new Set((out.match(RE_LINK) || []).map(address));
    const outDigits = new Set(digitRuns(out.replace(RE_LINK, " ")));
    return protectedTokens(text).filter((tok) => {
      if (/^(?:https?:|www\\.)|@/i.test(tok)) return !links.has(address(tok));
      const symbol = /[$€£¥%:/.]/.test(tok);
      return digitRuns(tok).some((run) => (run.length >= 2 || symbol) && !outDigits.has(run));
    });
  }
/* /BT_LOCAL_ACCURACY_V1 */
`;

const PROMPT_OLD = `  function hymtPrompt(text, to, background = "") {
    const zh = hymtChineseTemplate(text, to);
`;
const PROMPT_NEW = `  function hymtPrompt(text, to, background = "", refs = []) {
    const zh = hymtChineseTemplate(text, to);
    if (Array.isArray(refs) && refs.length) {
      // 官方“参考译法”模板（README：Terminology Intervention）
      return zh
        ? "参考下面的翻译：\\n" + refs.map(([a, b]) => a + " 翻译成 " + b).join("\\n") + "\\n\\n将以下文本翻译为" + (HY_NAME_ZH[to] || to) +
            "，注意只需要输出翻译后的结果，不要额外解释：\\n" + text
        : "Reference the following translations:\\n" + refs.map(([a, b]) => a + " translates to " + b).join("\\n") +
            "\\n\\nTranslate the following text into " + (HY_NAME_EN[to] || to) +
            ". Note that you must ONLY output the translated result without any additional explanation:\\n" + text;
    }
`;

const HYMT_NEW = `  async function hymtTranslate({ text, to, context = [], terms = [], post, timeoutMs = 60000 }) {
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

`;

module.exports = function localTranslateAccuracy(patchDir) {
  const core = path.join(patchDir, 'contentscript', 'bt-translate-core.js');
  let s = fs.readFileSync(core, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const swap = (from, to, what) => {
    if (!s.includes(from)) throw new Error('local-translate-accuracy: 找不到 ' + what);
    s = s.replace(from, () => to);
  };
  const idioms = fs.readFileSync(path.join(__dirname, 'assets', 'chat-idioms.js'), 'utf8').replace(/\r\n/g, '\n');
  const at = idioms.indexOf('const CHAT_IDIOMS');
  if (at < 0) throw new Error('local-translate-accuracy: chat-idioms.js 里没有 CHAT_IDIOMS');
  swap('    backgroundItemChars: 600,\n  };\n', '    backgroundItemChars: 600,\n    maxRefs: 8,\n  };\n' +
    HELPERS.replace('__IDIOMS__', () => idioms.slice(at).trim()), 'HYMT 配置');
  swap(PROMPT_OLD, PROMPT_NEW, 'hymtPrompt');
  swap('function hymtBody(text, to, { background = "", attempt = 0 } = {}) {', 'function hymtBody(text, to, { background = "", refs = [], attempt = 0 } = {}) {', 'hymtBody');
  swap('content: hymtPrompt(text, to, background) }', 'content: hymtPrompt(text, to, background, refs) }', 'hymtBody 提示词');
  swap('|背景对话（仅供理解语境）/i;', '|背景对话（仅供理解语境）|参考下面的翻译|Reference the following translations/i;', 'HY_PROMPT_ECHO');
  swap('function hymtProblem(parsed, to) {', String.raw`function dialogueEcho(output, source) {
    // Background turns may be translated too. Preserve dialogue pasted as the source.
    const turns = value => (String(value || "").match(/^[ \t]*(?:[-*•][ \t]*)?(?:\*\*)?(?:【(?:我|对方|對方|他们|他們)】|\[(?:me|them|我|对方)\]|(?:me|them|我|对方|對方|他们|他們|她们|她們|本人|用户|用戶)[ \t]*[:：])/gim) || []).length;
    return turns(output) >= 2 && turns(source) === 0;
  }
  function promptEcho(output, source) {
    if (dialogueEcho(output, source)) return true;
    const original = String(source || "").toLowerCase();
    const markers = String(output || "").match(new RegExp(HY_PROMPT_ECHO.source, "ig")) || [];
    return markers.some(marker => !original.includes(marker.toLowerCase()));
  }
  function hymtProblem(parsed, to, source = "") {`, 'promptEcho');
  swap('if (HY_PROMPT_ECHO.test(parsed.text))', 'if (promptEcho(parsed.text, source))', '原文中的标签');
  // AI 只清除完整回显的指令块，不能把问题原文当译文发送。
  swap('    const src = String(source || "").trim();\n    text = text.replace(/^(?:PREVIOUS MESSAGES|Earlier messages)',
    '    const src = String(source || "").trim();\n    if (echoedInstruction(text, src)) return "";\n    text = text.replace(/^(?:PREVIOUS MESSAGES|Earlier messages)', 'AI 模板回显');
  swap('  function cleanOutput(out, source = "") {', String.raw`  function echoedInstruction(out, src) {
    const marker = /# Message to translate(?: \(written by [^)]*\))?\s*<source>|You translate chat messages into [^\n]+\n+## Style guide|<rules>[\s\S]*?<\/rules>\s*<context>|只需要输出翻译后的结果，不要额外解释|only output the translated result without any additional explanation/i;
    return dialogueEcho(out, src) || (marker.test(out) && !marker.test(src));
  }
  function cleanOutput(out, source = "") {`, 'AI 回显检测');
  const a = s.indexOf('  async function hymtTranslate({');
  const b = s.indexOf('  // ===== AI 通道：提示词 =====');
  if (a < 0 || b < a) throw new Error('local-translate-accuracy: 找不到 hymtTranslate');
  s = s.slice(0, a) + HYMT_NEW + s.slice(b);
  swap('hymtTranslate, looksRepetitive,', 'hymtTranslate, looksRepetitive, dialogueEcho, CHAT_IDIOMS, guessLanguages, idiomRefs, hymtRefs, protectedTokens, missingTokens,', '导出列表');
  fs.writeFileSync(core, s);

  // 网页里：把术语库里命中的词（目标语言对得上的）交给混元
  const wbx = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let w = fs.readFileSync(wbx, 'utf8').replace(/\r\n/g, '\n');
  const call = 'TC.hymtTranslate({ text: t.text, to: t.to, context, post:';
  if (!w.includes(call)) throw new Error('local-translate-accuracy: 找不到 startHymt 的调用');
  w = w.replace(call, () => 'TC.hymtTranslate({ text: t.text, to: t.to, context, terms: (() => { try { return matchedTerms(cfg.productivity, t.text, t.to).map(r => [r.source, r.target || r.source]); } catch { return []; } })(), post:');
  function webSwap(before,after){
    if(w.split(before).length!==2)throw Error('Unexpected translation adapter: '+before);
    w=w.replace(before,()=>after);
  }
  const retryDeepL = require('./retry-deepl.cjs');
  webSwap('    function startRequest(t) {', '    '+retryDeepL.toString()+'\n    function startRequest(t) {');
  const rejectExtras = 'if (extraKeys.length && !t.noExtras && TC.paramRejected(res.status, res.responseText)) {';
  webSwap(rejectExtras, 'if (retryDeepL(t, res, startRequest)) return;\n                    '+rejectExtras);
  webSwap('if (item && item.text) {','if (item && item.text && !TC.dialogueEcho(item.text,src)) {');
  webSwap('if(saved.text)return saved.text;', 'if(saved.text&&!TC.dialogueEcho(saved.text,src))return saved.text;');
  webSwap("onerror: () => finish(t, Error('连不上翻译服务（请检查网络或代理）'))",
    "onerror: () => finish(t, Error(p?.provider==='deepl'?'DeepL 连接失败，请检查网络和这条密钥的代理设置，再点 ↻ 重试':'连不上翻译服务（请检查网络或代理）'))");
  webSwap("if (res.status < 200 || res.status >= 300) {\n                        finish(t, Error(res.status===402",
    `if (res.status < 200 || res.status >= 300) {
                        const reason = p?.provider==='deepl' && ({401:'请检查 API 密钥',403:'请检查密钥及 Free / Pro 接口',429:'请求过多，请稍后重试',456:'翻译额度已用完'})[res.status];
                        if(reason)return finish(t, Error('DeepL '+res.status+' · '+reason));
                        finish(t, Error(res.status===402`);
  webSwap("out = (!isReply && p && p.provider !== 'deepl') ? TC.cleanOutput(out, t.text) : out.trim();",
    `if (!isReply && p && p.provider !== 'deepl' && TC.dialogueEcho(out,t.text)) {
                            if (!hasContext || t.strict || t.lostContext) throw Error('译文混入其他对话，请刷新重试');
                            t.contextMessages=[];t.lostContext=true;
                            clearTimeout(t.timer);t.transport=null;
                            return startRequest(t);
                        }
                        out = (!isReply && p && p.provider !== 'deepl') ? TC.cleanOutput(out, t.text) : out.trim();`);
  fs.writeFileSync(wbx, w);
};
