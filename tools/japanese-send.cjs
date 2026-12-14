const fs = require('node:fs');
const path = require('node:path');

// 发送语言是日语（或粤语）时：译文本来就带汉字和「。」「、」这类标点，不能当成“没翻译成功的中文”拦下。
// 以前日语译文一律被拦（“译文仍含中文…已拦截、未写入”），日语根本发不出去。
//  - 写进输入框前：粤语照旧放行；日语要带假名才算真的翻成了日语（全是汉字的多半是中文回显）
//  - 发送时：刚翻好、一个字没改的日语译文可以发（和粤语一样），改过的照样拦，要重新翻译
const MARK = 'BT_JAPANESE_SEND_V1';
module.exports = function japaneseSend(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const swap = (a, b) => {
    if (s.split(a).length !== 2) throw Error('japanese-send: 找不到 ' + a.slice(0, 60));
    s = s.replace(a, () => b);
  };
  swap("    function yueDraftOk(text) { return cfg.lang === 'yue' && ",
    "    // " + MARK + "\n" +
    "    const hanTarget = () => cfg.lang === 'yue' || cfg.lang === 'ja';\n" +
    "    const hanOk = text => cfg.lang === 'yue' || (cfg.lang === 'ja' && /[\\u3040-\\u30ff]/.test(String(text || '')));\n" +
    "    function yueDraftOk(text) { return hanTarget() && ");
  swap("            if (cfg.lang !== 'yue' && leaksChinese(result)) {", "            if (!hanOk(result) && leaksChinese(result)) {");
  swap("(cfg.lang === 'yue' || !leaksChinese(result))", "(hanOk(result) || !leaksChinese(result))");
  swap("(cfg.lang !== 'yue' && leaksChinese(out))", "(!hanOk(out) && leaksChinese(out))");
  fs.writeFileSync(file, s);
};
