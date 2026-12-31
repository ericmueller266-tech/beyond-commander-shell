function createBTComposerAdapter(messages) {
  const editSelector =
    '[contenteditable]:not([contenteditable="false"]),textarea,input[type=text],input:not([type])';
  // Cache only selector membership in the isolated world. The browser can
  // replace a composer inside an input handler, before an observer callback.
  // Drain the queue synchronously and always recheck focus, layout and values.
  function candidates(selector, attributeFilter) {
    let list, observer;
    // These selectors depend on elements and attributes, never the text
    // inside a message. Replacing a text node cannot change membership.
    const element = node => node.nodeType === 1;
    const invalidate = records => {
      if (!list) return;
      for (const record of records) {
        if (record.type !== 'childList' || Array.prototype.some.call(record.addedNodes, element) ||
            Array.prototype.some.call(record.removedNodes, element)) {
          list = null;
          return;
        }
      }
    };
    return () => {
      if (!messages || typeof MutationObserver !== 'function') return [...document.querySelectorAll(selector)];
      if (!observer) {
        observer = new MutationObserver(invalidate);
        observer.observe(document, {subtree:true,childList:true,attributes:true,attributeFilter});
      }
      const pending = observer.takeRecords();
      if (pending.length) invalidate(pending);
      return list ??= [...document.querySelectorAll(selector)];
    };
  }
  const fields = candidates(editSelector, ['contenteditable','type']);
  const dialogs = candidates('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.dlg-overlay,.gif-overlay',
    ['open','aria-modal','role','class']);
  const covers = btSite.coverSelector && candidates(btSite.coverSelector, btSite.coverAttributes);
  const obstructed = input => !!covers && covers().some(n => btSite.coversComposer(n, input));
  const buttonSelector = 'button,[role="button"],input[type="submit"]';
  const scopeSelector = '[role="dialog"],#main,[role="main"],main';
  const node = (x) => (x?.nodeType === 1 ? x : x?.parentElement);
  const owned = (x) => !!node(x)?.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
  const active = btSite.active;
  const extraSite = !!btSite.extra;
  const text = (el) => (readSendEditor(el, 'visible') ?? el?.value ?? el?.innerText ?? '').trim();
  const visible = (el) => {
    if (!el?.isConnected || el.closest('[hidden],[aria-hidden="true"],[inert]') || !el.getClientRects().length) return false;
    const style=getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };
  const hint = (el) =>
    ['aria-label', 'title', 'data-placeholder', 'placeholder', 'data-testid']
      .map((k) => el.getAttribute(k) || '')
      .join(' ');
  function editors() {
    if (!active()) return [];
    if (btSite.editors) return btSite.editors({ visible, owned });
    return fields().filter((el) => {
      if (
        el.disabled ||
        el.readOnly ||
        el.parentElement?.closest(editSelector) ||
        owned(el) ||
        !visible(el) ||
        nonChat(el) ||
        contactControl(el)
      )
        return false;
      const description=hint(el);
      if (
        el.matches('input') &&
        !/message|caption|消息|訊息|说明|說明/i.test(description) &&
        !el.closest('[data-testid*="caption"],[data-testid*="compose"]')
      )
        return false;
      if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]'))
        return false;
      if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(description))
        return false;
      // Do not include profile fields, file inputs, filename labels or page navigation.
      return (
        !!el.closest(scopeSelector + ',footer,[data-testid*="compose"]') ||
        /message|caption|消息|訊息|说明|說明/i.test(description) ||
        (extraSite &&
          (/chat|text|聊天|短信/i.test(description) ||
            !!el.closest(
              'gv-message-entry,[class*="composer" i],[class*="message-input" i],[class*="chat-input" i]',
            ))) ||
        btSite.acceptsComposer?.(el)
      );
    });
  }
  function editorAt(target) {
    const el = node(target)?.closest(editSelector);
    return el && editors().includes(el) ? el : null;
  }
  const sendLabel =
    /^(?:send|send reply|发送回复|傳送回覆|send message|send now|send photo|send photos|send video|send attachment|send voice message|send audio|发送|发送消息|发送图片|发送语音|傳送|傳送訊息|送信|送信する|전송|보내기|enviar|envoyer|senden|invia|отправить)$/i;
  const sendIcon =
    /^(?:send|send-light|send-filled|wds-ic-send-filled|compose-btn-send|send-button|send_message|send-message|ptt-send)$/i;
  const dialogScope = '[role=dialog],dialog,[aria-modal=true],.module-Modal,[class*="SendMediaModal"],[class*="ForwardMessage"]';
  const composerScope = 'footer,.CompositionArea,[class*="composer" i],[data-testid*="compose"],[data-testid*="media-preview"]';
  const cards = '[data-testid*="gif-picker" i],[data-testid*="sticker-picker" i],[class*="GifPicker" i],[class*="StickerPicker" i],.FunPanel,.FunPopover,[data-fun-overlay]';
  const media = '[data-testid*="attachment-preview"],[data-testid*="media-preview"],[data-testid*="ptt-"],[data-icon="ptt-stop"],[data-icon="ptt-pause"],[class*="Attachment" i],video,audio,canvas,[role=img]:not([data-emoji]):not([class*="emoji" i]),img:not([data-emoji]):not([class*="emoji" i])';
  const controlName = b => [b.ariaLabel,controlDescription(b),b.title,b.value,b.dataset.icon,b.dataset.testid,b.textContent,
    ...[...b.querySelectorAll('svg[aria-label],[data-icon],[data-testid],svg title')].flatMap(n=>[n.ariaLabel,n.dataset.icon,n.dataset.testid,n.textContent])]
    .filter(Boolean).map(s=>s.trim());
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
    if ([...names,b.className].some(s=>/cancel|close|取消|关闭|關閉/i.test(s))) return;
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
  function hasPreview(area) {
    return !!area && (area.matches(media) || [...area.querySelectorAll('input[type=file]')].some(n=>n.files?.length) ||
      [...area.querySelectorAll(media)].some(n=>
      !n.closest(buttonSelector+',[contenteditable],[data-tr-owned],.module-quote,[data-testid*="reply"]')));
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
  function sendButton(target) {
    return active() ? resolveButton(target,specialButton(target)) : null;
  }
  function resolveButton(target,special) {
    if (special) return visible(special.button) ? special.button : null;
    const b = node(target)?.closest(buttonSelector) || btSite.captionControl?.(node(target));
    if (
      !b ||
      owned(b) ||
      nonChat(b) ||
      !visible(b) ||
      b.disabled ||
      b.getAttribute('aria-disabled') === 'true'
    )
      return null;
    if (btSite.isSend) return btSite.isSend(b) ? b : null;
    if (b.closest('.message-in,.message-out,[data-message-id]')) return null;
    if (btSite.isCaptionSend?.(b)) return b;
    // Only read rendered text if the button's own attributes don't identify it.
    const labels = [b.getAttribute('aria-label'),controlDescription(b),b.getAttribute('title')];
    if (labels.some(s=>sendLabel.test((s || '').trim())) ||
        sendIcon.test(b.getAttribute('data-icon') || '') ||
        sendIcon.test(b.getAttribute('data-testid') || '')) return b;
    // 按钮上显示的文字。不能用 text()：<button> 也有 value 属性（默认空字符串），text() 会读到空，
    // 认不出只写着“Send”、没有 aria-label 的发送按钮 —— 点它时中文保护就拦不住。
    const rendered = String(b.innerText || b.textContent || '').trim();
    if (sendLabel.test(rendered)) return b;
    labels.push(rendered);
    // IG commonly labels the nested SVG instead of its role=button parent.
    for (const child of b.querySelectorAll('svg[aria-label],svg title,[data-icon],[data-testid]')) {
      const label=child.getAttribute('aria-label'),title=child.tagName.toLowerCase()==='title' ? text(child) : '';
      labels.push(label,title);
      if (
        sendLabel.test((label || '').trim()) || sendLabel.test(title.trim()) ||
        sendIcon.test(child.getAttribute('data-icon') || '') ||
        sendIcon.test(child.getAttribute('data-testid') || '')
      )
        return b;
    }
    if (
      extraSite &&
      (/(?:^|[-_])send(?:[-_]|$)|^send/i.test(b.id || '') ||
        /(?:^|[-_ ])send(?:[-_ ]?(?:button|btn|message))?(?:$|[-_ ])/i.test(
          String(b.getAttribute('class') || ''),
        ))
    )
      return b;
    // Any integrated platform may label the send control "按 Enter 键发送" / "Press Enter to send"
    // (Messenger, and others after a redesign) instead of a bare "发送"; accept that phrasing everywhere.
    if (
      labels.some((s) =>
        /(?:press\s+)?enter(?:\s+key)?\s+to\s+send|按[\s\u00a0]*enter[\s\u00a0]*键?[\s\u00a0]*(?:发送|傳送)|回车发送|送信する?|傳送訊息/i.test(
          (s || '').trim(),
        ),
      )
    )
      return b;
    return null;
  }
  function voiceButton(b) {
    // Explicit voice-send controls never use the text-draft workflow.
    return (
      /^(?:send voice message|send audio|发送语音|发送语音消息|傳送語音)$/i.test(
        (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim(),
      ) ||
      b.matches('[data-testid="ptt-send"],[data-icon="ptt-send"]') ||
      !!b.querySelector('[data-testid="ptt-send"],[data-icon="ptt-send"]')
    );
  }
  function route(target) {
    return active() ? resolveRoute(target,specialButton(target)) : null;
  }
  // Reuse the label scan only within this synchronous lookup. A site can
  // replace the button or repurpose it between pointer down and release.
  function resolveRoute(target,special) {
    const b = resolveButton(target,special);
    if (!b) return null;
    const kind = (b===node(target) ? special : specialButton(b))?.kind;
    if (kind==='card' || kind==='like' || voiceButton(b)) return { kind: 'media', button: b, editors: [] };
    const preview = btSite.captionBoundary?.(b);
    const dialog = independentDialog(b,b.closest(dialogScope) || preview);
    const list = editors().filter((el) => independentDialog(el) === dialog);
    const scoped = preview || btSite.editDialog?.(b);
    const boundary = scoped || b.closest(scopeSelector);
    // Associate only a local composer, never the previously focused draft.
    for (
      let root = b.parentElement, depth = 0;
      root && root !== document.body && (scoped || depth < 12);
      root = root.parentElement, depth++
    ) {
      if (
        root !== boundary &&
        root.querySelector(
          '[data-testid="ptt-preview"],[data-testid="ptt-recording"],[data-icon="ptt-stop"],[data-icon="ptt-pause"],[aria-label="Pause recording"],[aria-label="Stop recording"]',
        )
      ) {
        return { kind: 'media', button: b, editors: [] };
      }
      const local = list.filter((el) => root.contains(el));
      if (local.length) {
        if (local.length !== 1) return { kind: 'ambiguous', button: b, editors: local };
        return { kind: 'text', button: b, editor: local[0], editors: local };
      }
      if (root === boundary) break;
    }
    // Voice, attachment-only and other non-text sends must keep native behavior.
    return { kind: 'media', button: b, editors: [] };
  }
  function buttonFor(el) {
    const edit=btSite.editDialog?.(el);
    if(edit){
      const save=btSite.nativeEdit(edit);
      return save && route(save)?.editor===el ? save : null;
    }
    // An identified preview is a tighter boundary than the surrounding
    // conversation. Its caption and toolbar can be deeply nested siblings.
    const preview=el && btSite.captionArea?.(el);
    if(preview){
      const controls=new Set();
      const selector=btSite.captionExtras ? buttonSelector+','+btSite.captionExtras : buttonSelector;
      for(const candidate of preview.querySelectorAll(selector)){
        const b=sendButton(candidate);
        if(!b || !preview.contains(b) || controls.has(b))continue;
        if(btSite.captionAction && !btSite.captionAction(b))continue;
        const kind=specialButton(b)?.kind;
        if((kind && kind!=='media') || voiceButton(b) || route(b)?.editor!==el)continue;
        controls.add(b);
      }
      return controls.size===1 ? [...controls][0] : null;
    }
    const boundary = el?.closest(scopeSelector);
    for (
      let root = el?.parentElement, depth = 0;
      root && root !== document.body && depth < 12;
      root = root.parentElement, depth++
    ) {
      const buttons = [...root.querySelectorAll(buttonSelector)].filter((b) => {
        const special = specialButton(b);
        if (special && special.kind!=='save') return false;
        const r = active() && resolveRoute(b,special);
        return r?.kind === 'text' && r.editor === el;
      });
      if (buttons.length === 1) return buttons[0];
      if (buttons.length > 1 || root === boundary) return null;
    }
    return null;
  }
  // A caption may have its own media submit. Never infer one for a normal message.
  function captionButton(el, clicked) {
    // Scoped previews must resolve uniquely even when the gesture was a click.
    if(btSite.captionArea?.(el))return null;
    const dialog=independentDialog(el);
    const root=dialog || el.closest('form,footer,.CompositionArea,[data-testid*="media-preview"]');
    const caption=/caption|说明|說明|配文/i.test(hint(el)) || el.closest('[data-testid*="caption" i],[class*="Caption" i]');
    // Only an explicit click or an identified caption can select a media control.
    if (!caption && !dialog && !(clicked && hasPreview(sendArea(clicked)))) return null;
    const buttons=clicked ? [clicked] : caption && root ? [...root.querySelectorAll(buttonSelector)] : [];
    const matches=buttons.filter(b=>['media','forward'].includes(specialButton(b)?.kind) &&
      route(b)?.editor===el && nativeAction(b)===null);
    return matches.length===1 ? matches[0] : null;
  }
  // A menu of actions on a message has no editor. This classification
  // controls presentation only, never approval of a native key or button.
  function actionMenu(layer,input) {
    if (layer.matches('dialog,[role=alertdialog]') ||
        layer.querySelector('input,textarea,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[role=listbox],[role=option]')) return false;
    return layer.matches('[role=menu]') && !!layer.querySelector('[role=menuitem]') ||
      !!btSite.messageMenu?.(layer,input);
  }
  function coveredEditor(el) {
    if (btSite.pickerCovers?.(el)) return true;
    if (!el?.isConnected || !el.getClientRects().length || el.closest('[hidden],[inert]')) return false;
    return [...document.querySelectorAll('[role=menu],[role=dialog],[aria-modal=true]')].some(n=>
      visible(n) && !n.contains(el) && actionMenu(n,el));
  }
  function findComposer(target, previous) {
    const list = editors();
    if(!list.length && previous?.closest('[aria-hidden=true]') && coveredEditor(previous))return previous;
    if(btSite.editDialog){
      const edits=list.filter(el=>btSite.editDialog(el));
      if(edits.length===1)return edits[0];
    }
    if(btSite.captionArea){
      const captions=list.filter(el=>btSite.captionArea(el));
      if(captions.length===1)return captions[0];
    }
    return (
      list.find((el) => el === target || (target instanceof Node && el.contains(target))) ||
      list.find((el) => el === document.activeElement || el.contains(document.activeElement)) ||
      (list.includes(previous) ? previous : list.length === 1 ? list[0] : null)
    );
  }
  function isEnterOnly(el, overlayFocused=false) {
    return !!btSite.enterOnly && btSite.isEnterOnly(el, api, overlayFocused);
  }
  // A marker only selects a candidate. The host still has to read the
  // framework's committed body independently of the visible DOM.
  const modelMarker = el => ['[data-lexical-editor]', '.ql-editor', '.ProseMirror', '[data-slate-editor]']
    .find(selector => el.matches(selector));
  // Approval is bound to the exact event before synchronous capture starts.
  function triggerSend(el, button, arm) {
    const options = { bubbles: true, cancelable: true, composed: true };
    const event = button
      ? new MouseEvent('click', options)
      : new KeyboardEvent('keydown', { ...options, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });
    arm(event);
    (button || el).dispatchEvent(event);
  }
  const api = {
    getContactKey: messages?.getContactKey,
    readMessages: messages?.readMessages,
    dialogs,
    obstructed,
    matchHost: btSite.matchHost,
    active,
    editors,
    editorAt,
    sendButton,
    nativeAction,
    watchMedia,
    hasPreview,
    actionMenu,
    coveredEditor,
    formFields,
    choosingMention,
    route,
    buttonFor,
    findComposer,
    modelMarker,
    findSendButton: buttonFor,
    captionButton,
    isEnterOnly,
    triggerSend,
    text,
    owned,
  };
  return api;
}
