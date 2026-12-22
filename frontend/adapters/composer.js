function createBTComposerAdapter(messages) {
  const editSelector =
    '[contenteditable]:not([contenteditable="false"]),textarea,input[type=text],input:not([type])';
  const buttonSelector = 'button,[role="button"],input[type="submit"]';
  const scopeSelector = '[role="dialog"],#main,[role="main"],main';
  const node = (x) => (x?.nodeType === 1 ? x : x?.parentElement);
  const owned = (x) => !!node(x)?.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
  const active = btSite.active;
  const extraSite = !!btSite.extra;
  const text = (el) => (readSendEditor(el, 'visible') ?? el?.value ?? el?.innerText ?? '').trim();
  const visible = (el) =>
    !!el?.isConnected &&
    el.getClientRects().length > 0 &&
    !el.closest('[hidden],[aria-hidden="true"],[inert]') &&
    getComputedStyle(el).visibility !== 'hidden' &&
    getComputedStyle(el).display !== 'none';
  const hint = (el) =>
    ['aria-label', 'title', 'data-placeholder', 'placeholder', 'data-testid']
      .map((k) => el.getAttribute(k) || '')
      .join(' ');
  function editors() {
    if (!active()) return [];
    if (btSite.editors) return btSite.editors({ visible, owned });
    return [...document.querySelectorAll(editSelector)].filter((el) => {
      if (
        !visible(el) ||
        owned(el) ||
        nonChat(el) ||
        contactControl(el) ||
        el.disabled ||
        el.readOnly ||
        el.parentElement?.closest(editSelector)
      )
        return false;
      if (
        el.matches('input') &&
        !/message|caption|消息|訊息|说明|說明/i.test(hint(el)) &&
        !el.closest('[data-testid*="caption"],[data-testid*="compose"]')
      )
        return false;
      if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]'))
        return false;
      if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(hint(el)))
        return false;
      // Do not include profile fields, file inputs, filename labels or page navigation.
      return (
        !!el.closest(scopeSelector + ',footer,[data-testid*="compose"]') ||
        /message|caption|消息|訊息|说明|說明/i.test(hint(el)) ||
        (extraSite &&
          (/chat|text|聊天|短信/i.test(hint(el)) ||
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
  function sendButton(target) {
    if (!active()) return null;
    const b = node(target)?.closest(buttonSelector);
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
    // 按钮上显示的文字。不能用 text()：<button> 也有 value 属性（默认空字符串），text() 会读到空，
    // 认不出只写着“Send”、没有 aria-label 的发送按钮 —— 点它时中文保护就拦不住。
    const labels = [
      b.getAttribute('aria-label'),
      b.getAttribute('title'),
      String(b.innerText || b.textContent || '').trim(),
    ];
    // IG commonly labels the nested SVG instead of its role=button parent.
    for (const child of b.querySelectorAll('svg[aria-label],svg title,[data-icon],[data-testid]')) {
      labels.push(
        child.getAttribute('aria-label'),
        child.tagName.toLowerCase() === 'title' ? text(child) : '',
      );
      if (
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
    if (
      labels.some((s) => sendLabel.test((s || '').trim())) ||
      sendIcon.test(b.getAttribute('data-icon') || '') ||
      sendIcon.test(b.getAttribute('data-testid') || '')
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
    const b = sendButton(target);
    if (!b) return null;
    if (voiceButton(b)) return { kind: 'media', button: b, editors: [] };
    const dialog = b.closest('[role="dialog"]');
    const list = editors().filter((el) => el.closest('[role="dialog"]') === dialog);
    const boundary = b.closest(scopeSelector);
    // Associate only a local composer, never the previously focused draft.
    for (
      let root = b.parentElement, depth = 0;
      root && root !== document.body && depth < 12;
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
    const boundary = el?.closest(scopeSelector);
    for (
      let root = el?.parentElement, depth = 0;
      root && root !== document.body && depth < 12;
      root = root.parentElement, depth++
    ) {
      const buttons = [...root.querySelectorAll(buttonSelector)].filter((b) => {
        const r = route(b);
        return r?.kind === 'text' && r.editor === el;
      });
      if (buttons.length === 1) return buttons[0];
      if (buttons.length > 1 || root === boundary) return null;
    }
    return null;
  }
  function findComposer(target, previous) {
    const list = editors();
    return (
      list.find((el) => el === target || (target instanceof Node && el.contains(target))) ||
      list.find((el) => el === document.activeElement || el.contains(document.activeElement)) ||
      (list.includes(previous) ? previous : list.length === 1 ? list[0] : null)
    );
  }
  function isEnterOnly(el) {
    return !!btSite.enterOnly && btSite.isEnterOnly(el, api);
  }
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
    matchHost: btSite.matchHost,
    active,
    editors,
    editorAt,
    sendButton,
    route,
    buttonFor,
    findComposer,
    findSendButton: buttonFor,
    isEnterOnly,
    triggerSend,
    text,
    owned,
  };
  return api;
}
