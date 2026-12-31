  // A trusted edit can retain the translation history, never a send
  // ticket. Capture the verified draft before the browser changes it.
  let edit;
  function noteTrustedGesture(e) {
    if (!e.isTrusted || e.isComposing || e.keyCode === 229 || editorWrites.busy || draftTask.busy || composing || machine.ime || machine.verifying || machine.approved)
      return;
    if (
      e.type === 'beforeinput' &&
      !/^(insertText|insertReplacementText|insertFromPaste|insertLineBreak|insertCompositionText|delete\w+)$/.test(e.inputType)
    )
      return;
    if (e.type === 'keydown' && (e.ctrlKey || e.metaKey || e.altKey || ['Enter', 'Shift', 'Control', 'Alt', 'Meta', 'Escape', 'Tab'].includes(e.key)))
      return;
    const targetEl = composerAdapter.editorAt(e.target);
    if (!targetEl) return;
    const gesture = (trustedGesture = { el: targetEl, until: performance.now() + 80 });
    if (targetEl.isContentEditable && e.type === 'beforeinput') {
      const beforeRaw = readSendEditor(targetEl, 'raw');
      const obs = new MutationObserver(() => {
        if (trustedGesture === gesture && !editorWrites.busy && !draftTask.busy && !composing && !machine.ime && readSendEditor(targetEl, 'raw') !== beforeRaw) {
          remember(targetEl);
        }
      });
      obs.observe(targetEl, { subtree: true, childList: true, characterData: true });
      setTimeout(() => {
        obs.disconnect();
        if (trustedGesture === gesture) trustedGesture = null;
      }, 0);
    }
  }
  function beginEdit(e) {
    noteTrustedGesture(e);
    if (editorWrites.busy && e.isTrusted && editor?.contains(e.target) && editorWrites.target && same(editor, editorWrites.target) &&
        (e.type === 'beforeinput' || ['Backspace','Delete'].includes(e.key))) cancel();
    if (e.type === 'keydown' && !['Backspace', 'Delete'].includes(e.key)) return;
    const s = translated;
    if (
      !s?.verified ||
      !s.el.contains(e.target) ||
      (e.type === 'keydown' && !s.el.isContentEditable) ||
      !e.isTrusted ||
      e.isComposing ||
      e.keyCode === 229 ||
      machine.verifying ||
      machine.approved ||
      document.activeElement !== s.el ||
      leaksChinese(s.text) ||
      !valid(s) ||
      needsReview() ||
      !strictGuardReady() ||
      document.hidden ||
      offline() ||
      composing ||
      machine.ime ||
      editorWrites.busy ||
      draftTask.busy
    )
      return;
    if (
      e.type === 'beforeinput' &&
      !/^(insertText|insertReplacementText|insertFromPaste|insertLineBreak|delete\w+)$/.test(e.inputType)
    )
      return;
    const action = (edit = { s, e });
    // Lexical and Draft can cancel native deletion and commit their
    // own DOM mutation without an input event. Limit observation to
    // this gesture, and never treat a later page rewrite as an edit.
    if (s.el.isContentEditable) {
      const observer = new MutationObserver(() => {
        if (edit === action && e.defaultPrevented && readSendEditor(s.el, 'raw') !== s.raw) finishEdit(action);
      });
      observer.observe(s.el, { subtree: true, childList: true, characterData: true });
      action.observer = observer;
    }
    setTimeout(() => {
      action.observer?.disconnect();
      if (edit === action) edit = null;
    }, 0);
  }
  function finishEdit(action) {
    edit = null;
    action?.observer?.disconnect();
    const s = action?.s;
    const retain =
      s &&
      s === translated &&
      s.el === editor &&
      s.epoch === epoch &&
      s.rev === editRev &&
      s.config === configRev &&
      s.mark === stamp(editor) &&
      s.safe() &&
      !machine.verifying &&
      !machine.approved &&
      !composing &&
      !machine.ime &&
      !editorWrites.busy &&
      !draftTask.busy &&
      !document.hidden;
    cancel();
    if (!retain) return;
    changed();
    const text = s.exactText ? readSendEditor(editor,'visible') : value(editor);
    // Keep native whitespace until final verification, including between edits.
    const current = readSendEditor(editor, 'raw');
    if (current != null && text && !leaksChinese(current) && !leaksChinese(text))
      translated = { ...s, text, raw: current, rev: editRev, edited: true };
  }
