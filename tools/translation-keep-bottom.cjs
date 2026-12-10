const fs = require('node:fs');
const path = require('node:path');

// 客户反馈（WhatsApp）：翻译的消息多时，打开聊天 / 关掉再打开，不停在最底部的新消息，而是停在上面。
// 网站打开聊天时先滚到最底部，随后我们往每条消息下面加译文、译文出来后又变高，内容整体变高而滚动位置不动，画面就被挤到上面。
// 现在：聊天原本停在最底部（离底部 60 像素以内）时，译文加进来 / 变高后把它重新贴到底部；往上翻看旧消息时不动。
const MARK = '/* BT_TRANSLATION_BOTTOM_V1 */';
const BLOCK = MARK + `
;(() => {
  const stick = new WeakMap();
  const gap = s => s.scrollHeight - s.scrollTop - s.clientHeight;
  const scroller = el => {
    for (let n = el && el.parentElement; n && n !== document.body; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  };
  // 用户（或网站）滚动后记下：是不是停在底部。我们自己加译文只让内容变高，不会触发滚动，记下的状态还是加之前的
  document.addEventListener('scroll', e => { const s = e.target; if (s && s.nodeType === 1) stick.set(s, gap(s) < 60); }, { capture: true, passive: true });
  const pin = row => {
    const s = scroller(row); if (!s) return;
    if (!stick.has(s)) stick.set(s, gap(s) - row.offsetHeight < 60);   // 还没滚动过：按加译文之前的位置算
    if (stick.get(s) && gap(s) > 1) s.scrollTop = s.scrollHeight;
  };
  const sizes = new ResizeObserver(list => { for (const x of list) if (x.target.isConnected) pin(x.target); });
  const seen = new WeakSet();
  const watch = row => { if (seen.has(row)) return; seen.add(row); sizes.observe(row); pin(row); };
  new MutationObserver(list => {
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList.contains('ct-row')) watch(n); else if (n.querySelector) n.querySelectorAll('.ct-row').forEach(watch);
    }
  }).observe(document, { childList: true, subtree: true });
})();
/* /BT_TRANSLATION_BOTTOM_V1 */`;

module.exports = function translationKeepBottom(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8');
  if (!s.includes(MARK)) s = s.replace(/\s*$/, '\n' + BLOCK + '\n');
  fs.writeFileSync(file, s);
};
