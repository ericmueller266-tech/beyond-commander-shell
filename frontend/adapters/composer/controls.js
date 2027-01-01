  const sendLabel =
    /^(?:send|send reply|发送回复|傳送回覆|send message|send now|send photo|send photos|send video|send attachment|send voice message|send audio|发送|发送消息|发送图片|发送语音|傳送|傳送訊息|送信|送信する|전송|보내기|enviar|envoyer|senden|invia|отправить)$/i;
  const sendIcon =
    /^(?:send|send-light|send-filled|wds-ic-send-filled|compose-btn-send|send-button|send_message|send-message|ptt-send)$/i;
  const dialogScope = '[role=dialog],dialog,[aria-modal=true],.module-Modal,[class*="SendMediaModal"],[class*="ForwardMessage"]';
  const composerScope = 'footer,.CompositionArea,[class*="composer" i],[data-testid*="compose"],[data-testid*="media-preview"]';
  const cards = '[data-testid*="gif-picker" i],[data-testid*="sticker-picker" i],[class*="GifPicker" i],[class*="StickerPicker" i],.FunPanel,.FunPopover,[data-fun-overlay]';
  const media = '[data-testid*="attachment-preview"],[data-testid*="media-preview"],[data-testid*="ptt-"],[data-icon="ptt-stop"],[data-icon="ptt-pause"],[class*="Attachment" i],video,audio,canvas,[role=img]:not([data-emoji]):not([class*="emoji" i]),img:not([data-emoji]):not([class*="emoji" i])';
  function controlName(b) {
    const names=[];
    const add=value=>{if(value)names.push(value.trim());};
    add(b.ariaLabel);add(controlDescription(b));add(b.title);add(b.value);
    add(b.dataset.icon);add(b.dataset.testid);add(b.textContent);
    if(b.childElementCount){
      for(const n of b.querySelectorAll('svg[aria-label],[data-icon],[data-testid],svg title')){
        add(n.ariaLabel);add(n.dataset.icon);add(n.dataset.testid);add(n.textContent);
      }
    }
    return names;
  }
  function specialButton(target) {
    const n = node(target);
    if (n?.closest(editSelector)) return;
    // A focusable glyph may live inside the actual save button. Resolve a
    // click on it to the same owner as a keyboard save.
    const owner = n?.closest(buttonSelector);
    const b = owner && owner!==n && btSite.isEditConfirm?.(owner) ? owner :
      n?.closest(buttonSelector+', [role=option],[tabindex],[onclick],[data-testid*="send" i],[aria-label^="send " i],[aria-label^="发送"]');
    if (!b || owned(b) || nonChat(b) || contactControl(b) || b.disabled || b.getAttribute('aria-disabled')==='true') return;
    const names = controlName(b);
    const cancel=/cancel|close|取消|关闭|關閉/i;
    if (names.some(s=>cancel.test(s)) || cancel.test(b.className)) return;
    const panel = b.closest(cards);
    const dialog = b.closest(dialogScope);
    const area = dialog || b.closest(composerScope) || b.closest('form');
    if (!area && !panel && (!b.closest(scopeSelector) || !names.some(s=>/^(send |发送|傳送|ptt-send)/i.test(s)))) return;
    const kind = names.some(s=>/^(?:send (?:a )?(?:gif|sticker|photo|photos|image|video|attachment|file|audio|voice(?: message)?)|(?:发送|傳送)\s*(?:GIF|动图|貼圖|贴纸|图片|文件|视频|语音(?:消息)?)|ptt-send)$/i.test(s)) ? 'media'
      : names.some(s=>/^(?:forward(?: messages?)?|转发|轉發)$/i.test(s)) && dialog ? 'forward'
      : names.some(s=>/^(?:send (?:a )?like|like|赞|点赞|讚|👍️?)$/i.test(s)) ? 'like'
      : btSite.isEditConfirm?.(b) || names.some(s=>/^(?:✓|✔️?|save(?: edit| changes)?|confirm|done|checkmark|保存|完成|确认|確定)$/i.test(s)) &&
        (b.closest(composerScope) || dialog?.querySelector('[contenteditable],textarea')) ? 'save'
      : panel && (b.querySelector('img,video') || b.matches('[data-gif-id],[data-sticker-id]')) ? 'card' : '';
    return kind && {button:b,kind};
  }
  const rich = '.ql-editor,[data-lexical-editor],[data-slate-editor],.ProseMirror,[data-contents]';
  // A picker nested in the composer is part of the same send surface.
  function independentDialog(n, dialog=n.closest(dialogScope) || btSite.captionBoundary?.(n)) {
    return dialog?.parentElement?.closest('form,'+composerScope) && !dialog.matches('dialog,[aria-modal=true]') ? null : dialog;
  }
  const sendField=editSelector+',[role=textbox],'+rich;
  function sendFields(nodes) {
    return [...new Set(nodes)].filter(n=>!owned(n) && !nonChat(n) && !contactControl(n) &&
      !n.parentElement?.closest(editSelector));
  }
  // Form-associated controls can live outside the DOM subtree, even in a portal.
  function formFields(form) {
    return sendFields([...form.querySelectorAll(sendField), ...[...(form.elements || [])].filter(n=>n.matches(sendField))]);
  }
  // Caption routing and media verification must see the same preview even
  // when the site nests the text form inside a larger composer.
  function sendArea(button, inline=btSite.mediaArea?.(button)) {
    return independentDialog(button) || inline || button.closest('footer,.CompositionArea') ||
      button.closest(composerScope) || button.form || button.closest('form') || button.closest(cards);
  }
