  // Legacy native buttons can remain clickable throughout translation. A
  // release after that work finishes must not confirm the newly written body.
  let blockedPointer=null;
  function beginButtonPress(e,el,button){
    if(e.type!=='pointerdown' || !button || !e.isTrusted || e.button!==0)return;
    blockedPointer=null;
    if(safeComposer?.accepts(el))safeComposer.beginPress(e,button);
    else if(draftTask.busy || editorWrites.busy || machine.verifying || machine.ime===el)blockedPointer=e.pointerId;
  }
  function heldClick(e){
    if(e.type!=='click' || !e.isTrusted || blockedPointer===null ||
        e.pointerId!=null && blockedPointer!==e.pointerId)return false;
    blockedPointer=null;
    return true;
  }
  function capture(e) {
    const target = e.composedPath?.()[0] || e.target;
    if (own(target) || contactControl(target) || buttonOnlyDialog(target) || !composerAdapter.active()) return false;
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
      if (!machine.ime && !composing && !machine.verifying && !editorWrites.busy && !draftTask.busy && !selection) {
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
      beginButtonPress(e,el,button);
      if(heldClick(e))return true;
      if (!e.isTrusted || e.type !== 'click' || e.detail !== 1 || machine.justCommitted(el)) return true;
      if(safeComposer?.accepts(el) && !safeComposer.consumePress(e,button))return true;
      if(btSite.stagedReady?.(el)===false){
        notify('图片尚未加载完成，请核对附件后重试');
        return true;
      }
      if(safeComposer?.hasCaption(el)){
        safeComposer.handleGesture(el);
        return true;
      }
      const safe = watchComposer(el,true).body;
      const form = button.form;
      const sameMedia = composerAdapter.watchMedia(button);
      void machine.releaseMedia(el, button, () => {
        const surface = composerAdapter.nativeAction(button);
        return surface?.editor === el && surface.button === button && button.form === form && !button.disabled &&
          surface.text === native.text && surface.voice===native.voice &&
          !safeComposer?.hasCaption(el) && !document.hidden && strictGuardReady() && !offline() && safe() && sameMedia();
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
    if(!field && !submit)beginButtonPress(e,el,button);
    if (machine.ime === el) {
      stop(e);
      return true;
    }
    if ((!field && !submit && e.type !== 'click') || (field && e.type !== 'keydown')) {
      stop(e);
      return true;
    }
    stop(e);
    if (submit || heldClick(e)) return true;
    if (btSite.requiresInline?.(el)) {
      if(!safeComposer){warnComposer(el);return true;}
      if(e.isTrusted && !e.repeat && !e.isComposing && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (field || e.detail===1 && safeComposer.consumePress(e,button)) &&
          !machine.justCommitted(el))safeComposer.handleGesture(el,field ? null : button);
      return true;
    }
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
    if (e.repeat || machine.verifying || draftTask.busy || editorWrites.busy) return true;
    if (!field) {
      act(el, button, true);
      return true;
    }
    if (!raw(el)) {
      if(!justCommitted)sendImages(el);
      return true;
    }
    if (translated?.edited && validReason(translated)) cancel();
    sync(el);
    if (justCommitted) {
      if (plainDraft(value(el)) !== null) return true;
      if (cfg.draft === 'off') notify('请先开启输入翻译通道，未发送');
      else if (cfg.sendMode === 'shortcut') notify('请先按 ' + (cfg.translateShortcut || 'F8') + ' 翻译，再按回车发送');
      else void translateDraft(el, false);
    } else act(el, null, true);
    return true;
  }
