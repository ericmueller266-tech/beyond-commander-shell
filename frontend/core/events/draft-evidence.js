  function validReason(s) {
    if (!s) return 'no-draft';
    if (s.el !== editor || choose(s.el) !== s.el) return 'el';
    if (!visible(s.el)) return 'visible';
    if (!s.safe.body(s.plainOnly, s.nativePlain)) return 'safe';
    if (s.epoch !== epoch) return 'epoch';
    if (s.rev !== editRev) return 'rev';
    if (s.config !== configRev) return 'config';
    // Read both representations from the same DOM walk. A new invocation
    // (including final event capture) always starts from the live editor.
    if (s.exactText) {
      const pair = readSendEditor(s.el, 'draftPair');
      if (!pair || pair.text !== s.text) return 'text';
      return pair.raw !== s.raw ? 'raw' : '';
    }
    if (s.text !== value(s.el)) return 'text';
    if (s.raw !== readSendEditor(s.el, 'raw')) return 'raw';
    return '';
  }
  function translationIssue(s) {
    const reason = validReason(s);
    // A rich editor can normalize trailing breaks or nonbreaking spaces after
    // the write. Keep the original scope and never renew a dispatch in flight.
    if (reason !== 'raw' || s !== translated || !s.el.isContentEditable ||
        machine.verifying || machine.approved || !exact(s.el, s.text)) return reason;
    const current = readSendEditor(s.el, 'raw');
    if (current == null || leaksChinese(current)) return reason;
    translated = { ...s, raw: current };
    return '';
  }
  function remember(el) {
    if (sync(el) !== el) return;
    dispatchedReply.delete(el);
    changed();
    const snap = snapshot(el);
    typed.set(el, snap);
    retainPlain(snap, readSendEditor(el, 'visible'));
    // Quill / Lexical often strip placeholder <br> or normalize \u00a0 in a
    // microtask right after capture-phase input without changing visible text.
    if (el.isContentEditable) {
      queueMicrotask(() => {
        if (
          typed.get(el) !== snap ||
          el !== editor ||
          editorWrites.busy ||
          draftTask.busy ||
          composing ||
          machine.ime ||
          machine.verifying ||
          machine.approved
        )
          return;
        if (
          snap.safe.body() &&
          snap.epoch === epoch &&
          snap.rev === editRev &&
          snap.config === configRev &&
          snap.text === value(el) &&
          snap.raw !== readSendEditor(el, 'raw')
        ) {
          typed.set(el, snapshot(el));
        }
      });
    }
  }
  function usable(s) {
    return (
      !!s &&
      s.verified &&
      (!btSite.requiresInline?.(s.el) || !!s.safeWriteCurrent) &&
      (!s.safeWriteCurrent || s.safeWriteCurrent()) &&
      !validReason(s) &&
      // Only non-exact snapshots used a trimmed value above. The separate
      // submitter/form and model checks in send-gate still run for both.
      (s.exactText || exact(s.el, s.text)) &&
      strictGuardReady() &&
      !document.hidden &&
      !offline() &&
      !composing &&
      !machine.ime &&
      !editorWrites.busy &&
      !draftTask.busy
    );
  }
