function snapchat() {
  function snapEnter(el, adapter, overlayFocused) {
    if (
      location.protocol !== 'https:' ||
      !(
        location.hostname === 'web.snapchat.com' ||
        (location.hostname === 'www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))
      )
    )
      return false;
    if (
      (!overlayFocused && el !== document.activeElement) ||
      adapter.editorAt(el) !== el ||
      adapter.editors().length !== 1 ||
      el.closest(
        'dialog,[role=dialog],[aria-modal=true],nav,aside,[data-testid*="caption" i],[data-testid*="preview" i]',
      ) ||
      /caption|comment|search|recipient|说明|說明|评论|搜索/i.test(
        [el.ariaLabel, el.placeholder, el.dataset.testid].join(' '),
      ) ||
      adapter.buttonFor(el)
    )
      return false;
    const area = el.closest(
      'footer,[data-testid*="compose" i],[class*="composer" i],[class*="chat-input" i],[class*="message-input" i],form',
    );
    if (
      !area &&
      !/message|chat|聊天|消息|訊息/i.test(
        [el.ariaLabel, el.placeholder, el.dataset.placeholder, el.dataset.testid].join(' '),
      )
    )
      return false;
    // Disabled controls are invisible to route(). They may sit beside an
    // inner composer wrapper, so also inspect its enclosing form or footer.
    const root = el.closest('footer') || el.closest('form') || area || el.parentElement;
    return ![
      ...root.querySelectorAll('button,[role=button],input[type=submit],[data-icon],[data-testid],[onclick]'),
    ].some(
      (b) =>
        !adapter.owned(b) &&
        (adapter.sendButton(b) ||
          unknownSend(b) ||
          /(?:^|[\s_-])send(?:$|[\s_-])|发送|傳送|送信|enviar/i.test(
            [
              b.id,
              b.ariaLabel,
              b.title,
              b.dataset.icon,
              b.dataset.testid,
              b.getAttribute('class'),
              b.matches('button,[role=button]') ? b.textContent : '',
            ].join(' '),
          )),
    );
  }
  return {
    enterOnly: true,
    extra: true,
    trustedWrite: true,
    secondary: chatDialogs('main[data-conversation-id],[class*=chat-input i],[data-testid*=compose i]',
      '[contenteditable=true][role=textbox],textarea'),
    active: () => location.hostname === 'web.snapchat.com' || location.pathname.startsWith('/web'),
    isEnterOnly: snapEnter,
// #messages
    safeArea(el) {
      const footer=el.closest('footer,[data-testid*=compose i],[class*=composer i],[class*=chat-input i],[class*=message-input i],form') || (el.matches('[aria-label*=chat i],[aria-label*=message i],[data-placeholder*=chat i]') &&
        el.parentElement);
      return footer && {footer};
    },
    messages() {
      return {
        draftRoute: /^\/(?:web\/)?[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/?$/i,
        fallback: true,
      };
    },
// #endmessages
  };
}
