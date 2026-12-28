  // Only opt in to an explicitly labelled message editor in this site's chat.
  // A dialog with a Save button may also be a contact or profile editor.
  function chatDialogs(chat, field) {
    const dialog = 'dialog,[role=dialog],[aria-modal=true]';
    const editTitle = /^(?:edit message|edit your message|编辑消息|編輯訊息|修改消息)$/i;
    const captionTitle = /^(?:add (?:a )?caption|write a caption|caption|添加配文|添加说明|新增說明)(?:…|\.{3})?$/i;
    const named = (b, pattern) => [b.ariaLabel,controlDescription(b),b.title,b.value,b.textContent,
      b.querySelector('svg[aria-label]')?.ariaLabel].some(s=>s && pattern.test(s.trim()));
    function area(n, editing) {
      const root = n.closest(dialog);
      if (!root || !document.querySelector(chat) || root.querySelector('[role=search],input[type=search]')) return null;
      const boxes = root.querySelectorAll('textarea,input[type=text],[contenteditable]:not([contenteditable=false])');
      const box = boxes[0];
      if (boxes.length!==1 || !box.matches(field) || box.closest(dialog)!==root ||
          box.closest('[data-tr-owned],[role=search]')) return null;
      const label = [box.ariaLabel,controlDescription(box),box.placeholder,box.dataset.placeholder,box.getAttribute('aria-placeholder')].filter(Boolean);
      if (editing) {
        const title = root.querySelector('h1,h2,h3,[role=heading]')?.textContent;
        return [...label,root.ariaLabel,controlDescription(root),title].some(s=>s && editTitle.test(s.trim())) ? root : null;
      }
      if (!label.some(s=>captionTitle.test(s.trim()))) return null;
      const preview = [...root.querySelectorAll('canvas,video,img,[data-attachment-id],[data-testid*="media-preview" i]')]
        .some(m=>!box.contains(m) && !m.closest('button,[role=button],[data-emoji],[data-tr-owned]'));
      return preview ? root : null;
    }
    return {
      edit: n=>area(n,true),
      save: b=>named(b,/^(?:save(?: edit| changes| message)?|done|保存(?:修改|更改|编辑)?|完成|儲存(?:變更)?)$/i),
      reference: root=>root.querySelector('[data-message-id],[data-edit-message-id]'),
      caption: n=>area(n,false),
      send: b=>named(b,/^(?:send(?: (?:message|photos?|video|attachment|file|image))?|发送(?:图片|视频|文件)?|傳送|送信|enviar|envoyer|senden|отправить)$/i)
    };
  }
  // Sites may reuse a preview and its wrapper when the original message
  // changes. textContent alone misses image emoji and explicit line breaks.
  function editPreviewKey(area,ref,ignore) {
    const parts=[area.dataset.messageId,area.dataset.editMessageId];
    if(ref){
      const owner=ref.closest('[data-id],[data-message-id],[data-edit-message-id]');
      parts.push(owner?.dataset.id,owner?.dataset.messageId,owner?.dataset.editMessageId,ref.dataset.mid);
      const walker=document.createTreeWalker(ref,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,ignore ? {
        acceptNode:n=>n.nodeType===1 && n.matches(ignore) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      } : null);
      // A single wrapper must not change the key. A paragraph containing
      // only a placeholder BR still occupies a line between its neighbours.
      const blocks=[];
      let lastBlock;
      for(let n=walker.nextNode();n;n=walker.nextNode()){
        let fragment;
        if(n.nodeType===3)fragment=n.data;
        else{
          if(n.matches('[data-id],[data-message-id]'))parts.push([n.dataset.id,n.dataset.messageId]);
          if(n.matches('img'))fragment=n.alt || n.dataset.emoji || n.getAttribute('src');
          else if(n.matches('br'))fragment='\n';
        }
        if(!fragment)continue;
        const block=n.parentElement.closest('p,div,li,pre,blockquote');
        if(block!==lastBlock)blocks.push('');
        blocks[blocks.length-1]+=fragment;
        lastBlock=block;
      }
      parts.push(blocks.map(text=>text==='\n'?'':text).join('\n'));
    }
    return JSON.stringify(parts);
  }
  // The site owns the selectors. Both event worlds must resolve the same
  // field and action even if the main chat is still mounted behind a dialog.
  function attachSecondary(site, spec) {
    const usable = n => !!n?.isConnected && !!n.getClientRects().length &&
      !n.closest('[hidden],[aria-hidden=true],[inert],[data-tr-owned]') &&
      getComputedStyle(n).visibility !== 'hidden';
    const actions = area => [...area.querySelectorAll('button,[role=button],input[type=submit]')]
      .filter(b=>usable(b) && !b.disabled && b.getAttribute('aria-disabled')!=='true');
    const editDialog = n => n && spec.edit?.(n) || null;
    const captionArea = n => n && spec.caption?.(n) || null;
    const safeArea = site.safeArea;
    if (safeArea) site.safeArea = el => {
      const edit = editDialog(el);
      if (edit) return {footer:edit,pane:edit,editing:true};
      const preview = captionArea(el);
      if (preview) return {footer:preview,pane:preview,caption:true};
      return safeArea(el);
    };
    if (spec.edit) {
      site.editDialog = editDialog;
      site.nativeEdit = area => {
        if (!area || editDialog(area)!==area) return null;
        const saves = actions(area).filter(b=>editDialog(b)===area && !b.closest('[role=menu],[role=listbox],[contenteditable=true]') && spec.save(b));
        return saves.length===1 ? saves[0] : null;
      };
      const confirm = site.isEditConfirm;
      site.isEditConfirm = b => confirm?.(b) || !!editDialog(b) && spec.save(b);
      site.watchEdit = el => {
        const area = editDialog(el);
        if (!area) return null;
        const ref = spec.reference?.(area);
        const key = editPreviewKey(area,ref);
        return () => area===editDialog(el) && ref===spec.reference?.(area) && key===editPreviewKey(area,ref);
      };
    }
    if (spec.caption) {
      site.captionArea = captionArea;
      site.captionBoundary = captionArea;
      site.captionAction = spec.send;
      site.watchCaption = el => site.watchStaged?.(el) || watchPreviewMedia(el,captionArea);
    }
  }
  function watchPreviewMedia(el,captionArea,exclude='button,[role=button],[data-emoji],[data-tr-owned]') {
    const area = captionArea(el);
    if (!area) return null;
    const attachment = area.dataset.attachmentId;
    const media = () => [...area.querySelectorAll('img,video,canvas,source,[aria-selected=true],[aria-current=true],[data-attachment-id]')]
      .filter(n=>!el.contains(n) && !n.closest(exclude));
    // 复用相册按钮切换图片时，节点、附件编号和 src 可能都没有变化。
    const key = n => JSON.stringify([n.getAttribute('src'),n.getAttribute('srcset'),n.dataset.attachmentId,
      n.getAttribute('aria-selected'),n.getAttribute('aria-current')]);
    const before = media(), keys = before.map(key);
    return () => {
      const now = media();
      return area===captionArea(el) && attachment===area.dataset.attachmentId && now.length===before.length &&
        now.every((n,i)=>n===before[i] && key(n)===keys[i]);
    };
  }
