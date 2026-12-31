  const editSelector =
    '[contenteditable]:not([contenteditable="false"]),textarea,input[type=text],input:not([type])';
  // Cache only selector membership in the isolated world. The browser can
  // replace a composer inside an input handler, before an observer callback.
  // Drain the queue synchronously and always recheck focus, layout and values.
  function candidates(selector, attributeFilter, root) {
    let list, observer;
    // These selectors depend on elements and attributes, never the text
    // inside a message. Replacing a text node cannot change membership.
    const element = node => node.nodeType === 1;
    const invalidate = records => {
      if (!list) return;
      for (const record of records) {
        if (record.type !== 'childList' || Array.prototype.some.call(record.addedNodes, element) ||
            Array.prototype.some.call(record.removedNodes, element)) {
          list = null;
          return;
        }
      }
    };
    return () => {
      const scope = root || document;
      if (!messages || typeof MutationObserver !== 'function') return [...scope.querySelectorAll(selector)];
      if (!observer) {
        observer = new MutationObserver(invalidate);
        observer.observe(scope, {subtree:true,childList:true,attributes:true,attributeFilter});
      }
      const pending = observer.takeRecords();
      if (pending.length) invalidate(pending);
      return list ??= [...scope.querySelectorAll(selector)];
    };
  }
  const fields = candidates(editSelector, ['contenteditable','type']);
  const dialogs = candidates('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.dlg-overlay,.gif-overlay',
    ['open','aria-modal','role','class']);
  const covers = btSite.coverSelector && candidates(btSite.coverSelector, btSite.coverAttributes);
  const obstructed = input => !!covers && covers().some(n => btSite.coversComposer(n, input));
  const buttonSelector = 'button,[role="button"],input[type="submit"]';
  const scopeSelector = '[role="dialog"],#main,[role="main"],main';
  const node = (x) => (x?.nodeType === 1 ? x : x?.parentElement);
  const owned = (x) => !!node(x)?.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
  const active = btSite.active;
  const extraSite = !!btSite.extra;
  const text = (el) => (readSendEditor(el, 'visible') ?? el?.value ?? el?.innerText ?? '').trim();
  const visible = (el) => {
    if (!el?.isConnected || el.closest('[hidden],[aria-hidden="true"],[inert]') || !el.getClientRects().length) return false;
    const style=getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };
  const hint = (el) =>
    ['aria-label', 'title', 'data-placeholder', 'placeholder', 'data-testid']
      .map((k) => el.getAttribute(k) || '')
      .join(' ');
