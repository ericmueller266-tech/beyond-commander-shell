  function approvedBody(draft){
    // A safe write binds the exact approved body to this dispatch. It has no
    // native typing history or single-message override to authorize again.
    return draft===translated && draft.text===draft.approvedBody && (!draft.targetHan || hanOk(draft.text));
  }
  function safeTarget(draft){
    return draft?.safeWriteCurrent?.() && approvedBody(draft);
  }
  // Enter-only routes ask MAIN about Han before the final event check. The
  // overlay has no native translation history, so bind its answer to the
  // captured key and the verified body. MAIN still requires bt-final-enter.
  document.addEventListener('bt-verify-translated-han', e => {
    const el = composerAdapter.editorAt(e.target);
    if (!el) return;
    const ticket = machine.approved, draft = ticket?.state;
    if (draft?.safeWriteCurrent) {
      const key = ticket.captured;
      if (key?.target===el && key.currentTarget===window && key.eventPhase===Event.CAPTURING_PHASE &&
          draft.el===el && draft.verified && draft.targetHan && safeTarget(draft) && exact(el,draft.text,'send',el))
        e.preventDefault();
    } else if (yueDraftOk(value(el))) e.preventDefault();
  }, true);
  async function sendSafe(el,draft) {
    // usable already checks the live safe-write scope. Later checks after
    // a host call or a button lookup still need a fresh safeTarget.
    if (!draft?.safeWriteCurrent || draft.el!==el || !usable(draft) || !approvedBody(draft) || needsReview()) return false;
    if (cfg.sendMode==='strict' && (!draftConfirmation.matches())) {
      askConfirm();
      return false;
    }
    const button=buttonFor(el);
    if(!button && btSite.editDialog?.(el)){
      cancel('无法确定保存按钮，未保存。修改已保留。');
      return false;
    }
    if(!button && btSite.captionArea?.(el)){
      cancel('无法确定配文发送按钮，未发送。配文已保留。');
      return false;
    }
    return await release(el,button)===true;
  }
  // A DOM event cannot carry a KeyboardEvent reference across isolated
  // worlds. Only acknowledge MAIN during that exact event's capture phase.
  document.addEventListener(
    'bt-final-enter',
    (e) => {
      if (
        machine.acknowledge(
          'enter',
          e.target,
          (event) =>
            event.eventPhase === Event.CAPTURING_PHASE &&
            event.currentTarget === window &&
            event.target === e.target,
        )
      )
        e.preventDefault();
    },
    true,
  );
