// Native Chromium windows and the WebView2 shell have separate focus owners.
function bindWorkspaceFocus(doc, api, state) {
  const command = 'button, [role="button"], [role="tab"], [role="menuitem"]';
  const toolbar = '.titlebar button, .navrow button';
  const fields = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  let owner = 'shell', lastShellIntent = 0;
  const notify = action => {
    const s = state();
    if (s?.activeId != null && !s.locked) api.inputOwner(action, s.activeId, s.layoutEpoch, Date.now());
  };
  function claim(action) {
    owner = 'shell'; lastShellIntent = Date.now(); notify(action);
  }
  doc.addEventListener('pointerdown', e => {
    if (e.button === 0 && e.target.closest(toolbar)) return;
    claim(e.target.closest(fields) ? 'edit' : 'shell');
  }, true);
  doc.defaultView.addEventListener('focus', () => {
    if (owner === 'page') notify('page');
  });
  doc.addEventListener('focusin', e => {
    if (e.target.closest(fields)) claim('edit');
    else if (e.target.closest('.modal-root, .lock, .cm')) claim('shell');
    else if (owner === 'page' && e.target.closest(command)) {
      e.target.blur(); notify('page');
    }
  }, true);
  doc.addEventListener('focusout', e => {
    if (e.target.closest(fields) && !e.relatedTarget?.closest(fields)) notify('endEdit');
  }, true);
  doc.addEventListener('mousedown', e => {
    if (e.button !== 0 || !e.target.closest(toolbar)) return;
    // Keep click, drag, and Tab navigation. Do not park the keyboard on a
    // momentary title-bar button after a mouse click.
    e.preventDefault();
    const previous = doc.activeElement;
    if (previous?.closest(command)) previous.blur();
  }, true);
  doc.addEventListener('click', e => {
    if (owner === 'page' && e.isTrusted && e.detail === 0 && e.target.closest(command)) {
      e.preventDefault(); e.stopImmediatePropagation(); notify('page');
    }
  }, true);
  doc.addEventListener('click', e => {
    if (e.detail > 0 && e.target.closest('#wMax')) notify('toolbar');
  });
  doc.addEventListener('keydown', e => {
    if (e.key === 'Tab') { claim('shell'); return; }
    if (owner === 'page' && e.target === doc.body && !e.repeat) notify('page');
    if (owner === 'page' && e.target.closest(command) && !e.target.closest(fields)) {
      // A packet delivered to an old shell control must not operate it.
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) notify('page');
    }
  }, true);
  doc.addEventListener('keyup', e => {
    if (owner === 'page' && e.target.closest(command) && !e.target.closest(fields)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  api.on('pagePointer', message => {
    const s = state();
    if (doc.getElementById('modalRoot')?.hidden === false) return;
    if (!s || s.locked || s.activeId !== message.tabId || s.layoutEpoch !== message.epoch || message.at < lastShellIntent) return;
    owner = 'page';
    const old = doc.activeElement;
    if (old?.closest(command + ', ' + fields)) old.blur();
  });
  const selectionChanged = s => {
    if (s?.layoutEpoch < state()?.layoutEpoch) return;
    if (s?.locked || s?.activeId !== state()?.activeId || s?.layoutEpoch !== state()?.layoutEpoch) owner = 'shell';
  };
  api.on('state', selectionChanged);
  api.on('selection', selectionChanged);
}
