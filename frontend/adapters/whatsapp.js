function whatsapp() {
  const captionIcon='[data-icon="send"],[data-icon="send-light"],[data-icon="send-filled"],[data-icon="wds-ic-send-filled"],[data-testid="compose-btn-send"]';
  const captionLabel='[aria-label^="发送"],[aria-label^="Send" i],[aria-label^="傳送"]';
  const selectionLabel=/^(?:(?:发送|傳送)\s*[1-9]\d*\s*(?:项所选内容|項所選內容)|send\s+[1-9]\d*\s+selected\s+items?)$/i;
  const captionTarget='[tabindex="0"],[tabindex="-1"]';
  const captionExtras=captionTarget+','+captionLabel+','+captionIcon;
  // Scope a caption to its media preview, never to the conversation behind it.
  function captionArea(el) {
    if(!el?.matches('input[type=text],textarea,[contenteditable=true]') || el.closest('[role=search],#side,#pane-side'))return null;
    const label=[el.ariaLabel,el.getAttribute('placeholder'),el.getAttribute('data-placeholder'),el.dataset.testid].join(' ');
    if(!/caption|添加配文|新增說明|添加说明|新增配文/i.test(label) && !el.closest('[data-testid*="caption" i]'))return null;
    let preview=null;
    for(let n=el.parentElement;n && !n.matches('body,#main');n=n.parentElement){
      if(n.querySelector('footer,[role=search]'))break;
      const dialog=n.matches('[role=dialog],dialog,[aria-modal=true]');
      if(n.querySelector('canvas,video,img:not([data-emoji]),[data-testid*="media-preview"]')){
        // The caption and emoji tools can be inside the preview body while
        // Send lives in a sibling toolbar. Never cross the owning dialog.
        if(n.querySelector(captionIcon+','+captionLabel+',[data-icon*="send"]'))return n;
        if(!preview && (dialog || n.matches('[data-testid*="media-preview"]')) &&
            n.querySelector('button,[role=button]'))preview=n;
      }
      if(dialog)break;
    }
    return preview;
  }
  function captionBoundary(node){
    if(node.matches('input[type=text],textarea,[contenteditable=true]'))return captionArea(node);
    if(!node.matches('button,[role=button],input[type=submit],'+captionExtras))return null;
    for(const field of document.querySelectorAll('[contenteditable=true],textarea,input[type=text]')){
      const area=captionArea(field);
      if(area?.contains(node))return area;
    }
    return null;
  }
  // A media toolbar may render a focusable div around the send glyph.
  // A click on its SVG and a lookup from the caption must yield the same
  // control. Never infer a control from position, colour or focus alone.
  function captionControl(node){
    if(!node || node.closest('button,[role=button],input,textarea,[contenteditable],[role=textbox],[data-tr-owned],[role=menu],[role=listbox],[aria-disabled=true],[disabled]'))return null;
    const icon=node.closest(captionIcon);
    // Some preview toolbars remove the button from the tab order and
    // hide just its decorative SVG from accessibility APIs.
    const control=node.closest(captionTarget+','+captionLabel) || icon;
    if(!control || control.querySelector('[contenteditable],textarea,input,button,[role=button]'))return null;
    const label=(control.ariaLabel || control.title || '').trim();
    // The album control includes the item count in its accessible name.
    // Require the same send glyph as the single-media toolbar.
    const album=/^(?:(?:发送|傳送)\s*[1-9]\d*\s*(?:张|張|个|個)?\s*(?:照片|图片|圖片|媒体|媒體|视频|影片|文件)|send\s+[1-9]\d*\s+(?:photos?|images?|videos?|files?|items?))$/i.test(label) &&
      !!control.querySelector(captionIcon);
    if(label ? !album && !selectionLabel.test(label) && !/^(?:发送|傳送|send)(?:\s*(?:gif|图片|视频|文件|photo|video|file|message))?$/i.test(label) :
       !control.matches(captionIcon) && !control.querySelector(captionIcon))return null;
    // A labelled wrapper around a focusable action is not a second Send.
    if(control.querySelector(':scope :is('+captionTarget+') :is('+captionIcon+')'))return null;
    const area=captionBoundary(control);
    if(!area || area===control)return null;
    // A nested glyph must not override another named action, such as the clock.
    const owner=control.parentElement?.closest('[aria-label],[title],[tabindex]');
    if(control===icon && owner && owner!==area && area.contains(owner))return null;
    return control;
  }
  const editModal='[role=dialog],dialog,[aria-modal=true]';
  const editTitle=/^(?:edit message|编辑消息|編輯訊息|編輯消息)$/i;
  function editDialog(node){
    const dialog=node?.closest(editModal);
    if(!dialog || dialog.querySelector('#main,[data-testid*="media-preview"],[role=search]'))return null;
    // Neither the old message nor the user's draft can identify a dialog.
    if(editTitle.test(dialog.ariaLabel?.trim()) || editTitle.test(controlDescription(dialog)))return dialog;
    const title=dialog.querySelector('header,[role=heading],h1,h2,h3,[data-testid="dialog-title"]');
    const bubble=dialog.querySelector('.message-out,[data-testid="msg-container"]');
    const titles=title ? [title,...title.querySelectorAll('span,div')] : bubble ? dialog.querySelectorAll('span,div') : [];
    return [...titles].some(n=>n.closest(editModal)===dialog &&
      !n.closest('button,[role=button],[contenteditable],.message-in,.message-out,[data-message-id],[data-testid="msg-container"],[data-tr-owned]') &&
      (title || !n.childElementCount && (n.compareDocumentPosition(bubble)&Node.DOCUMENT_POSITION_FOLLOWING)) &&
      editTitle.test(n.textContent.trim())) ? dialog : null;
  }
  function editRowSource(dialog){
    const rows=dialog.querySelectorAll('.copyable-area [role=row]');
    return rows.length===1 ? rows[0].querySelector('.selectable-text.copyable-text') : null;
  }
  // The unlabelled web edit portal has a message preview and a single
  // editor row. Require the entire layout, never just a trailing button.
  function editRowSave(dialog,editor,b){
    if(!b.matches('button[type=button]') || !editor.matches('[contenteditable=true][role=textbox]'))return false;
    const line=b.parentElement,area=line.closest('.copyable-area');
    const picker=b.previousElementSibling;
    if(!area || !dialog.contains(area) || line.children.length!==3 || line.lastElementChild!==b ||
        !line.firstElementChild.contains(editor) || !picker?.matches('div[role=button]') ||
        line.querySelectorAll('button,[role=button]').length!==2)return false;
    const heading=area.querySelector(':scope > header h2'),source=editRowSource(dialog);
    const glyph='span[aria-hidden=true] > svg > path';
    return !!(heading && editTitle.test(heading.textContent.trim()) && source && area.contains(source) &&
      !line.contains(source) && (source.compareDocumentPosition(line)&Node.DOCUMENT_POSITION_FOLLOWING) &&
      picker.querySelector(glyph) && b.querySelector(glyph));
  }
  // The lock must recognise each potential Save, even if the toolbar is
  // being rebuilt. Dispatch still requires one unambiguous action.
  function editSave(dialog,candidate){
    const fields=dialog.querySelectorAll('[contenteditable=true],textarea,input[type=text]');
    if(fields.length!==1)return null;
    const tick=/^(?:(?:wds-)?ic-)?(?:checkmark|check)(?:-small|-medium|-large|-filled|-bold)?$/i;
    const save=/^(?:save(?: edit| changes| message)?|done|保存(?:编辑|修改|更改)?|完成|儲存(?:變更)?)$/i;
    const confirm=/^(?:confirm(?: edit| changes)?|确认(?:修改|编辑|更改)?|完成编辑|确定|確定)?$/i;
    const sendLabel=/^(?:send(?: message)?|发送(?:消息)?|傳送(?:訊息)?)$/i;
    const saves=[];
    for(const b of dialog.querySelectorAll('button,[role=button],[tabindex="0"]')){
      if(b.closest(editModal)!==dialog || b.parentElement?.closest('button,[role=button]') ||
         b.closest('header,[contenteditable=true],.message-in,.message-out,[data-message-id],[role=row],[role=menu],[data-tr-owned]') ||
         b.querySelector('button,[role=button],[contenteditable]:not([contenteditable=false])') || b.disabled || b.getAttribute('aria-disabled')==='true' ||
         !b.getClientRects().length || b.closest('[hidden],[aria-hidden=true],[inert]'))continue;
      const icons=[b,...b.querySelectorAll('[data-icon],[data-testid]')];
      const label=(b.ariaLabel || b.title || controlDescription(b) || b.innerText || '').trim().replace(/\s*[(（]Enter[)）]$/i,'');
      const titles=[...b.querySelectorAll('svg title')].map(n=>n.textContent.trim()).filter(Boolean);
      const check=icons.some(n=>tick.test(n.dataset.icon) || tick.test(n.dataset.testid)) ||
        titles.length===1 && tick.test(titles[0]) && !icons.some(n=>n.dataset.icon);
      const row=!check && !titles.length && !icons.some(n=>n.dataset.icon ||
        n.dataset.testid && n.dataset.testid!=='compose-btn-send') && editRowSave(dialog,fields[0],b);
      // The edit checkmark can reuse the composer's Send label and test ID.
      // An actual send glyph or a separate send action remains ambiguous.
      const isSend=/(?:^|-)send(?:-|$)/i;
      if(titles.some(t=>isSend.test(t)) || icons.some(n=>isSend.test(n.dataset.icon) ||
          isSend.test(n.dataset.testid) && !((check || row) && n.dataset.testid==='compose-btn-send')) ||
          !check && !row && sendLabel.test(label)){
        if(!candidate)return null;
        continue;
      }
      if(save.test(label) || check && editTitle.test(label) ||
          (check || row) && (sendLabel.test(label) || confirm.test(label)))saves.push(b);
    }
    if(candidate)return saves.includes(candidate) ? candidate : null;
    return saves.length===1 ? saves[0] : null;
  }
  function nativeEdit(footer){
    if(footer?.matches(editModal))return editDialog(footer) && editSave(footer);
    // A checkmark in a quote, menu or a changed Send icon isn't an edit.
    const save=footer?.querySelector('[data-icon="checkmark"]')?.closest('button,[role=button]');
    if(!save || footer.querySelector('[data-icon*="send" i],[aria-label="Send" i],[aria-label="发送"]'))return null;
    return /^(?:save edit|save changes|保存编辑|保存修改)$/i.test(save.ariaLabel || save.title || '') ? save : null;
  }
  // Only the legacy in-footer editor retains native edit handling.
  // A dialog must never fall back to saving its prefilled body.
  function requiresInline(el) {
    return !!el && (!!el.closest(editModal) || !nativeEdit(el.closest('#main footer')) || !!captionArea(el));
  }
  function waContactControl(target) {
    if (!target?.closest) return false;
    const input = 'input:not([type]),input[type=text],input[type=tel],[role=textbox],[contenteditable=true]';
    const control = target.closest(input + ',button,[role=button],input[type=submit],form');
    if (
      !control ||
      control.closest(
        'footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"],[data-message-id],.message-in,.message-out,[data-tr-owned]',
      )
    )
      return false;
    const title =
      /^(new contact|add (?:a )?contact|edit contact|新联系人|新聯絡人|添加联系人|新增聯絡人|编辑联系人|編輯聯絡人)$/i;
    const identity =
      /^(first name|last name|given name|family name|username|phone(?: number)?|mobile number|名字|姓名|姓氏|用户名|用戶名稱|使用者名稱|电话号码|電話號碼|手机号码|手機號碼)$/i;
    function named(field, pattern) {
      const labels = [
        field.getAttribute('aria-label'),
        field.getAttribute('placeholder'),
        field.getAttribute('data-placeholder'),
      ];
      for (const id of (field.getAttribute('aria-labelledby') || '').split(/\s+/)) {
        if (id) labels.push(document.getElementById(id)?.textContent);
      }
      for (const label of field.labels || []) labels.push(label.textContent);
      for (
        let node = field, depth = 0;
        node?.parentElement && depth < 9;
        node = node.parentElement, depth++
      ) {
        if (node.parentElement.querySelectorAll(input).length !== 1) break;
        for (const sibling of node.parentElement.children) {
          if (sibling !== node && !sibling.matches(input) && !sibling.querySelector(input))
            labels.push(sibling.textContent);
        }
      }
      return labels.some((label) => pattern.test((label || '').trim()));
    }
    const field = control.matches(input);
    if (field && !named(control, identity)) return false;
    if (
      !field &&
      !control.matches('form') &&
      !/^(save(?: contact)?|保存(?:联系人)?|儲存(?:聯絡人)?)$/i.test(
        (control.getAttribute('aria-label') || control.textContent || control.value || '').trim(),
      )
    )
      return false;
    for (let panel = control, depth = 0; panel && depth < 16; panel = panel.parentElement, depth++) {
      if (panel.matches('#app,#side,#pane-side,body,html')) break;
      const heading = panel.querySelector('header,[role=heading],h1,h2,h3,[data-testid="drawer-title"]');
      const knownTitle =
        title.test((panel.getAttribute('aria-label') || '').trim()) ||
        (heading && title.test(heading.textContent.trim()));
      const plainHeading =
        !knownTitle &&
        panel.querySelectorAll(input).length >= 2 &&
        [...panel.querySelectorAll('span,div,label')].some(
          (node) =>
            node.childElementCount === 0 &&
            !node.closest('[contenteditable],[role=textbox],.message-in,.message-out,[data-message-id]') &&
            title.test(node.textContent.trim()),
        );
      if (
        !(knownTitle || plainHeading) ||
        panel.querySelector('#main,#pane-side,footer:not(form footer),[data-testid*="compose"]')
      )
        continue;
      const fields = [...panel.querySelectorAll(input)].filter((el) => !el.parentElement.closest(input));
      if (
        fields.length >= 2 &&
        fields.some(
          (el) =>
            el.type === 'tel' ||
            named(el, /^(?:phone(?: number)?|mobile number|电话号码|電話號碼|手机号码|手機號碼)$/i),
        )
      ) {
        return field || fields.every((el) => el.type === 'tel' || named(el, identity));
      }
    }
    return false;
  }
  // The received-media viewer can share both Reply and reaction icons
  // with an ordinary action menu. Some versions mount it without a dialog role.
  const viewer='[data-testid="media-viewer"],[data-testid="media-viewer-modal"]';
  const zoom='[data-icon*="zoom-in"],[data-icon*="zoom-out"],[aria-label="Zoom in" i],[aria-label="Zoom out" i],[aria-label="放大"],[aria-label="缩小"]';
  const coverSelector=viewer+','+zoom+',[aria-label="Next" i],[aria-label="下一项"],[data-icon*="chevron-right"]';
  function coversComposer(n,input){
    // A decorative glyph is often aria-hidden even while its button is visible.
    const control=n.closest('button,[role=button]') || n;
    if(!input?.closest('#main footer') || control.closest('[hidden],[inert],[aria-hidden=true],[data-tr-owned],.message-in,.message-out,[data-message-id]') ||
        !control.getClientRects().length || getComputedStyle(control).visibility==='hidden')return false;
    if(n.matches(viewer))return !n.contains(input);
    for(let box=n.parentElement;box && !box.contains(input) && !box.matches('body,#app');box=box.parentElement){
      if(!box.querySelector('[data-icon*="download"],[aria-label="Download" i],[aria-label="下载"]') ||
          !box.querySelector('canvas,video,img:not([data-emoji])'))continue;
      const r=box.getBoundingClientRect(),field=input.getBoundingClientRect();
      if(r.height>=innerHeight/2 && r.bottom>field.top && r.top<field.bottom &&
         r.left<field.right && r.right>field.left)return true;
    }
    return false;
  }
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
      function waHeaderLabel() {
        const n = document.querySelector(
          '#main header [data-testid="conversation-info-header-chat-title"],#main header [data-testid="conversation-info-header-chat-title"] span,#main header span[title],#main header [role="heading"],#main header span[dir="auto"]',
        );
        return clean(n?.title || n?.textContent || '');
      }
      const waKnownNames = new Map();
      const threadElement = host => host?.querySelector('[data-id^="true_"],[data-id^="false_"]');
      function waStamp(el) {
        let id = '';
        const receive = (e) => {
          if (/^\d+(?:-\d+)?@(c\.us|lid|g\.us)$/.test(e.detail)) id = e.detail;
        };
        document.addEventListener('bt-wa-typing-id', receive);
        try {
          document.dispatchEvent(new CustomEvent('bt-wa-typing-query'));
        } finally {
          document.removeEventListener('bt-wa-typing-id', receive);
        }
        const label = waHeaderLabel();
        const dialog = el.closest('[role=dialog]');
        // A detached preview keeps its own editor when the underlying chat
        // changes. Track the chat ID even when both headers have the same name.
        const host =
          el.closest('#main') ||
          ((dialog || captionArea(el)) && document.querySelectorAll('#main').length === 1 && document.querySelector('#main'));
        const raw = threadElement(host)?.dataset.id;
        const wid = raw?.match(/^(?:true|false)_(\d+(?:-\d+)?@(?:c\.us|lid|g\.us))_/);
        if (!id && wid) id = wid[1];
        if (dialog && !el.closest('#main')) {
          const recipient = dialog.dataset.chatId || dialog.dataset.conversationId;
          if (!id || recipient !== id) return 'wa:pending';
        }
        if (id) {
          if (label) waKnownNames.set(label, true);
          return JSON.stringify([location.origin, 'thread', id]);
        }
        // A temporary empty header or missing thread id is not a new English conversation.
        if (waKnownNames.has(label) || (!label && waKnownNames.size)) return 'wa:pending';
        return JSON.stringify([location.origin, label]);
      }
      function waReminderRows(key, name) {
        const rows = [...document.querySelectorAll('#pane-side [role="row"],#pane-side [role="listitem"]')];
        const matches = rows.filter((row) =>
          [row, ...row.querySelectorAll('[data-id],[data-chat-id]')].some(
            (x) => key.startsWith('wa:') && [x.dataset.id, x.dataset.chatId].includes(key.slice(3)),
          ),
        );
        if (matches.length) return matches;
        if (!name || name === '当前会话') return [];
        return rows.filter((row) => {
          const label = row.querySelector('span[title],[role="heading"],span[dir="auto"]');
          return clean(label?.title || label?.textContent || '') === name;
        });
      }
      function waPaintHost(el, row) {
        // A WhatsApp message may have many transparent wrappers and a square tail corner.
        const message = el.closest('.message-in,.message-out') || el.closest('[data-testid="msg-container"]');
        if (!message || !message.contains(row)) return null;
        const bounds = message.getBoundingClientRect();
        let fallback = null;
        for (let n = el.parentElement; n && message.contains(n); n = n.parentElement) {
          if (!n.contains(row)) continue;
          if (n.matches('[role=log],main,#main,[role=main]') || n.querySelectorAll('.ct-row').length > 1)
            break;
          const r = n.getBoundingClientRect();
          const cs = getComputedStyle(n);
          if (!r.width || !r.height || cs.display === 'contents') continue;
          const marked = n.matches('[data-testid="msg-container"],._amk4,._amk6,[data-bt-paint]');
          const filled = (s) =>
            s.backgroundImage !== 'none' ||
            (s.backgroundColor !== 'transparent' && !/,[ ]*0[ ]*\)$/.test(s.backgroundColor));
          const painted = filled(cs) || filled(getComputedStyle(n, '::before'));
          if (painted && (marked || n !== message || paintedBubble(n))) return n;
          if (marked && !fallback) fallback = n;
          if (
            !fallback &&
            n !== message &&
            r.width < bounds.width * 0.97 &&
            n.querySelector('[data-pre-plain-text]')
          )
            fallback = n;
          if (n === message) break;
        }
        return fallback;
      }
      let groupSeen = { at: 0, group: false };
      function inGroupChat() {
        if (Date.now() - groupSeen.at < 1000) return groupSeen.group;
        let id = '';
        const take = (e) => {
          if (!id && typeof e.detail === 'string') id = e.detail;
        };
        document.addEventListener('bt-wa-active-chat', take);
        try {
          document.dispatchEvent(new Event('bt-wa-active-chat-ask'));
        } finally {
          document.removeEventListener('bt-wa-active-chat', take);
        }
        groupSeen = { at: Date.now(), group: /@g\.us(?:\||$)/.test(id) };
        return groupSeen.group;
      }
      // WhatsApp 侧边栏拖动
      let resizeHandle = null;
      let sidebarContainer = null;
      let borderStyle, sidebarSize;

      function findSidebarContainer() {
        const side = document.querySelector('#side');
        if (!side) return null;
        const two = document.querySelector('.two');
        if (two) {
          for (const child of two.children) {
            if (child.contains(side) && child !== side) return child;
          }
        }
        return side.parentElement;
      }

      function applyWidth(w) {
        if (!sidebarContainer) return;
        sidebarContainer.style.setProperty('width', w + 'px', 'important');
        sidebarContainer.style.setProperty('min-width', w + 'px', 'important');
        sidebarContainer.style.setProperty('max-width', w + 'px', 'important');
        sidebarContainer.style.setProperty('flex', '0 0 ' + w + 'px', 'important');
        positionHandle();
      }

      function setupSidebarResize() {
        const next = findSidebarContainer();
        if (next === sidebarContainer && resizeHandle?.isConnected && borderStyle?.isConnected) return;
        sidebarSize?.disconnect();
        sidebarContainer = next;
        if (!next) {
          resizeHandle?.remove();
          return;
        }
        // The site may remount either the contact column or its sibling handle.
        // Keep a single set of document listeners across both replacements.
        if (!resizeHandle) createSidebarHandle();
        if (!borderStyle.isConnected) document.head.append(borderStyle);
        if (!resizeHandle.isConnected) document.body.append(resizeHandle);
        sidebarSize.observe(next);
        if (cfg.sidebarWidth >= 180) applyWidth(cfg.sidebarWidth);
        else positionHandle();
      }
      function positionHandle() {
        if (sidebarContainer?.isConnected) {
          resizeHandle.style.left = sidebarContainer.getBoundingClientRect().right - 4 + 'px';
        }
      }
      function createSidebarHandle() {
        sidebarSize = new ResizeObserver(positionHandle);
        borderStyle = document.createElement('style');
        borderStyle.id = 'ct-border-style';
        borderStyle.textContent = `
            /* 只收起空占位。个人资料、联系人表单和附件面板也会复用这些抽屉。 */
            [data-testid="drawer-left"]:empty,
            [data-testid="drawer-middle"]:empty {
                border: none !important;
                border-inline-start: none !important;
                border-left: none !important;
                width: 0 !important;
                min-width: 0 !important;
                padding: 0 !important;
                margin: 0 !important;
            }
            /* 空白文本会阻止 :empty 匹配。没有子控件的占位层只去掉分界线，
               不收窄文本，也不改变联系人、资料或附件面板的布局。 */
            [data-testid="drawer-middle"]:not(:has(> *)),
            [data-testid="drawer-left"]:not(:has(> *)) {
                border-inline-start: none !important;
                border-left: none !important;
            }
        `;
        resizeHandle = make('div');
        resizeHandle.id = 'ct-resize-handle';
        resizeHandle.dataset.trOwned = '1';
        resizeHandle.style.cssText =
          'position:fixed;top:0;width:10px;height:100vh;cursor:col-resize;z-index:99999;background:transparent;';
        let dragging = false;
        resizeHandle.addEventListener('pointerdown', (e) => {
          if (dragging || e.button !== 0 || !sidebarContainer?.isConnected) return;
          const sx = e.clientX, sw = sidebarContainer.getBoundingClientRect().width;
          const { pointerId } = e;
          resizeHandle.setPointerCapture(pointerId);
          e.preventDefault();
          e.stopPropagation();
          dragging = true;
          const { style } = document.body;
          const { cursor, userSelect } = style;
          style.cursor = 'col-resize';
          style.userSelect = 'none';
          // 拖动途中手柄可被卸载，浏览器会把 lostpointercapture 发给文档。
          // 只在拖动期间监听，退出时避免覆盖网站新写的样式。
          const events = new AbortController();
          const options = { capture: true, signal: events.signal };
          const end = event => {
            if (event.type !== 'blur' && event.pointerId !== pointerId) return;
            events.abort();
            dragging = false;
            if (resizeHandle.hasPointerCapture(pointerId)) resizeHandle.releasePointerCapture(pointerId);
            if (style.cursor === 'col-resize') style.cursor = cursor;
            if (style.userSelect === 'none') style.userSelect = userSelect;
            save();
          };
          for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
            document.addEventListener(type, end, options);
          window.addEventListener('blur', end, { signal: events.signal });
          document.addEventListener('pointermove', event => {
            if (event.pointerId !== pointerId || !resizeHandle.hasPointerCapture(pointerId)) return;
            const width = Math.max(180, Math.min(sw + event.clientX - sx, innerWidth * 0.55));
            applyWidth(width);
            cfg.sidebarWidth = Math.round(width);
          }, options);
        });
        window.addEventListener('resize', positionHandle);
      }
      return {
        setupSidebarResize,
        // An unfocused portal may open and close without a pointer or key event.
        coverChanged(records){
          const touched=n=>n.nodeType===1 && (n.matches(coverSelector) || n.querySelector(coverSelector));
          return records.some(r=>r.type==='childList' &&
            !r.target.closest?.('[data-tr-owned],.message-in,.message-out,[data-message-id]') &&
            ([...r.addedNodes].some(touched) || [...r.removedNodes].some(touched)));
        },
        watchEdit(input){
          const dialog=editDialog(input);
          if(!dialog)return null;
          // A portal without a chat ID stays "pending" across navigation.
          // Bind pending work to the underlying chat and original message.
          const main=document.querySelector('#main'),thread=main && waStamp(main);
          const original=()=>dialog.querySelector('.message-out,[data-testid="msg-container"]') || editRowSource(dialog);
          const bubble=original();
          // A clock update or a newly rendered translation does not change the original.
          const key=()=>editPreviewKey(dialog,bubble,'[data-tr-owned],[data-testid="msg-meta"],[data-testid="message-time"],time,svg');
          const before=key();
          return ()=>dialog===editDialog(input) && main===document.querySelector('#main') &&
            (!main || thread===waStamp(main)) && bubble===original() && before===key();
        },
        picking: (el) =>
          !!el &&
          [
            ...document.querySelectorAll(
              '[data-testid="emoji-picker"],[data-testid="emoji-panel"],[data-testid="emoji-picker-panel"],[data-testid="expression-picker"],[data-testid="emoji-picker-container"],[role="dialog"] [data-emoji],footer [aria-expanded="true"],[data-emoji-index="0"],footer [data-icon="keyboard"]',
            ),
          ].some((n) => visible(n) && !(n.hasAttribute('data-emoji') && n.closest('.message-out,[contenteditable]') && editDialog(n))),
        threadKey(node) {
          let id = '';
          const receive = (e) => {
            if (typeof e.detail === 'string') id = e.detail;
          };
          document.addEventListener('bt-wa-typing-id', receive);
          try {
            document.dispatchEvent(new CustomEvent('bt-wa-typing-query'));
          } finally {
            document.removeEventListener('bt-wa-typing-id', receive);
          }
          if (id) return 'wa:' + id;
          return stamp(node);
        },
        pulse(key, on, source='clock') {
          if (!key.startsWith('wa:')) return { ok: false };
          return new Promise((resolve) => {
            const token = crypto.randomUUID();
            function done(ok) {
              clearTimeout(timer);
              document.removeEventListener('bt-wa-typing-result', receive);
              resolve({ ok });
            }
            function receive(e) {
              try {
                const data = JSON.parse(e.detail);
                if (data.token === token) done(data.ok === true);
              } catch {}
            }
            const timer = setTimeout(() => done(false), 3000);
            document.addEventListener('bt-wa-typing-result', receive);
            document.dispatchEvent(
              new CustomEvent('bt-wa-typing-set', {
                detail: JSON.stringify({ id: key.slice(3), token, on, source }),
              }),
            );
          });
        },
        openReminder(key, name, current) {
          if (key.startsWith('wa:')) {
            const id = key.slice(3);
            if (
              !document.dispatchEvent(
                new CustomEvent('bt-wa-reminder-open', { detail: id, cancelable: true }),
              )
            ) {
              setTimeout(() => {
                if (current() !== key) notify('未切换到目标会话，请手动选择 ' + name);
              }, 2000);
              return true;
            }
          }
        },
        clickReminder(nodes) {
          const row = nodes[0].closest('[role="row"],[role="listitem"]') || nodes[0];
          row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          row.click();
          return true;
        },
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
