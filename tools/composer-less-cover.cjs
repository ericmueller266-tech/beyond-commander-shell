const fs = require('node:fs');
const path = require('node:path');

// 客户反馈（WhatsApp）：回车翻译后，“已替换，再按 Enter 发送；Ctrl+Z 撤销”提示条固定在离底部 132 像素的地方，
// 正好盖在输入框上方的“中文回翻”上，要核对的回翻看不到（“遮挡太严重”）。
// 现在：回翻 / 译文预览那一栏露着时，提示条挪到它上方 8 像素；那一栏变高（回翻出来、换行）时跟着挪。没有那一栏时照旧。
function edit(s, from, to, what) {
  if (s.includes(to)) return s;
  if (!s.includes(from)) throw Error('wbx-translate.js changed shape (' + what + '); update tools/composer-less-cover.cjs');
  return s.replace(from, to);
}
module.exports = function composerLessCover(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8');
  s = edit(s,
    '    function notify(text) {\n',
    '    // 提示条不盖住输入框上方的回翻 / 预览栏：那一栏露着时放到它上方\n' +
    '    function placeToast() {\n' +
    '        if (!toast) return;\n' +
    '        const r = strip && !strip.hidden ? strip.getBoundingClientRect() : null;\n' +
    '        const v = r && r.height ? Math.max(132, Math.round(innerHeight - r.top + 8)) + \'px\' : \'\';\n' +
    '        if (toast.style.bottom !== v) toast.style.bottom = v;\n' +
    '    }\n' +
    '    function notify(text) {\n', 'placeToast');
  s = edit(s,
    '        toast.hidden = false;\n        clearTimeout(toastTimer);',
    '        toast.hidden = false; placeToast();\n        clearTimeout(toastTimer);', 'notify');
  s = edit(s,
    '        strip.id = \'bt-strip\'; strip.dataset.trOwned = \'1\'; strip.hidden = true;',
    '        strip.id = \'bt-strip\'; strip.dataset.trOwned = \'1\'; strip.hidden = true;\n        try { new ResizeObserver(() => placeToast()).observe(strip); } catch {}', 'buildStrip');
  s = edit(s,
    '        if (strip.hidden === show) strip.hidden = !show;\n        if (!show) return;',
    '        if (strip.hidden === show) strip.hidden = !show;\n        if (!show) { placeToast(); return; }', 'anchorStrip hide');
  s = edit(s,
    '        if (css !== stripCss) { stripCss = css; strip.style.cssText = css; }',
    '        if (css !== stripCss) { stripCss = css; strip.style.cssText = css; }\n        placeToast();', 'anchorStrip place');
  fs.writeFileSync(file, s);
};
