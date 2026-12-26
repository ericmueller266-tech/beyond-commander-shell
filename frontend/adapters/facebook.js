function facebook() {
  return {
    enterOnly: false,
    trustedWrite: true,
    popup: true,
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
        pane: () => document.querySelector('[data-scope="messages_table"]'),
        accepts: (el) => !!el.closest('[role="row"], [data-message-id]'),
        senderHint: true,
      };
    },
// #endmessages
  };
}
