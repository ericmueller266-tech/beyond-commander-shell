  // A captionless preview can reuse its container and its send button when
  // the selected attachment changes. Never carry consent across that change.
  function watchMedia(button) {
    const area=sendArea(button);
    const selector='img,video,audio,source,canvas,input[type=file],[data-attachment-id],[data-media-id],[data-gif-id],[data-sticker-id]';
    const nodes=()=>[...area.querySelectorAll(selector)].filter(n=>
      !n.closest('[data-tr-owned],[data-emoji],.module-quote,[data-testid*="reply"],[contenteditable]') &&
      (!n.closest(buttonSelector) || button.contains(n) || n.hasAttribute('data-attachment-id')));
    const identity=n=>JSON.stringify([n.dataset.attachmentId,n.dataset.mediaId,n.dataset.gifId,n.dataset.stickerId,
      n.getAttribute('src'),n.getAttribute('srcset'),n.getAttribute('poster')]);
    if(!area)return ()=>!sendArea(button);
    const snapshot=[area,button,...nodes()].map(n=>({
      n,key:identity(n),source:n.currentSrc,stream:n.srcObject,files:Array.from(n.files||[])
    }));
    return ()=>{
      if(area!==sendArea(button))return false;
      const current=[area,button,...nodes()];
      return current.length===snapshot.length && snapshot.every(({n,key,source,stream,files},i)=>
        current[i]===n && identity(n)===key && (!source || n.currentSrc===source) && n.srcObject===stream &&
        (n.files?.length||0)===files.length && files.every((f,j)=>n.files[j]===f));
    };
  }
  const previewNodes='input[type=file],'+media;
  const previewExclusions=buttonSelector+',[contenteditable],[data-tr-owned],.module-quote,[data-testid*="reply"]';
  const previewLists=new WeakMap();
  function previewCandidates(area){
    // Only selector membership is stable. Check ancestor exclusions and the
    // current FileList on every read, even before the next mutation callback.
    if(!messages || !area.isConnected)return area.querySelectorAll(previewNodes);
    let read=previewLists.get(area);
    if(!read){
      read=candidates(previewNodes,['type','class','role','data-testid','data-icon','data-emoji'],area);
      previewLists.set(area,read);
    }
    return read();
  }
  function hasPreview(area) {
    if(!area)return false;
    if(area.matches(media))return true;
    // FileList can change with no DOM mutation. A selected file inside a
    // toolbar button counts even though its decorative image does not.
    for(const n of previewCandidates(area)){
      if(n.matches('input[type=file]')){
        if(n.files?.length)return true;
        if(!n.matches(media))continue;
      }
      if(!n.closest(previewExclusions))return true;
    }
    return false;
  }
  function nativeAction(target, submittedForm) {
    const special=specialButton(target);
    const button=special?.button || sendButton(target);
    if (!button) return null;
    const dialog=independentDialog(button);
    const form=button.form || button.closest('form');
    const inline=!dialog && btSite.mediaArea?.(button);
    const area=sendArea(button,inline) || (special && button.closest(scopeSelector));
    if (!area) return null;
    const preview=!!inline || hasPreview(area);
    const recording=!!area.querySelector('[aria-label="Pause recording"],[aria-label="Stop recording"]');
    // A dialog's default submit still owns its external form, even without a preview.
    if (dialog && form && formFields(form).some(n=>!dialog.contains(n))) return false;
    // A dedicated recorder has no caption or form association. Never infer
    // this from a generic Send button beside a potentially hidden text field.
    const recorder=voiceButton(button) && !form && !submittedForm && button.closest('[data-testid="ptt-recording"],[data-testid="ptt-preview"]');
    if(recorder && !recorder.querySelector(sendField) && readSendEditor(recorder,'media',button)==='')
      return {button,editor:recorder};
    if (!special && !preview && !voiceButton(button) && !recording && !/forward|转发|轉發/i.test([area.className,area.ariaLabel,area.querySelector('h1,h2,[role=heading]')?.textContent].join(' '))) return null;
    if (submittedForm && button.form!==submittedForm) return false;
    const candidates=[...area.querySelectorAll(sendField)];
    if (form) candidates.push(...formFields(form));
    if (!dialog) {
      candidates.push(...editors().filter(n=>!independentDialog(n)));
      // During a preview the original composer can be hidden in a sibling form.
      // Keep it in the strict read, even though editors() only returns visible inputs.
      const chat=btSite.chatRoot?.(button) || button.closest('#main,[role=main],main') || document;
      for (const n of chat.querySelectorAll(sendField)) {
        if (independentDialog(n) || n.closest('nav,aside,[role=search],#side,#pane-side')) continue;
        if (n.closest('form,'+composerScope) || n.matches(rich+',textarea,[contenteditable]:not([contenteditable=false])') || /message|caption|消息|訊息|说明|說明|配文/i.test(hint(n)))
          candidates.push(n);
      }
    }
    const fields=sendFields(candidates);
    // An explicit text edit is never an empty attachment. Route it through
    // the text gate even when the model is unreadable so it reports the error.
    if(fields.length===1 && special?.kind==='save' && btSite.nativeEdit?.(area)===button &&
        route(button)?.editor===fields[0])return null;
    const texts=fields.map(n=>readSendEditor(n,undefined,button));
    if (texts.some(t=>t==null)) return false;
    // A caption with a body must use the full text gate, including language approval.
    if(fields.length===1 && texts[0] && btSite.captionArea?.(fields[0]) && route(button)?.editor===fields[0] &&
        !voiceButton(button) && (!special || special.kind==='media'))return null;
    if (texts.some(t=>/\p{Script=Han}/u.test(t))) return false;
    const kind=special?.kind;
    if (fields.length>1) return false;
    if (kind==='save' || texts.some(Boolean)) {
      if (kind==='like' || kind==='card') return false;
      // A standalone recording may coexist with a typed draft. Verify it without
      // treating the recording as a text send or consuming the user's draft.
      if (voiceButton(button)) return button.type==='submit' && form ? false :
        {button,editor:fields[0],voice:true,text:texts[0]};
      return fields.length===1 && route(button)?.editor===fields[0] ? null : false;
    }
    if (fields.length) return {button,editor:fields[0]};
    return (preview || recording || kind==='forward') && readSendEditor(area,'media',button)==='' ?
      {button,editor:area} : false;
  }
