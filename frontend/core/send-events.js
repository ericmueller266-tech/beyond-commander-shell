function installSendGate() {
  const raw = (el) => readSendEditor(el, 'visible') ?? el.value ?? el.innerText;
  const exact = (el, text, stage, control) => readSendEditor(el,
    stage==='media' && !el.matches('input,textarea,[contenteditable]') ? 'media' : 'visible', control) === text;
  // 只保留当前编辑器的正文凭据，不按联系人查找或复用发送许可。
  const typed = new WeakMap(), plainScope = new WeakMap();
  const dispatchedReply = new WeakMap();
  function retainPlain(s, text) {
    stopEchoWatch(s.el);
    plainScope.delete(s.el);
    if (!text?.trim() || text.length > 12000 || leaksChinese(text)) return;
    plainScope.set(s.el,{text,safe:s.safe.body,verified:s.verified,picker:s.safe.body(true)});
  }
  let trustedGesture = null;
// #include core/events/draft-evidence.js
// #include core/events/confirm.js
  const machine = createSendGate({
    now: () => performance.now(),
    onCancel(reason) {
      const scope = plainScope.get(editor);
      if (scope) scope.verified = false;
      translated = null;
      cancelConfirm();
      if (reason && !safeComposer?.gateNotice(editor,reason)) notify(reason);
    },
    exact,
    usable,
    current: () => translated,
    blocked: (text,draft) => draft?.safeWriteCurrent ? !safeTarget(draft) : leakBlocked(text),
    buttonFor,
    enterOnly(el, handoff) {
      return composerAdapter.isEnterOnly(el, handoff?.active() || translated?.el===el && translated.handoff?.active());
    },
// #include core/events/dispatch.js
    manualSnapshot: (el) => ({ ...snapshot(el), verified: true }),
    routeChanged: () => siteChanged({ why: 'button', host: location.hostname }),
    needsReview,
    confirmDraft,
    language: () => cfg.lang,
    manualAllowed: () => allowChineseOriginal() && usable(translated),
    disabled: (button) => button.disabled,
    notify,
// #include core/events/verification.js
    verifyDraft: (request, timeout) => globalThis.__btRuntime.host('verifyDraft',
      btSite.requireModel && request.stage !== 'write' ? { ...request, requireModel: true } : request, timeout),
    recheckRequired: (el) => btSite.recheckDraft || composerAdapter.isEnterOnly(el, translated?.el===el && translated.handoff?.active()),
  });
  const { accepted, cancel, release, verify } = machine;
// #include core/events/safe-write.js
  // MAIN rechecks the DOM and any readable model in the same task as click.
  for (const kind of ['click', 'submit'])
    document.addEventListener(
      'bt-final-' + kind,
      (e) => {
        if (machine.acknowledge(kind, e.target)) e.preventDefault();
      },
      true,
    );
// #include core/events/plain.js
// #include core/events/action.js
// #include core/events/button.js
// #include core/events/media.js
// #include core/events/capture.js
  globalThis.__btSendGate = capture;
  window.addEventListener(
    'compositionstart',
    (e) => machine.startComposition(composerAdapter.editorAt(e.target)),
    true,
  );
  window.addEventListener(
    'compositionend',
    (e) => machine.endComposition(composerAdapter.editorAt(e.target)),
    true,
  );
  window.addEventListener('focusout', (e) => machine.blur(e.target), true);
// #include core/events/edit.js
// #include core/events/input.js
  function suspend() {
    const previous = translated && plainScope.get(translated.el)?.safe === translated.safe.body && translated.epoch === epoch &&
      !machine.verifying && !machine.approved ? translated : null;
    cancel();
    invalidate();
    // Hidden editors cannot be read. Compare the original body, editor and
    // quote on the next trusted gesture, without carrying a dispatch ticket.
    if (previous) typed.set(previous.el, { ...previous, verified: false, epoch });
  }
  return { act, remember, retainPlain, suspend, verify, sendSafe, sendImages, accepted, capture, verifying: () => machine.verifying, revision: () => machine.sequence };
}
