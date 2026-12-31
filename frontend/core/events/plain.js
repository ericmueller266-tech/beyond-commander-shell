  function notifyBlockedDraft(el, reason) {
    return notify(modalBlocks(el, true) ? '未发送，请先关闭菜单，再核对草稿并发送' : reason);
  }
  async function preparePlain(el, b, text, userSend) {
    let draft = typed.get(el);
    let reason = validReason(draft);
    if (draft && reason) {
      // Absorb late editor <br>/\u00a0 normalization when visible text and scope are unchanged.
      if (reason === 'raw' && readSendEditor(el, 'visible') === text && !leaksChinese(readSendEditor(el, 'raw') || '')) {
        remember(el);
        draft = typed.get(el);
        reason = validReason(draft);
      }
    }
    if (reason) {
      if (userSend && cfg.sendMode==='strict' && reason==='safe' && !draft.safe.sameQuote() && !modalBlocks(el) &&
          draft.text===value(el) && draft.raw!=null && draft.raw===readSendEditor(el,'raw') && !leaksChinese(draft.raw) &&
          !leaksChinese(text) && exact(el,text)) {
        cancelConfirm();
        typed.set(el,snapshot(el));
        return notify('引用已变化，请核对后再次发送');
      }
      // A new trusted send may request a fresh verification. Automatic
      // translation callbacks cannot recover an expired draft.
      const scope = plainScope.get(el);
      const missing = reason === 'no-draft';
      // Restoring an existing reply can authorize a fresh read, but not a
      // second dispatch of the same uncleared reply after double Enter.
      const previous=missing && dispatchedReply.get(el);
      if(previous && previous.text===text && previous.sameQuote())
        return notify('这条引用回复已交给网页发送，请先核对发送记录');
      const nativePlain = userSend && cfg.sendMode!=='strict' && text===readSendEditor(el,'visible') && !leaksChinese(text);
      // Snapshot the current quote at the user's gesture. A quote mutation
      // after this point must invalidate the in-flight host verification.
      const refresh = nativePlain && draft?.el===el && ['safe','epoch','rev','config'].includes(reason) &&
        draft.text===value(el) && draft.raw!=null && draft.raw===readSendEditor(el,'raw') && !leaksChinese(draft.raw);
      const pickerEdit = !!draft && draft.el === el && draft.config === configRev && /\p{Extended_Pictographic}/u.test(text) &&
        draft.raw != null && !leaksChinese(draft.raw) && draft.safe.body(true,nativePlain) &&
        emojiOnlyEdit(draft.text, clean(text));
      const savedPicker = scope?.safe(true,nativePlain) && emojiOnlyEdit(scope.text,text);
      // Quill 的静默编辑可能没有 input 事件。已核验的输入区可以重新提交正文给宿主核验。
      const unchanged = draft?.el === el && draft.safe.body() &&
        (draft.text === value(el) || (scope?.verified && scope.safe()));
      const eligible = missing ? !scope || scope.text === text || savedPicker :
        refresh || pickerEdit || savedPicker || (['rev','epoch','config'].includes(reason) && unchanged);
      const rejected = !userSend ? 'gesture' : !eligible ? (draft && !draft.safe.body(true) ? 'surface' : 'edit') :
        !exact(el, text) ? 'visible' : leaksChinese(text) ? 'policy' : '';
      if (!rejected) {
        const fresh = {
          ...snapshot(el, true), verified: true,
          requireModel: !!pickerEdit && !!draft.text && !(savedPicker && scope.picker),
          nativePlain, plainOnly: missing || refresh || pickerEdit || !!savedPicker
        };
        if (fresh.raw == null || leaksChinese(fresh.raw) || fresh.text !== text || !usable(fresh))
          return notifyBlockedDraft(el, '无法核对编辑器内容，未发送');
        if (cfg.sendMode === 'strict' && (!draftConfirmation.matches())) return askConfirm();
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
      return notifyBlockedDraft(el, '无法核对草稿正文，未发送。请重新编辑后重试');
    }
    if (leaksChinese(text)) return notify('草稿含未识别的全角字符，请修改后发送');
    if (text !== raw(el)) {
      const seq = machine.sequence;
      const writer = editorWrites.begin();
      try {
        if (!await forceSetText(el, text) || seq !== machine.sequence ||
            !draft.safe.body() || draft.epoch !== epoch ||
            !await verify(el, text, cfg.lang) || seq !== machine.sequence ||
            !draft.safe.body() || draft.epoch !== epoch) return;
      } catch {
        if (seq === machine.sequence) notify('无法核对标点，未发送');
        return;
      } finally { writer.close(); }
      remember(el);
    }
    if (!exact(el, text)) return notify('无法核对编辑器内容，未发送');
    translated = { ...snapshot(el, true), verified: true };
    if (cfg.sendMode === 'strict' && (!draftConfirmation.matches())) return askConfirm();
    await release(el, b || buttonFor(el));
  }
