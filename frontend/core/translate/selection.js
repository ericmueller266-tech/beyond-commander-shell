/* BT_TRANSLATION_SELECT_V1 */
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
/* /BT_TRANSLATION_SELECT_V1 */
