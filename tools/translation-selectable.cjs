const fs = require('node:fs');
const path = require('node:path');

// 气泡里的译文以前整行 pointer-events:none（点击穿透到网站），鼠标选不中、复制不了。
// 只让译文文字本身能选中（按钮照旧），网站其他行为不变。
// 只放开 CSS 还不够（build-316 上 WhatsApp 里照样选不中、复制不了）：网站自己在整页上监听鼠标按下 / 复制，
// 按在消息里不是它自己文字的地方会取消掉（不让选中），复制时又按它自己的规则重新拼剪贴板（我们的译文被丢掉）。
// 这几个事件从译文文字上来时，在网站的监听器之前（窗口上最先登记的捕获监听）截住：不取消默认动作，所以浏览器照常选字；
// 复制时选中的全在译文里，就把选中的文字原样放进剪贴板。按钮、原文和网站别的地方都不受影响。
const MARK = '/* BT_TRANSLATION_SELECT_V1 */';
const GUARD = MARK + `
;(() => {
  const inText = n => { const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && el.closest && el.closest('.ct-row > span'); };
  for (const type of ['pointerdown', 'mousedown', 'selectstart', 'dragstart', 'dblclick', 'click', 'pointerup', 'mouseup'])
    window.addEventListener(type, e => { if (inText(e.target)) e.stopImmediatePropagation(); }, true);
  window.addEventListener('copy', e => {
    const sel = getSelection(); if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const r = sel.getRangeAt(0), a = inText(r.startContainer), b = inText(r.endContainer);
    if (!a || a !== b || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', sel.toString());
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
})();
/* /BT_TRANSLATION_SELECT_V1 */`;

module.exports = function translationSelectable(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8');
  const old = '.ct-row > span { display: block; }';
  const now = '.ct-row > span { display: block; pointer-events: auto; cursor: text; -webkit-user-select: text; user-select: text; }';
  if (!s.includes(now)) {
    if (!s.includes(old)) throw Error('wbx-translate.js changed shape; update tools/translation-selectable.cjs');
    s = s.replace(old, now);
  }
  if (!s.includes(MARK)) s = s.replace(/\s*$/, '\n' + GUARD + '\n');
  fs.writeFileSync(file, s);
};
