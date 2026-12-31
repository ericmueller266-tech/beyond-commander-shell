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
