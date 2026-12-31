function whatsapp() {
  const captionIcon='[data-icon="send"],[data-icon="send-light"],[data-icon="send-filled"],[data-icon="wds-ic-send-filled"],[data-testid="compose-btn-send"]';
  const captionLabel='[aria-label^="发送"],[aria-label^="Send" i],[aria-label^="傳送"]';
  const selectionLabel=/^(?:(?:发送|傳送)\s*[1-9]\d*\s*(?:项所选内容|項所選內容)|send\s+[1-9]\d*\s+selected\s+items?)$/i;
  const captionTarget='[tabindex="0"],[tabindex="-1"]';
  const captionExtras=captionTarget+','+captionLabel+','+captionIcon;
// #include adapters/whatsapp/caption.js
// #include adapters/whatsapp/edit.js
// #include adapters/whatsapp/contacts.js
// #include adapters/whatsapp/viewer.js
  return {
    enterOnly: false,
    coverSelector,
    coverAttributes:['data-testid','data-icon','aria-label'],
    coversComposer,
    // WhatsApp can wrap the action list and reactions in one dialog.
    messageMenu(layer,el){
      if(!el?.matches('#main footer [role=textbox][contenteditable=true]'))return false;
      return layer.matches('[role=menu],[role=dialog],[aria-modal=true]') &&
        !!layer.querySelector('[role=menu] [role=menuitem],[data-icon=reply]');
    },
    // The clock opens settings. Never exempt the dialog's confirmation,
    // an unlabeled clock icon, or a button that can submit a form.
    exemptButton(b) {
      if (!b?.closest('#main footer') || b.form || b.closest('form,dialog,[role=dialog]') ||
          b.matches('[type=submit],[form]')) return false;
      const names = [b.ariaLabel, b.title, b.innerText, controlDescription(b),
        ...Array.from(b.querySelectorAll('[aria-label]'), n => n.ariaLabel)]
        .map(s => s?.trim()).filter(Boolean);
      const send = '[data-icon*="send" i],[data-testid*="send" i]';
      return names.length > 0 && names.every(s => s === '设置定时消息') &&
        !b.matches(send) && !b.querySelector(send);
    },
    syncSelection: el=>el.hasAttribute('data-lexical-editor'),
    // Chromium's selectAll can stop before a final newline. Lexical accepts
    // root boundaries on selectionchange, including the trailing text.
    selectDraft(el){
      if(!el.hasAttribute('data-lexical-editor') || !el.textContent.endsWith('\n'))return false;
      getSelection().selectAllChildren(el);
      return true;
    },
    canClearDraft:el=>el.matches('#main footer [data-lexical-editor]') && !el.closest('dialog,[role=dialog],[aria-modal=true]'),
    flattenedPaste(el,text,actual){
      return this.canClearDraft(el) && text.includes('\n') &&
        actual===text.replaceAll('\n',' ');
    },
    pendingThread:mark=>mark==='wa:pending',
    requiresInline,
    nativeEdit,
    editDialog,
    isEditConfirm(b){
      const dialog=editDialog(b);
      if(!dialog)return false;
      if(editSave(dialog,b))return true;
      // A click on an ambiguous, unnamed edit action must still enter the
      // guard. Only nativeEdit can authorize a unique target for dispatch.
      return b.matches('button[type=button]') && !b.closest('header,[role=row],[role=menu]') &&
        !b.ariaLabel && !b.title && !controlDescription(b) && !b.innerText.trim() &&
        !!b.closest('.copyable-area') && !!b.querySelector('span[aria-hidden=true] > svg > path') &&
        !!b.parentElement.querySelector(':scope > div [contenteditable=true][role=textbox]');
    },
    missingInline(){
      return [...document.querySelectorAll('#main footer [role=textbox],[data-testid*="compose" i] [role=textbox]')]
        .find(el=>!nonChat(el) && !waContactControl(el) && el.getClientRects().length &&
          !el.closest('[hidden],[aria-hidden=true],[inert]') && !el.closest('footer')?.querySelector('[data-testid^="ptt-"]'));
    },
    recording: el=>!!el?.closest('footer')?.querySelector('[data-icon="ptt-stop"],[data-icon="ptt-pause"],[data-testid="ptt-recording"]'),
    // A media preview can be a sibling of the chat without a dialog role.
    // Only accept its localized textbox with the matching media and toolbar.
    acceptsComposer: el=>!!captionArea(el),
    captionArea,
    captionBoundary,
    captionExtras,
    captionControl,
    isCaptionSend(b){
      // The preview can expose only a counted selection label, without
      // a named icon. The same label outside this preview is insufficient.
      if(!selectionLabel.test((b.ariaLabel || controlDescription(b) || b.title || '').trim()) ||
          b.closest('[role=menu],[role=listbox],[aria-disabled=true],[disabled]') ||
          b.querySelector('button,[role=button],[contenteditable],input,textarea'))return false;
      const area=captionBoundary(b);
      return !!area && area!==b;
    },
    watchCaption(el){
      // Album thumbnails can be buttons. Keep them in the attachment snapshot.
      return watchPreviewMedia(el,captionArea,'[data-emoji],[data-tr-owned]');
    },
    inlineComposer(el) {
      const preview=captionArea(el);
      if(preview)return {caption:true,footer:preview,pane:preview.closest('#main') || preview};
      const dialog=editDialog(el);
      if(dialog && dialog.querySelectorAll('[contenteditable=true],textarea,input[type=text]').length===1 &&
          el.matches('[contenteditable=true],textarea,input[type=text]') && !el.closest('.message-in,.message-out,[data-message-id]'))
        return {editing:true,footer:dialog,pane:dialog};
      const footer=el?.closest('#main footer');
      if(!footer || !el.matches('[contenteditable=true][role=textbox]') ||
          el.closest('[role=dialog],dialog,[data-testid*="caption" i]') ||
          footer.querySelector('[data-icon="ptt-stop"],[data-icon="ptt-pause"],[data-testid="ptt-recording"],[data-icon="checkmark"]'))return null;
      const mic=footer.querySelector('[data-icon="ptt"],[data-icon="microphone"],[data-icon="mic"],[data-icon="wds-ic-mic-filled"],[aria-label="Voice message" i],[aria-label="Record voice message" i],[aria-label="语音消息"]');
      return {footer,mic:mic?.closest('button,[role=button]'),pane:footer.closest('#main')};
    },
    contactControl: waContactControl,
    chatPage(target, legacy) {
      if (legacy)
        return [
          ...document.querySelectorAll(
            '#side,#pane-side,#main,[contenteditable="true"],[role="textbox"],textarea',
          ),
        ].some((el) => !el.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]'));
      return !!document.querySelector(
        '#side,#pane-side,#main,footer [contenteditable],[data-testid*=compose],[data-testid*=caption]',
      );
    },
    loginPage(owned) {
      const SC_CHAT_UI =
        '#side,#pane-side,#main,[data-testid="chat-list"],[aria-label="Chat list" i],[aria-label="聊天列表"],' +
        '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"]';
      for (const el of document.querySelectorAll(SC_CHAT_UI)) if (!owned(el)) return false;
      return true;
    },
    ignoreField: (el) =>
      el.closest('[data-testid^="drawer-"],[data-testid="chatlist-header"],#side,#pane-side'),
    signedOut: () => !document.querySelector('#side,#pane-side'),

// #messages
    messages() {
// #include adapters/whatsapp/reminders.js
// #include adapters/whatsapp/message-layout.js
// #include adapters/whatsapp/sidebar.js
      return {
        setupSidebarResize,
// #include adapters/whatsapp/edit-watch.js
// #include adapters/whatsapp/open-reminder.js
        legacyKey: () => [location.href, waHeaderLabel()],
        primaryComposer: () => true,
        getContactKey: waStamp,
        threadElement: el => threadElement(el?.closest('#main')),
        draftKey(mark) {
          const [,kind,id]=JSON.parse(mark);
          return kind==='thread' && id ? mark : null;
        },
        headerLabel: waHeaderLabel,
        reminderRows: waReminderRows,
        inGroupChat,
        invalidateGroup() {
          groupSeen.at = 0;
        },
        composerSelector: '#main footer [contenteditable="true"]',
        pane: (el) => el?.closest('#main'),
        rows: '.message-in,.message-out,[data-testid^="conv-msg-"]',
        accepts: (el) => !!el.closest('.message-in, .message-out, [data-testid="msg-container"]'),
        sender(el) {
          if (el.closest('.message-out')) return '我';
          if (el.closest('.message-in')) return '对方';
        },
        paint(el, row, incoming) {
          let bubble;
          bubble = waPaintHost(el, row);
          if (bubble) {
            const msg = el.closest('.message-in,.message-out');
            if (msg) incoming = msg.classList.contains('message-in');
            bubble.dataset.btWa = '1';
            el.dataset.btOriginal = '1';
            const meta = bubble.querySelector('[data-testid="msg-meta"],[data-testid="message-time"]');
            if (meta && !meta.contains(row) && !row.contains(meta)) meta.dataset.btClock = '1';
          }
          return { bubble, incoming };
        },
      };
    },
// #endmessages
  };
}
