  function act(el, b, userSend = false) {
    if(btSite.requiresInline?.(el))return;
    if (composing || machine.ime || editorWrites.busy || draftTask.busy || machine.verifying) return;
    if (!strictGuardReady()) return notify(guardUnavailable);
    if (offline()) return notify(OFFLINE_MSG);
    if (sync(el) !== el) return cancel('会话已变化，未发送');
    changed();
    const body=raw(el);
    if (body?.length > 12000) return cancel('文字过长，请分段发送（每段最多 12000 个字符，部分表情占多个字符）');
    if (pendingChineseTarget(body)) return notify(pendingLanguageMessage);
    if (needsReview()) return notify('请先核对译文');
    if (userSend && cfg.sendMode!=='strict' && translated?.verified && translated.el===el &&
        ['safe','rev','epoch','config'].includes(validReason(translated)) &&
        translated.raw!=null && translated.raw===readSendEditor(el,'raw') && !leaksChinese(translated.raw) &&
        !leaksChinese(translated.text) && exact(el,translated.text)) {
      const current={...translated,...snapshot(el,true),nativePlain:true,plainOnly:true};
      if (usable(current)) translated=current;
    }
    if (translated?.verified && !usable(translated)) {
      const reason = translationIssue(translated);
      if (reason || !usable(translated)) {
        const retry = translated?.edited && !b;
        cancel();
        if (!retry) {
          const code = reason || 'unusable';
          console.warn('[bt-send-guard] translated-rejected:', code);
          btLog('warn', 'translated-rejected:' + code);
          return notifyBlockedDraft(el, '草稿、引用或会话已改变，请重新翻译');
        }
      }
    }
    if (
      b &&
      plainDraft(raw(el)) === null &&
      !yueDraftOk(raw(el)) &&
      allowChineseOriginal() && usable(translated)
    )
      return void release(el, b, true);
    const plain = plainDraft(raw(el));
    if (plain !== null && !usable(translated)) {
      if (!plain.trim()) return;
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
    if (leakBlocked(raw(el))) return notify('含中文，请先翻译或将发送语言设为中文');
    if (cfg.sendMode === 'strict' && (!draftConfirmation.matches())) return askConfirm();
    void release(el, b || buttonFor(el));
  }
