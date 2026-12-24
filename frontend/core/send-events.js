function installSendGate() {
  const raw = (el) => readSendEditor(el, 'visible') ?? el.value ?? el.innerText;
  const exact = (el, text, stage, control) => readSendEditor(el,
    stage==='media' && !el.matches('input,textarea,[contenteditable]') ? 'media' : 'visible', control) === text;
  // A fresh host read cannot prove who changed a draft or which chat it came from.
  const typed = new WeakMap();
  let checkedScope = null;
  // A remounted editor loses its WeakMap entry. Keep only comparison data
  // for recent conversations in this page, never a reusable send approval.
  const recent = new Map();
  const plainScope = new WeakMap();
  function knownThread(mark) {
    let identity;
    try { identity = JSON.parse(mark); } catch { return false; }
    return Array.isArray(identity) && !!((identity[1] === 'thread' && identity[2]) || messageRules.hasThread?.());
  }
  function retainPlain(s, text) {
    recent.delete(s.mark);
    checkedScope = null;
    if (!text?.trim() || text.length > 12000 || leaksChinese(text) || !knownThread(s.mark)) return;
    if (s.verified) checkedScope = s.safe;
    if (!s.safe(true)) return;
    const entry = { text, url: s.url, chatRevision: s.chatRevision };
    recent.set(s.mark, entry);
    plainScope.set(s.el, { entry, safe: s.safe });
    if (recent.size > 20) recent.delete(recent.keys().next().value);
  }
  let trustedGesture = null;
  function validReason(s) {
    if (!s) return 'no-draft';
    sync();
    if (s.el !== editor) return 'el';
    if (!visible(s.el)) return 'visible';
    if (!s.safe()) return 'safe';
    if (s.epoch !== epoch) return 'epoch';
    if (s.rev !== editRev) return 'rev';
    if (s.mark !== stamp(s.el)) return 'mark';
    if (s.config !== configRev) return 'config';
    if (s.url !== location.href) return 'url';
    const curText = s.exactText ? readSendEditor(s.el, 'visible') : value(s.el);
    if (s.text !== curText) return 'text';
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
          writing ||
          outgoing ||
          composing ||
          machine.ime ||
          machine.verifying ||
          machine.approved
        )
          return;
        if (
          snap.safe() &&
          snap.epoch === epoch &&
          snap.rev === editRev &&
          snap.mark === stamp(el) &&
          snap.config === configRev &&
          snap.url === location.href &&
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
      valid(s) &&
      (!s.plainOnly || s.safe(true)) &&
      (!s.recipient || s.recipient === manualRecipient(s.el, s.identity)) &&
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
    onCancel(reason) {
      checkedScope = null;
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
      if (!hit) return false;
      if (button.contains(hit) || hit.contains(button) && button.parentElement === hit) return true;
      const overlay = hit.closest('[data-tr-owned]');
      if (!overlay || !(getComputedStyle(overlay).pointerEvents === 'none' || getComputedStyle(overlay).opacity === '0')) return false;
      const below = document.elementsFromPoint((left+right)/2,(top+bottom)/2).find(n => !overlay.contains(n));
      return !!below && (button.contains(below) || button.parentElement === below);
    },
    afterSend(el, text) {
      recent.delete(translated?.mark || context);
      plainScope.delete(el);
      checkedScope = null;
      trustedGesture = null;
      typed.delete(el);
      translated = null;
      cancelConfirm();
      clearPreview();
      watchSentEcho(el, text);
    },
    beginRead(el, control) {
      const tag = crypto.randomUUID();
      el.setAttribute('data-bt-read', tag);
      // The host needs both ends of the route when a portal submits another form.
      const form = control?.form || control?.closest('form');
      control?.setAttribute('data-bt-submit-read', tag);
      const current = () => el.dataset.btRead === tag && (!control ||
        control.dataset.btSubmitRead === tag && (control.form || control.closest('form')) === form);
      return {
        tag,
        current,
        recheck: (suffix = '') => !el.dispatchEvent(new Event('bt-recheck-' + tag + suffix, { cancelable: true })),
        clear() {
          if (el.dataset.btRead === tag) el.removeAttribute('data-bt-read');
          if (control?.dataset.btSubmitRead === tag) control.removeAttribute('data-bt-submit-read');
        },
      };
    },
    verifyDraft: (request, timeout) => globalThis.__btRuntime.host('verifyDraft',
      btSite.requireModel && request.stage !== 'write' ? { ...request, requireModel: true } : request, timeout),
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
  async function preparePlain(el, b, text, userSend) {
    let draft = typed.get(el);
    if (draft && !valid(draft)) {
      const reason = validReason(draft);
      // Absorb late editor <br>/\u00a0 normalization when visible text and scope are unchanged.
      if (reason === 'raw' && readSendEditor(el, 'visible') === text && !leaksChinese(readSendEditor(el, 'raw') || '')) {
        remember(el);
        draft = typed.get(el);
      }
    }
    if (!draft || !valid(draft)) {
      const reason = validReason(draft);
      // A new trusted send may request a fresh verification. Automatic
      // translation callbacks cannot recover an expired draft.
      const mark = stamp(el);
      const saved = recent.get(mark);
      // A conflicting header can briefly remove the thread ID and then
      // restore it. That must not override a failed scope check on this editor.
      const returning = !!saved && saved.chatRevision !== chatRevision && reason !== 'safe';
      // Do not recover another chat's text or mistake a failed translation
      // write for a verified edit of the original Chinese input.
      const missing = reason === 'no-draft';
      const scope = plainScope.get(el);
      // 清空会删除最近的文字记录。仅在原编辑器、原会话仍一致时，允许从空白开始核验纯表情。
      const emptyPicker = !saved && draft?.raw === '' && draft.text === '' &&
        draft.el === el && draft.mark === mark && draft.url === location.href &&
        draft.chatRevision === chatRevision && draft.config === configRev &&
        emojiOnlyEdit('',text) && draft.safe(true);
      // Picker insertion can leave an invisible caret separator beside an emoji.
      // Compare cleaned text only for eligibility. Verify the unmodified body
      // against the live model and keep the original scope until dispatch.
      // Only a fresh trusted Enter or a uniquely routed send click may retry.
      // Both must prove the editor model again in the dispatch event.
      const inlinePicker = reason === 'rev' && userSend && draft.el === el &&
        draft.chatRevision === chatRevision && draft.mark === mark && draft.config === configRev &&
        draft.url === location.href && draft.raw != null && !leaksChinese(draft.raw) &&
        !!draft.text && /\p{Extended_Pictographic}/u.test(text) &&
        emojiOnlyEdit(draft.text, clean(text)) && draft.safe(true);
      const savedPicker = (saved && scope?.entry === saved && saved.url === location.href &&
        emojiOnlyEdit(saved.text, text) && scope.safe(true));
      const pickerEdit = inlinePicker || emptyPicker || savedPicker;
      const eligible = pickerEdit || (missing || returning
        ? (saved ? saved.url === location.href && saved.text === text
                 : ![...recent.values()].some(entry => entry.text === text))
        : (reason === 'rev' || reason === 'epoch') && draft.chatRevision === chatRevision &&
          draft.mark === mark && draft.url === location.href && draft.safe() &&
          (draft.text === value(el) || checkedScope?.()));
      const rejected = !userSend ? 'gesture' : !eligible ?
        (draft && (draft.el !== el || draft.chatRevision !== chatRevision || draft.mark !== mark ||
          draft.config !== configRev || draft.url !== location.href) ? 'context' :
          draft && !draft.safe(true) ? 'surface' : 'edit') :
        !knownThread(mark) ? 'thread' : !exact(el, text) ? 'visible' : leaksChinese(text) ? 'policy' : '';
      if (!rejected) {
        const identity = JSON.parse(mark);
        const recipient = manualRecipient(el, identity);
        if (!recipient || recipient === location.host + location.pathname)
          return notify('无法确认收件人，未发送');
        const fresh = { ...snapshot(el, true), verified: true, identity, recipient, requireModel: !!inlinePicker && !savedPicker, plainOnly: returning || missing || pickerEdit };
        if (fresh.raw == null || leaksChinese(fresh.raw) || fresh.text !== text || !usable(fresh))
          return notify('无法核对编辑器内容，未发送');
        if (cfg.sendMode === 'strict' && (!pending || !valid(pending))) return askConfirm();
        translated = fresh;
        try {
          await release(el, b || buttonFor(el));
        } finally {
          // Failed verification and covered buttons must not leave approval behind.
          if (translated === fresh) translated = null;
        }
        return;
      }
      const code = reason === 'rev' ? 'rev-' + rejected : reason;
      console.warn('[bt-send-guard] plain-rejected:', code);
      btLog('warn', 'plain-rejected:' + code);
      return notify('无法核对收件人或正文，未发送');
    }
    if (leaksChinese(text)) return notify('草稿含未识别的全角字符，请修改后发送');
    if (text !== raw(el)) {
      const seq = machine.sequence;
      writing = true;
      try {
        if (!await forceSetText(el, text) || seq !== machine.sequence ||
            !draft.safe() || draft.mark !== stamp(el) || draft.epoch !== epoch ||
            !await verify(el, text, cfg.lang) || seq !== machine.sequence ||
            !draft.safe() || draft.mark !== stamp(el) || draft.epoch !== epoch) return;
      } catch {
        if (seq === machine.sequence) notify('无法核对标点，未发送');
        return;
      } finally { writing = false; }
      remember(el);
    }
    if (!exact(el, text)) return notify('无法核对编辑器内容，未发送');
    translated = { ...snapshot(el, true), verified: true };
    if (cfg.sendMode === 'strict' && (!pending || !valid(pending))) return askConfirm();
    await release(el, b || buttonFor(el));
  }
  function act(el, b, userSend = false) {
    if (composing || machine.ime || writing || outgoing || machine.verifying) return;
    if (!strictGuardReady()) return notify(guardUnavailable);
    if (offline()) return notify(OFFLINE_MSG);
    if (sync(el) !== el) return cancel('会话已变化，未发送');
    changed();
    if (needsReview()) return notify('请先核对译文');
    if (translated?.verified && !usable(translated)) {
      const reason = translationIssue(translated);
      if (reason || !usable(translated)) {
        const retry = translated?.edited && !b;
        cancel();
        if (!retry) {
          const code = reason || 'unusable';
          console.warn('[bt-send-guard] translated-rejected:', code);
          btLog('warn', 'translated-rejected:' + code);
          return notify('草稿、引用或会话已改变，请重新翻译');
        }
      }
    }
    if (
      b &&
      plainDraft(raw(el)) === null &&
      !yueDraftOk(raw(el)) &&
      (cfg.lang === 'zh-CN' ? usable(translated) : hanConfirm)
    )
      return void release(el, b, true);
    const plain = plainDraft(raw(el));
    if (plain !== null && !usable(translated)) {
      if (!plain.trim()) return;
      if (messageRules.pending?.(stamp(el))) return notify(messageRules.pendingNotice);
      return void preparePlain(el, b, plain, userSend);
    }
    if (plain === null && cfg.draft === 'off') return notify('请先开启输入翻译通道，未发送');
    if (!usable(translated)) {
      if (cfg.sendMode === 'shortcut') return notify('请先按 ' + (cfg.translateShortcut || 'F8') + ' 翻译，再按回车发送');
      if (b) return notify('请先按回车翻译，再核对发送');
      return void translateDraft(el, cfg.sendMode === 'direct');
    }
    if (!b && cfg.lang === 'zh-CN' && leakBlocked(raw(el)) && usable(translated))
      return void release(el, buttonFor(el), true);
    if (leakBlocked(raw(el))) return notify('本条含中文，须点击发送并确认');
    if (cfg.sendMode === 'strict' && (!pending || !valid(pending))) return askConfirm();
    void release(el, b || buttonFor(el));
  }
  // Only the synthetic click on the active option may pass the unknown-button guard.
  let selection;
  const selecting = () => selection && choosingMention(selection.key) === selection.option &&
    !composerAdapter.sendButton(selection.option) && !unknownSend(selection.option);
  document.addEventListener('bt-final-mention', e => {
    if (selection?.option === e.target && selection.click.currentTarget === window &&
        selection.click.eventPhase === Event.CAPTURING_PHASE && selecting()) e.preventDefault();
  }, true);
  function finishButton(e, button) {
    // Desktop has no MAIN listener. A final-event handler can still change Quill.
    if (btSite.desktop && (button.dispatchEvent(new Event('bt-final-'+e.type, {bubbles:true,cancelable:true})) ||
        !machine.finalModel(e.type,button,e))) {
      stop(e);
      cancel('编辑器草稿不一致，未发送');
    }
    return true;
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
    if (selection?.click === e && selecting()) return true;
    const option = field && choosingMention(e);
    if (option) {
      // A page may ignore the selection key and treat it as a send instead.
      stop(e);
      if (!machine.ime && !composing && !machine.verifying && !writing && !outgoing && !selection) {
        const click = new MouseEvent('click', {bubbles:true,cancelable:true,composed:true});
        selection = {click,option,key:e};
        try {
          if (selecting()) {
            option.dispatchEvent(click);
            // A keyboard-only picker cannot safely receive the composer's Enter.
            if (selecting()) notify('若未选中联系人，请在候选列表中点选');
          }
        } finally { selection = null; }
      }
      return true;
    }
    const submit = e.type === 'submit';
    const native = !field && composerAdapter.nativeAction(submit ? e.submitter : target, submit ? target : null);
    if (native && typeof native === 'object') {
      const {editor:el, button} = native;
      if (machine.acceptButton(e, button, el, el, submit, () => target === button.form))
        return finishButton(e, button);
      stop(e);
      if (!e.isTrusted || e.type !== 'click' || e.detail !== 1 || machine.justCommitted(el)) return true;
      const mark = stamp(el), rev = configRev, safe = watchComposer(el), url = location.href;
      const form = button.form, draft = native.voice && (typed.get(el) || translated);
      void machine.releaseMedia(el, button, () => {
        const surface = composerAdapter.nativeAction(button);
        return surface?.editor === el && surface.button === button && button.form === form && !button.disabled &&
          surface.text === native.text && (!native.voice || draft?.el === el && valid(draft)) &&
          !writing && !outgoing && !machine.ime && !composing && !document.hidden &&
          strictGuardReady() && !offline() && configRev===rev && location.href===url && mark===stamp(el) && safe();
      }, native.text);
      return true;
    }
    if (!field && native === false) {
      stop(e);
      return true;
    }
    const route = !field && composerAdapter.route(submit ? e.submitter : target);
    const fields = field
      ? [field]
      : submit
        ? composerAdapter.formFields(target)
        : route?.editors || [];
    if (!fields.length) {
      if (submit && readSendEditor(target,'form')!=='') {
        stop(e);
        return true;
      }
      return false;
    }
    const el = fields[0],
      button = route?.button;
    if (machine.acceptEnter(e, target, field, btSite.desktop)) {
      if (!btSite.desktop || machine.finalModel('enter',null,e)) return 'approved-enter';
      stop(e);
      cancel('编辑器草稿不一致，未发送');
      return true;
    }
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
      return finishButton(e, button);
    if (field && editingGesture(e)) return true;
    if (machine.ime === el) {
      stop(e);
      return true;
    }
    if ((!field && !submit && e.type !== 'click') || (field && e.type !== 'keydown')) {
      stop(e);
      return true;
    }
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
    if (e.repeat || machine.verifying || outgoing || writing) return true;
    if (!field) {
      act(el, button, true);
      return true;
    }
    if (!raw(el)) {
      const images = !justCommitted && btSite.stagedImages?.(el);
      if (!images || !composerAdapter.isEnterOnly(el)) return true;
      const mark = stamp(el), rev = configRev, safe = watchComposer(el), url = location.href;
      if (!knownThread(mark)) return true;
      const sources = images.map(node => node.currentSrc);
      void machine.releaseMedia(el, null, () => {
        const current = btSite.stagedImages(el);
        return current?.length === images.length &&
          images.every((node, i) => node === current[i] && node.currentSrc === sources[i]) &&
          composerAdapter.isEnterOnly(el) && !writing && !outgoing && !machine.ime && !composing &&
          !document.hidden && strictGuardReady() && !offline() && configRev === rev &&
          location.href === url && mark === stamp(el) && safe();
      });
      return true;
    }
    if (translated?.edited && !valid(translated)) cancel();
    sync(el);
    if (justCommitted) {
      if (plainDraft(value(el)) !== null) return true;
      if (cfg.draft === 'off') notify('请先开启输入翻译通道，未发送');
      else if (cfg.sendMode === 'shortcut') notify('请先按 ' + (cfg.translateShortcut || 'F8') + ' 翻译，再按回车发送');
      else void translateDraft(el, false);
    } else act(el, null, true);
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
  function noteTrustedGesture(e) {
    if (!e.isTrusted || e.isComposing || e.keyCode === 229 || writing || outgoing || composing || machine.ime || machine.verifying || machine.approved)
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
        if (trustedGesture === gesture && !writing && !outgoing && !composing && !machine.ime && readSendEditor(targetEl, 'raw') !== beforeRaw) {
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
    if (writing && e.isTrusted && editor?.contains(e.target) && writeTarget && same(editor, writeTarget) &&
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
    const text = s.exactText ? readSendEditor(editor,'visible') : value(editor);
    // Keep native whitespace until final verification, including between edits.
    const current = readSendEditor(editor, 'raw');
    if (current != null && text && !leaksChinese(current) && !leaksChinese(text))
      translated = { ...s, text, raw: current, rev: editRev, edited: true };
  }
  window.addEventListener('keydown', beginEdit, true);
  window.addEventListener('beforeinput', beginEdit, true);
  window.addEventListener(
    'input',
    (e) => {
      if (e.__btTypingOnly) return;
      // window capture runs before document capture sync(); sync first so the
      // first keystroke after closing a photo/caption modal is not dropped.
      const targetEl =
        editor?.isConnected && editor.contains(e.target)
          ? editor
          : e.isTrusted && !writing
            ? sync(e.target)
            : null;
      if (!targetEl || !targetEl.contains(e.target)) return;
      if (writing) {
        if (e.isTrusted && writeTarget && !same(targetEl, writeTarget) && !globalThis.__btTrustedWriteCheck) {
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
      if (!e.isTrusted && !translated && typed.has(targetEl) && valid(typed.get(targetEl))) return;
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
  function suspend() {
    const previous = translated && checkedScope === translated.safe && translated.epoch === epoch &&
      !machine.verifying && !machine.approved ? translated : null;
    cancel();
    invalidate();
    // Hidden editors cannot be read. Compare the original body, editor and
    // quote on the next trusted gesture, without carrying a dispatch ticket.
    if (previous) typed.set(previous.el, { ...previous, verified: false, epoch });
  }
  return { act, remember, retainPlain, suspend, verify, accepted, capture, revision: () => machine.sequence };
}
