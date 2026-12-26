function facebook() {
  return {
    enterOnly: false,
    trustedWrite: true,
    popup: true,
    secondary: chatDialogs('[data-pagelet*=ChatTab],[data-scope="messages_table"],main[data-conversation-id]',
      '[contenteditable=true][role=textbox],[data-contents=true],textarea'),
    active: () => location.pathname.startsWith('/messages/'),
// #messages
    safeArea(el) {
      const footer=location.pathname.startsWith('/messages/') &&
        el.matches('[contenteditable=true],textarea') &&
        (el.closest('footer,[role=main],main,[data-pagelet*=ChatTab]') || el.matches('[aria-label*=message i],[aria-label*=消息]')) &&
        (el.closest('footer,[role=form],[data-testid*=composer i]') || el.parentElement);
      return footer && {footer};
    },
    messages() {
      return {
        draftRoute: /^\/messages\/(?:e2ee\/)?t\/[^/]+\/?$/,
        pane: () => document.querySelector('[data-scope="messages_table"]'),
        accepts: (el) => !!el.closest('[role="row"], [data-message-id]'),
        senderHint: true,
      };
    },
// #endmessages
  };
}
