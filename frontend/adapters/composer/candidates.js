  const editSelector =
    '[contenteditable]:not([contenteditable="false"]),textarea,input[type=text],input:not([type])';
  // Cache only selector membership in the isolated world. The browser can
  // replace a composer inside an input handler, before an observer callback.
  // Drain the queue synchronously and always recheck focus, layout and values.
  function candidates(selector, attributeFilter, root, localSelector = false) {
    let list, observer;
    // These selectors depend on elements and attributes, never the text
    // inside a message. Replacing a text node cannot change membership.
    const element = node => node.nodeType === 1;
    // Only document-wide selectors depending on the node itself qualify.
    // A moved match is found in its added subtree, including order changes.
    // A removed subtree can be emptied before delivery, so check the old
    // members themselves instead of searching just the removed subtree.
    const matches = n => Element.prototype.matches.call(n, selector);
    const addedMatch = n => element(n) && (matches(n) || Element.prototype.querySelector.call(n, selector));
    const invalidate = records => {
      if (!list) return;
      // For large batches a single fresh query costs less than checking each subtree.
      const incremental = localSelector && records.length <= 32 && list.length <= 16;
      let removed = false;
      for (const record of records) {
        if (record.type === 'attributes') {
          if (incremental && matches(record.target) === list.includes(record.target)) continue;
        } else if (incremental && record.addedNodes.length <= 16) {
          if (!Array.prototype.some.call(record.addedNodes, addedMatch)) {
            removed ||= Array.prototype.some.call(record.removedNodes, element);
            continue;
          }
        } else if (!Array.prototype.some.call(record.addedNodes, element) &&
                   !Array.prototype.some.call(record.removedNodes, element)) continue;
        list = null;
        return;
      }
      if (removed && list.some(n => !document.contains(n) || !matches(n))) list = null;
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
  const fields = candidates(editSelector, ['contenteditable','type'], undefined, true);
  const dialogs = candidates('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.dlg-overlay,.gif-overlay',
    ['open','aria-modal','role','class'], undefined, true);
  const covers = btSite.coverSelector && candidates(btSite.coverSelector, btSite.coverAttributes);
  const obstructed = input => !!covers && covers().some(n => btSite.coversComposer(n, input));
  const buttonSelector = 'button,[role="button"],input[type="submit"]';
  const scopeSelector = '[role="dialog"],#main,[role="main"],main';
  const node = (x) => (x?.nodeType === 1 ? x : x?.parentElement);
  const owned = (x) => !!node(x)?.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
  const active = btSite.active;
  const extraSite = !!btSite.extra;
  const text = (el) => (readSendEditor(el, 'visible') ?? el?.value ?? el?.innerText ?? '').trim();
  // In the isolated world a positive browser check avoids materializing a
  // DOMRectList for each candidate. Keep the old style and box checks for
  // uncertain results, other namespaces and the page-side guard.
  const appearance = {checkVisibilityCSS:true};
  const visible = (el) => {
    if (!el?.isConnected || el.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
    if (messages && typeof HTMLElement==='function' && el instanceof HTMLElement &&
        Element.prototype.checkVisibility?.call(el,appearance)) return true;
    if (!el.getClientRects().length) return false;
    const style=getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };
  const hint = el => [el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-placeholder'),
    el.getAttribute('placeholder'),el.getAttribute('data-testid')].join(' ');
