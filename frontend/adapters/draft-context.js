    function modalBlocks(input, menuOnly = false) {
  return [...document.querySelectorAll(menuOnly ? '[role="menu"]' :
    'dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.dlg-overlay,.gif-overlay')]
    .some(n => !n.contains(input) && !n.closest('[hidden],[aria-hidden="true"]') &&
      n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
}
    function watchComposer(input) {
  const area = input.closest('footer,.CompositionArea,.module-composition-area,[data-testid="conversation-compose-box"],[class*="composer" i],form') || input.parentElement;
  const selector = '.module-quote,[data-testid*="quoted" i],[data-testid*="reply-context" i],[data-testid*="reply-preview" i],[data-quoted-message-id],[data-reply-to],[class*="reply-preview" i],[aria-label^="Replying to" i],[aria-label^="正在回复"]';
  const quote = () => area?.querySelector(selector) || null;
  const signature = node => node && JSON.stringify([node.dataset.quotedMessageId,node.dataset.replyTo,node.dataset.id,node.dataset.messageId,node.textContent]);
  const original = quote(), before = signature(original);
  // One observer per composer, including changes which were reverted before
  // translation completed. Drain pending records during synchronous rechecks.
  const history = watchComposer.history ??= new WeakMap();
  let entry=history.get(area);
  if (!entry && area && typeof MutationObserver==='function') {
    const update=records=>{
      for (const r of records) {
        const target=r.target.nodeType===1?r.target:r.target.parentElement;
        if (target?.closest(selector) || [...r.addedNodes,...r.removedNodes].some(n=>n.matches?.(selector)||n.querySelector?.(selector))) {
          entry.version++;
          return;
        }
      }
    };
    const observer=new MutationObserver(update);
    entry={version:0,read:()=>{update(observer.takeRecords());return entry.version;}};
    observer.observe(area,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['data-quoted-message-id','data-reply-to','data-id','data-message-id']});
    history.set(area,entry);
  }
  const version=entry?.read(), thread=btSite.threadRevision?.();
  const header=messageRules.fallbackHeader(input);
  function plainSurface() {
    // A restored editor may be nested below a sibling quote or attachment tray.
    const scope=input.closest('footer,.CompositionArea') || area;
    return !original && !scope.querySelector(selector) && !input.closest('dialog,[role=dialog],[aria-modal=true]') &&
      !composerAdapter.hasPreview(scope) && ![...scope.querySelectorAll('input[type=file]')].some(n=>n.files?.length);
  }
  // 发送只校验输入区。异步写入、修订和快捷回复仍需绑定原聊天。
  const sameQuote=() => version===entry?.read() && original === quote() && signature(original) === before;
  const body=(plainOnly=false) => sameQuote() && !modalBlocks(input) &&
    (!plainOnly || plainSurface());
  const safe=(plainOnly=false) => body(plainOnly) &&
    (messageRules.hasThread?.() ?? true) && thread===btSite.threadRevision?.() &&
    header===messageRules.fallbackHeader(input);
  safe.body=body;
  safe.sameQuote=sameQuote;
  return safe;
}
