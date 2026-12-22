function installSendGate() {
  const raw = (el) => readSendEditor(el, 'visible') ?? el.value ?? el.innerText;
  const exact = (el, text) => readSendEditor(el, 'visible') === text;
  function usable(s) {
    return (
      !!s &&
      s.verified &&
      valid(s) &&
      exact(s.el, s.text) &&
      strictGuardReady() &&
      !document.hidden &&
      !offline() &&
      !composing &&
      !machine.ime &&
      !writing &&
      !outgoing
    );
  }
  function confirmDraft(state, button, manual, identity) {
    const el = state.el;
    if (manual) {
      if (btSite.manualText) {
        if (!btSite.manualText(el)) {
          notify('手动确认仅支持无附件和引用的纯文字消息');
          return false;
        }
      } else {
        manualDraft = { button, snapshot: state };
        try {
          if (el.dispatchEvent(new Event('bt-review-single-body', { bubbles: true, cancelable: true }))) return;
        } finally {
          manualDraft = null;
        }
      }
      // Confirmation belongs to the private world. A page listener
      // cancelling a custom event cannot replace this user action.
      if (
        !window.confirm(
          '仅发送这一条中文原文？\n收件人：' + manualRecipient(el, identity) + '\n\n' + state.text,
        )
      )
        return;
    }
    const diff = entityDifference((manual ? translated : state)?.original, state.text);
    if (diff && !window.confirm(diff + '\n确认按当前内容发送？')) return;
    return true;
  }
  const machine = createSendGate({
    now: () => performance.now(),
    clearTimer: clearTimeout,
    onCancel(reason) {
      translated = null;
      cancelConfirm();
      if (reason) notify(reason);
    },
    exact,
    usable,
    current: () => translated,
    blocked: leakBlocked,
    buttonFor,
    enterOnly: composerAdapter.isEnterOnly,
    triggerSend: composerAdapter.triggerSend,
    manualSnapshot: (el) => ({ ...snapshot(el), verified: true }),
    routeChanged: () => siteChanged({ why: 'button', host: location.hostname }),
    needsReview,
    confirmDraft,
    language: () => cfg.lang,
    manualAllowed: () => !hanPending && (cfg.lang === 'zh-CN' ? usable(translated) : hanConfirm),
    disabled: (button) => button.disabled,
    notify,
    unobstructed(button) {
      const rect = button.getBoundingClientRect();
      const left = Math.max(0, rect.left),
        right = Math.min(innerWidth, rect.right);
      const top = Math.max(0, rect.top),
        bottom = Math.min(innerHeight, rect.bottom);
      const hit =
        right > left && bottom > top && document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return !!hit && button.contains(hit);
    },
    afterSend(el, text) {
      translated = null;
      cancelConfirm();
      clearPreview();
      watchSentEcho(el, text);
    },
    beginRead(el) {
      const tag = crypto.randomUUID();
      el.setAttribute('data-bt-read', tag);
      const current = () => el.dataset.btRead === tag;
      return {
        tag,
        current,
        recheck: () => !el.dispatchEvent(new Event('bt-recheck-' + tag, { cancelable: true })),
        clear() {
          if (current()) el.removeAttribute('data-bt-read');
        },
      };
    },
    verifyDraft: (request, timeout) => globalThis.__btRuntime.host('verifyDraft', request, timeout),
    recheckRequired: (el) => btSite.recheckDraft || composerAdapter.isEnterOnly(el),
  });
  const { accepted, cancel, release, verify } = machine;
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
  // MAIN rechecks the DOM and any readable model in the same task as click.
  for (const kind of ['click', 'submit'])
    document.addEventListener(
      'bt-final-' + kind,
      (e) => {
        if (machine.acknowledge(kind, e.target)) e.preventDefault();
      },
      true,
    );
  function act(el, b) {
    if (!strictGuardReady()) return notify(guardUnavailable);
    if (offline()) return notify(OFFLINE_MSG);
    if (sync(el) !== el) return cancel('会话已变化，未发送');
    changed();
    if (composing || machine.ime || writing || outgoing || machine.verifying)
      return cancel('输入或翻译尚未完成，已停止发送');
    if (needsReview()) return notify('请先核对译文');
    if (translated?.verified && !usable(translated)) {
      const retry = translated.edited && !b;
      cancel();
      if (!retry) return notify('草稿、引用或会话已改变，请重新翻译');
    }
    if (
      b &&
      leaksChinese(raw(el)) &&
      !yueDraftOk(raw(el)) &&
      (cfg.lang === 'zh-CN' ? usable(translated) : hanConfirm)
    )
      return void release(el, b, true);
    if (cfg.draft === 'off') return notify('请先开启输入翻译通道，未发送');
    if (!usable(translated)) {
      if (cfg.sendMode === 'shortcut') return notify('请先按 ' + (cfg.translateShortcut || 'F8') + ' 翻译');
      if (b) return notify('请先按回车翻译，再核对发送');
      return void translateDraft(el, cfg.sendMode === 'direct');
    }
    if (leakBlocked(raw(el))) return notify('本条含中文，须点击发送并确认');
    if (cfg.sendMode === 'strict' && (!pending || !valid(pending))) return askConfirm();
    void release(el, b || buttonFor(el));
  }
  function capture(e) {
    const target = e.composedPath?.()[0] || e.target;
    if (own(target) || contactControl(target) || !composerAdapter.active()) return false;
    const key = e.type.startsWith('key'),
      paragraph = e.type === 'beforeinput';
    if (paragraph && !/^insert(Paragraph|LineBreak)$/.test(e.inputType)) return false;
    const enter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter';
    if (key && !enter && e.key !== ' ') return false;
    const field = (key || paragraph) && composerAdapter.editorAt(target);
    if (field && key && !enter) return false;
    const submit = e.type === 'submit';
    const route = !field && composerAdapter.route(submit ? e.submitter : target);
    const fields = field
      ? [field]
      : submit
        ? editors().filter((el) => target.contains(el))
        : route?.editors || [];
    if (!fields.length) return false;
    const el = fields[0],
      button = route?.button;
    if (machine.acceptEnter(e, target, field, btSite.desktop)) return 'approved-enter';
    if (
      machine.acceptButton(
        e,
        button,
        route?.editor,
        el,
        submit,
        () => e.target === button.form && fields.length === 1,
      )
    )
      return true;
    if (field && editingGesture(e)) return true;
    if (machine.ime === el) {
      stop(e);
      return true;
    }
    if (key && field && e.type === 'keyup') {
      stop(e);
      const prev = machine.keyUp(el, e.isTrusted);
      if (prev?.next) {
        // Do not mint a ticket until a potential second Enter has
        // had a chance to cancel this press, even on a fast host.
        const reviewed = translated;
        setTimeout(() => {
          if (
            prev.seq === machine.sequence &&
            reviewed === translated &&
            !machine.held &&
            document.activeElement === el &&
            valid(prev.snapshot)
          )
            prev.next();
        }, 250);
      }
      return true;
    }
    if ((!field && !submit && e.type !== 'click') || (field && e.type !== 'keydown')) {
      stop(e);
      return true;
    }
    if (
      !field &&
      !submit &&
      !raw(el) &&
      fields.length === 1 &&
      !el.textContent &&
      el.closest('[role=dialog],[data-testid*="caption"],[data-testid*="media-preview"]') &&
      !el.matches('[data-lexical-editor],.ql-editor')
    )
      return false;
    stop(e);
    if (submit) return true;
    if (fields.length !== 1 || (!field && route?.kind !== 'text')) {
      cancel('无法确认唯一输入框，已阻止发送');
      return true;
    }
    if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (!field && e.detail !== 1))
      return true;
    const justCommitted = machine.justCommitted(el);
    if (justCommitted && !field) {
      cancel('刚完成选字，请核对后再发送');
      return true;
    }
    if (
      e.repeat ||
      machine.held ||
      machine.verifying ||
      outgoing ||
      writing ||
      (field && machine.rapidEnter())
    ) {
      cancel('连续操作已取消发送，草稿已保留');
      return true;
    }
    if (!field) {
      act(el, button);
      return true;
    }
    machine.markEnter();
    if (!raw(el)) return true;
    if (translated?.edited && !valid(translated)) cancel();
    if (cfg.sendMode === 'shortcut') {
      if (draftChord(e) === (cfg.translateShortcut || 'F8') && cfg.draft !== 'off' && strictGuardReady()) {
        sync(el);
        void translateDraft(el, false);
      } else notify('快捷键模式：请按 ' + (cfg.translateShortcut || 'F8') + ' 翻译，核对后点击发送');
      return true;
    }
    sync(el);
    const before = snapshot(el);
    machine.hold({
      el,
      seq: machine.sequence,
      snapshot: before,
      next: translated?.verified ? () => act(el) : null,
      timer: setTimeout(() => cancel('长按回车已取消发送，草稿已保留'), 450),
    });
    if (justCommitted) {
      machine.held.next = null;
      if (cfg.draft === 'off') notify('请先开启输入翻译通道，未发送');
      else void translateDraft(el, false);
    } else if (!machine.held.next) act(el);
    return true;
  }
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
  // A trusted edit can retain the translation history, never a send
  // ticket. Capture the verified draft before the browser changes it.
  let edit;
  function beginEdit(e) {
    if (e.type === 'keydown' && !['Backspace', 'Delete'].includes(e.key)) return;
    const s = translated;
    if (
      !s?.verified ||
      cfg.sendMode === 'shortcut' ||
      !s.el.contains(e.target) ||
      (e.type === 'keydown' && !s.el.isContentEditable) ||
      !e.isTrusted ||
      e.isComposing ||
      e.keyCode === 229 ||
      machine.verifying ||
      machine.held ||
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
      writing ||
      outgoing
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
      cfg.sendMode !== 'shortcut' &&
      !machine.held &&
      !machine.verifying &&
      !machine.approved &&
      !composing &&
      !machine.ime &&
      !writing &&
      !outgoing &&
      !document.hidden;
    cancel();
    if (!retain) return;
    changed();
    const text = value(editor);
    // A space between words may temporarily be trailing whitespace.
    // Bind the raw draft here. Sending still requires exact() in usable().
    const current = readSendEditor(editor, 'raw');
    if (current != null && text && !leaksChinese(current) && !leaksChinese(text))
      translated = { ...s, text, raw: current, rev: editRev, edited: true };
  }
  window.addEventListener('keydown', beginEdit, true);
  window.addEventListener('beforeinput', beginEdit, true);
  window.addEventListener(
    'input',
    (e) => {
      if (!writing && !e.__btTypingOnly && editor?.contains(e.target))
        finishEdit(e.isTrusted && !e.isComposing && edit?.e.type === 'beforeinput' ? edit : null);
    },
    true,
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
  });
  return { act, verify, accepted, capture, revision: () => machine.sequence };
}
