  const editModal='[role=dialog],dialog,[aria-modal=true]';
  const editTitle=/^(?:edit message|编辑消息|編輯訊息|編輯消息)$/i;
  // Directional marks and a localized keyboard hint describe presentation,
  // not a different action. Never normalize the edited message itself.
  const editLabel=value=>(value || '').replace(/[\u061c\u200e\u200f\u2066-\u2069]/g,'').trim()
    .replace(/\s*[(（]\s*(?:Enter(?:\s*键)?|回车键?|回車鍵?)\s*[)）]$/i,'');
  function editDialog(node){
    const dialog=node?.closest(editModal);
    if(!dialog || dialog.querySelector('#main,[data-testid*="media-preview"],[role=search]'))return null;
    // Neither the old message nor the user's draft can identify a dialog.
    if(editTitle.test(editLabel(dialog.ariaLabel)) || editTitle.test(editLabel(controlDescription(dialog))))return dialog;
    const title=dialog.querySelector('header,[role=heading],h1,h2,h3,[data-testid="dialog-title"]');
    const bubble=dialog.querySelector('.message-out,[data-testid="msg-container"]');
    const titles=title ? [title,...title.querySelectorAll('span,div')] : bubble ? dialog.querySelectorAll('span,div') : [];
    return [...titles].some(n=>n.closest(editModal)===dialog &&
      !n.closest('button,[role=button],[contenteditable],.message-in,.message-out,[data-message-id],[data-testid="msg-container"],[data-tr-owned]') &&
      (title || !n.childElementCount && (n.compareDocumentPosition(bubble)&Node.DOCUMENT_POSITION_FOLLOWING)) &&
      editTitle.test(editLabel(n.textContent))) ? dialog : null;
  }
  function editRowSource(dialog){
    const rows=dialog.querySelectorAll('.copyable-area [role=row]');
    return rows.length===1 ? rows[0].querySelector('.selectable-text.copyable-text') : null;
  }
  // The unlabelled web edit portal has a message preview and a single
  // editor row. Require the entire layout, never just a trailing button.
  function editRowSave(dialog,editor,b){
    if(!editor.matches('[contenteditable=true][role=textbox]') || b.form || b.closest('form') ||
        !b.matches('button[type=button],button:not([type]),div[role=button][tabindex="0"]'))return false;
    const area=editor.closest('.copyable-area');
    if(!area || !dialog.contains(area) || !area.contains(b))return false;
    // The portal can wrap the tick, or both actions, in layout elements.
    // Only unwrap passive containers. A second control or a new action is
    // never a reason to select the rightmost button.
    let line=b.parentElement;
    while(line!==area && !line.contains(editor))line=line.parentElement;
    if(line===area || !line.firstElementChild?.contains(editor))return false;
    const actions=line.querySelectorAll('button,[role=button],a[href],input,select,textarea,[role=menuitem]');
    const picker=actions[0];
    if(actions.length!==2 || actions[1]!==b || line.firstElementChild.contains(picker) ||
        !picker.matches('div[role=button],button[type=button]'))return false;
    const passive=n=>n.matches('div,span') && !n.matches('[role],[tabindex],[onclick],[aria-label],[title],[data-icon],[data-testid],[contenteditable]') && !n.onclick;
    let slots=[...line.children].slice(1);
    for(let i=0;i<4 && slots.some(n=>n!==picker && n!==b);i++){
      if(slots.length>2 || slots.some(n=>n!==picker && n!==b && (!passive(n) || !n.childElementCount)))return false;
      slots=slots.flatMap(n=>n===picker || n===b ? n : [...n.children]);
    }
    if(slots.length!==2 || slots[0]!==picker || slots[1]!==b)return false;
    const pickerName=editLabel(picker.ariaLabel || picker.title || controlDescription(picker) || picker.innerText);
    if(pickerName && !/emoji|表情|smiley|心情/i.test(pickerName) ||
        !pickerName && !picker.matches('div[role=button]') ||
        picker.querySelector('[data-icon*="send" i],[data-testid*="send" i]'))return false;
    const heading=area.querySelector(':scope > header h2'),source=editRowSource(dialog);
    const glyph='span[aria-hidden=true] > svg > path';
    return !!(heading && editTitle.test(editLabel(heading.textContent)) && source && area.contains(source) &&
      !line.contains(source) && (source.compareDocumentPosition(line)&Node.DOCUMENT_POSITION_FOLLOWING) &&
      picker.querySelector(glyph) && b.querySelector(glyph));
  }
  // The lock must recognise each potential Save, even if the toolbar is
  // being rebuilt. Dispatch still requires one unambiguous action.
  function editSave(dialog,candidate){
    const fields=dialog.querySelectorAll('[contenteditable=true],textarea,input[type=text]');
    if(fields.length!==1)return null;
    const tick=/^(?:(?:wds-)?ic-)?(?:checkmark|check)(?:-small|-medium|-large|-filled|-bold|-regular)?$/i;
    const save=/^(?:save(?: edit| changes| message)?|done|保存(?:编辑|修改|更改)?|完成|儲存(?:變更)?)$/i;
    const confirm=/^(?:confirm(?: edit| changes)?|确认(?:修改|编辑|更改)?(?:消息)?|完成编辑|确定|確定)$/i;
    const editAction=/^(?:edit-message-(?:save|confirm)|(?:save|confirm)-edit(?:-message)?)$/i;
    // WhatsApp calls the edit checkmark “发送编辑过的消息”. Treat it as
    // Save only with an edit glyph or the complete two-action editor row.
    const sendLabel=/^(?:send(?: (?:edited )?message)?|发送(?:消息|编辑过的消息)?|傳送(?:訊息|編輯過的訊息)?)$/i;
    const saves=[];
    for(const b of dialog.querySelectorAll('button,[role=button],[tabindex="0"]')){
      if(b.closest(editModal)!==dialog || b.parentElement?.closest('button,[role=button]') ||
         b.closest('header,[contenteditable=true],.message-in,.message-out,[data-message-id],[role=row],[role=menu],[data-tr-owned]') ||
         b.querySelector('button,[role=button],[contenteditable]:not([contenteditable=false])') || b.disabled || b.getAttribute('aria-disabled')==='true' ||
         !b.getClientRects().length || b.closest('[hidden],[aria-hidden=true],[inert]'))continue;
      const icons=[b,...b.querySelectorAll('[data-icon],[data-testid]')];
      const label=editLabel(b.ariaLabel || b.title || controlDescription(b) || b.innerText);
      const titles=[...b.querySelectorAll('svg title')].map(n=>editLabel(n.textContent)).filter(Boolean);
      const check=icons.some(n=>tick.test(n.dataset.icon) || tick.test(n.dataset.testid)) ||
        titles.length===1 && tick.test(titles[0]) && !icons.some(n=>n.dataset.icon);
      const row=!check && titles.every(t=>save.test(t) || confirm.test(t) || editTitle.test(t)) &&
        !icons.some(n=>n.dataset.icon || n.dataset.testid && n.dataset.testid!=='compose-btn-send' &&
          !editAction.test(n.dataset.testid)) && editRowSave(dialog,fields[0],b);
      // The edit checkmark can reuse the composer's Send label and test ID.
      // An actual send glyph or a separate send action remains ambiguous.
      const isSend=/(?:^|-)send(?:-|$)/i;
      if(titles.some(t=>isSend.test(t)) || icons.some(n=>isSend.test(n.dataset.icon) ||
          isSend.test(n.dataset.testid) && !((check || row) && n.dataset.testid==='compose-btn-send')) ||
          !check && !row && sendLabel.test(label)){
        if(!candidate)return null;
        continue;
      }
      if(save.test(label) || (check || row) &&
          (!label || editTitle.test(label) || sendLabel.test(label) || confirm.test(label)))saves.push(b);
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
