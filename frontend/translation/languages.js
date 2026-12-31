  // ===== 语言名 =====
  // 腾讯混元：官方要求中文提示里用中文名、英文提示里用英文名（官方语言表：中文 / Chinese）
  const HY_NAME_ZH = {
    "zh-CN": "中文", yue: "粤语", en: "英语", es: "西班牙语", ja: "日语", ko: "韩语", fr: "法语", de: "德语", pt: "葡萄牙语",
    ru: "俄语", it: "意大利语", nl: "荷兰语", pl: "波兰语", tr: "土耳其语", ar: "阿拉伯语", id: "印尼语",
    vi: "越南语", th: "泰语", ms: "马来语", hi: "印地语", tl: "菲律宾语","da":"丹麦语","sv":"瑞典语","fi":"芬兰语","el":"希腊语","ga":"爱尔兰语","cs":"捷克语","sk":"斯洛伐克语","hu":"匈牙利语","ro":"罗马尼亚语","bg":"保加利亚语","hr":"克罗地亚语","sl":"斯洛文尼亚语","et":"爱沙尼亚语","lv":"拉脱维亚语","lt":"立陶宛语","mt":"马耳他语","uk":"乌克兰语","be":"白俄罗斯语","no":"挪威语","se":"萨米语（北萨米语）","is":"冰岛语","sr":"塞尔维亚语","bs":"波斯尼亚语","cnr":"黑山语","mk":"马其顿语","sq":"阿尔巴尼亚语","lb":"卢森堡语","rm":"罗曼什语","ca":"加泰罗尼亚语","la":"拉丁语","cy":"威尔士语","eu":"巴斯克语","gl":"加利西亚语","gd":"苏格兰盖尔语","fo":"法罗语","hy":"亚美尼亚语","ka":"格鲁吉亚语","az":"阿塞拜疆语","kk":"哈萨克语",
  };
  const HY_NAME_EN = {
    "zh-CN": "Chinese", yue: "Cantonese", en: "English", es: "Spanish", ja: "Japanese", ko: "Korean", fr: "French", de: "German",
    pt: "Portuguese", ru: "Russian", it: "Italian", nl: "Dutch", pl: "Polish", tr: "Turkish", ar: "Arabic",
    id: "Indonesian", vi: "Vietnamese", th: "Thai", ms: "Malay", hi: "Hindi", tl: "Filipino","da":"Danish","sv":"Swedish","fi":"Finnish","el":"Greek","ga":"Irish","cs":"Czech","sk":"Slovak","hu":"Hungarian","ro":"Romanian","bg":"Bulgarian","hr":"Croatian","sl":"Slovenian","et":"Estonian","lv":"Latvian","lt":"Lithuanian","mt":"Maltese","uk":"Ukrainian","be":"Belarusian","no":"Norwegian","se":"Northern Sami","is":"Icelandic","sr":"Serbian","bs":"Bosnian","cnr":"Montenegrin","mk":"Macedonian","sq":"Albanian","lb":"Luxembourgish","rm":"Romansh","ca":"Catalan","la":"Latin","cy":"Welsh","eu":"Basque","gl":"Galician","gd":"Scottish Gaelic","fo":"Faroese","hy":"Armenian","ka":"Georgian","az":"Azerbaijani","kk":"Kazakh",
  };
  // AI 提示词里的目标语言：中文写明简体
  // BT_CANTONESE_V1：粤语要写成香港人平时打字的样子
  const AI_NAME = { ...HY_NAME_EN, "zh-CN": "Simplified Chinese", yue: "Hong Kong Cantonese (everyday written Cantonese as people in Hong Kong type it, in Traditional Chinese characters, e.g. 係、唔、咗、嘅、佢、啲)", tl: "Filipino (Tagalog)" };
  const aiTarget = (to) => AI_NAME[to] || to;

  // ===== 是不是中文 =====
  // 以前只要出现一个汉字就当中文：西语、英语消息里夹一个中文名字、地址，就不会翻成中文。
  // 现在看汉字和拉丁字母单词谁占主体；夹着英文单词时，还要有“的、了、我、这”这类只有在说中文时才会出现的字。
  const RE_HAN = /[㐀-䶿一-鿿豈-﫿]/g;
  const RE_KANA = /[぀-ヿㇰ-ㇿ]/;
  const RE_HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/;
  const RE_LATIN_WORD = /[A-Za-zÀ-ɏ]+/g;
  const RE_ZH_GRAMMAR = /[的了吗呢吧啊呀嘛是在我你他她们这那个不没有就都也很要会能把被给让到吧哦嗯]/;
  function scriptStats(text) {
    const s = String(text || "").replace(/__BT_URL_\d+__/gi, " ");
    return {
      han: (s.match(RE_HAN) || []).length,
      latinWords: (s.match(RE_LATIN_WORD) || []).length,
      kana: RE_KANA.test(s),
      hangul: RE_HANGUL.test(s),
      grammar: RE_ZH_GRAMMAR.test(s),
    };
  }
  function isChineseText(text) {
    const st = scriptStats(text);
    if (st.kana || st.hangul || !st.han) return false;
    if (!st.latinWords) return true;
    // 有“的、了、我、这”这类字：是在用中文说话，夹几个英文词也算中文（“我今天 work from home”）
    if (st.grammar) return st.han * 1.2 >= st.latinWords;
    // 没有：多半只是夹了中文名字、地名、菜名（“I love 北京烤鸭”“Me llamo 李明”）
    return st.latinWords <= 1 && st.han * 0.6 >= st.latinWords;
  }
  // 免费引擎的原文语言提示：明确是中文时告诉引擎，其余交给引擎自动识别
  // 粤语：有“嘅、唔、咗、佢”这类普通话不用的字（两个以上；很短的消息一个就算）
  const RE_YUE = /[嘅唔咗佢冇啲喺嚟乜嘢睇哋嗰啱噉咩搵諗㗎喎囉嘞嚿攞冚瞓]|點解|邊個|而家|琴日|聽日|係咪|唔該|多謝晒/g;
  function isCantoneseText(text) {
    const s = String(text || "");
    if (/[我你佢]係|今日過得點|過得點呀|过得点呀|你個臭|我系一名/.test(s)) return true;
    if (!isChineseText(s)) return false;
    const hits = (s.match(RE_YUE) || []).length;
    return hits >= 2 || (hits === 1 && s.replace(/\s/g, "").length <= 12);
  }
