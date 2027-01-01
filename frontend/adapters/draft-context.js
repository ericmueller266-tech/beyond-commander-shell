    function modalBlocks(input, menuOnly = false, nativePlain = false, displayMenu = null) {
  // Only an explicit plain-text send may ignore an idle menu. A focused or
  // linked picker can still own Enter even when it doesn't cover the button.
  function idleMenu(n) {
    if (!nativePlain || !n.matches('[role="menu"],[role=dialog][data-testid*="emoji" i],[role=dialog][aria-label*="emoji" i],[role=dialog][aria-label*="表情"]') ||
        n.matches('dialog,[aria-modal=true],.dlg-overlay,.gif-overlay') || n.querySelector('[contenteditable=true],textarea,input[type=file]')) return false;
    const owner=input.closest('[aria-controls],[aria-owns],[aria-activedescendant],[aria-expanded=true]');
    if (owner && (owner.matches('[aria-expanded=true]') ||
        ['aria-controls','aria-owns','aria-activedescendant'].some(k=>
          owner.getAttribute(k)?.split(/\s+/).some(id=>id && n.contains(document.getElementById(id)))))) return false;
    return !n.contains(document.activeElement) && !n.querySelector('[aria-selected=true],[aria-activedescendant],[role=option],[role=listbox]');
  }
  if(!menuOnly && composerAdapter.obstructed?.(input))return true;
  return composerAdapter.dialogs()
    .some(n => (!menuOnly || n.matches('[role="menu"]')) && !n.contains(input) && !n.closest('[hidden],[aria-hidden="true"]') &&
      n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && !idleMenu(n) &&
      !displayMenu?.(n,input));
}
    function watchComposer(input, allowIdleMenu = false) {
  // The reply can be a sibling of a nested form. Capture and recheck the same
  // outer composer so a stable quote is allowed and even a reverted change is observed.
  const scope = () => input.closest('footer,.CompositionArea') ||
    input.closest('.module-composition-area,[data-testid="conversation-compose-box"],[class*="composer" i],form') || input.parentElement;
  const area = scope();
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
      // Image emoji can change the entire quoted reply without changing textContent.
      attributeFilter:['data-quoted-message-id','data-reply-to','data-id','data-message-id','alt','data-emoji']});
    history.set(area,entry);
  }
  const version=entry?.read(), thread=btSite.threadRevision?.();
  const caption=btSite.watchCaption?.(input);
  const edit=messageRules.watchEdit?.(input);
  const header=messageRules.fallbackHeader(input);
  function plainSurface(nativePlain) {
    // hasPreview also reads the current FileList, including a file without a thumbnail.
    return (!original || nativePlain && !input.contains(original)) && !input.closest('dialog,[role=dialog],[aria-modal=true]') &&
      !!area && !composerAdapter.hasPreview(area);
  }
  // 原生输入区可在宿主核验期间被新会话复用。即使正文相同，也不能把授权交给新收件人。
  const recipient=messageRules.sendRecipient(input);
  const sameQuote=() => area===scope() && version===entry?.read() && original === quote() && signature(original) === before;
  const body=(plainOnly=false,nativePlain=allowIdleMenu) => recipient===messageRules.sendRecipient(input) &&
    sameQuote() && (!caption || caption()) && (!edit || edit()) && !modalBlocks(input,false,nativePlain) &&
    (!plainOnly || plainSurface(nativePlain));
  const safe=(plainOnly=false) => body(plainOnly) &&
    (messageRules.hasThread?.() ?? true) && thread===btSite.threadRevision?.() &&
    header===messageRules.fallbackHeader(input);
  safe.body=body;
  safe.sameQuote=sameQuote;
  safe.quoted=!!original;
  return safe;
}
