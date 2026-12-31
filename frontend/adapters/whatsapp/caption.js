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
