  window.addEventListener('keydown', beginEdit, true);
  window.addEventListener('beforeinput', beginEdit, true);
  window.addEventListener(
    'input',
    (e) => {
      // Shadow inputs are retargeted to our host. The safe field checks its
      // own chat before editing, so this can't be a native editor change.
      if (e.__btTypingOnly || own(e.target)) return;
      // window capture runs before document capture sync(); sync first so the
      // first keystroke after closing a photo/caption modal is not dropped.
      const targetEl =
        editor?.isConnected && editor.contains(e.target)
          ? editor
          : e.isTrusted && !editorWrites.busy
            ? sync(e.target)
            : null;
      if (!targetEl || !targetEl.contains(e.target)) return;
      if (editorWrites.busy) {
        if (e.isTrusted && editorWrites.target && !same(targetEl, editorWrites.target) && !globalThis.__btTrustedWriteCheck) {
          cancel();
          // The normal changed() listener is suspended until the host write resolves.
          observed = value(targetEl);
          editRev++;
          typed.set(targetEl, snapshot(targetEl));
        }
        return;
      }
      // Ignore synthetic no-op input events (e.g. Quill async normalization after
      // translateDraft finishes) when the verified draft did not change.
      if (!e.isTrusted && translated?.verified) {
        const reason = translationIssue(translated);
        if (!reason) return;
        btLog('warn', 'untrusted-input-cancel:' + reason);
      }
      if (!e.isTrusted && !translated && typed.has(targetEl) && !validReason(typed.get(targetEl))) return;
      // A restored native draft may report its initial value after inspection
      // starts. Ignore only an exact echo before any write or send verification.
      if (!e.isTrusted && !e.isComposing && !edit && !translated && !machine.verifying &&
          safeComposer?.samePendingDraft(targetEl)) return;
      const fromGesture =
        !e.isTrusted &&
        trustedGesture &&
        trustedGesture.el === targetEl &&
        performance.now() <= trustedGesture.until;
      finishEdit((e.isTrusted || fromGesture) && !e.isComposing && edit?.e.type === 'beforeinput' ? edit : null);
      if (e.isTrusted || fromGesture) remember(targetEl);
      else typed.delete(targetEl);
    },
    true,
  );
