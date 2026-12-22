'use strict';
// Isolated extension world. This helper only writes text explicitly supplied by the copy button.
globalThis.btCopyText = async function btCopyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch {}
  if (!document.body || (document.hasFocus && !document.hasFocus())) throw Error('请点回网页后再复制到剪贴板');
  const previous = document.activeElement;
  const selection = document.getSelection?.();
  const anchor = selection?.anchorNode, anchorOffset = selection?.anchorOffset;
  const end = selection?.focusNode, endOffset = selection?.focusOffset;
  const fieldSelection = previous && typeof previous.selectionStart === 'number'
    ? [previous.selectionStart, previous.selectionEnd, previous.selectionDirection] : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.append(field);
  try {
    field.focus?.({preventScroll:true});
    field.select();
    if (!document.execCommand('copy')) throw Error('未写入剪贴板');
  } finally {
    const restore = document.activeElement === field;
    field.remove();
    if (restore) {
      if (previous?.isConnected && previous !== document.body) previous.focus({preventScroll:true});
      if (fieldSelection && document.activeElement === previous) previous.setSelectionRange(...fieldSelection);
      else if (anchor?.isConnected && end?.isConnected) {
        try { selection.setBaseAndExtent(anchor, anchorOffset, end, endOffset); } catch {}
      }
    }
  }
};
