function messenger() {
  return {
    enterOnly: false,
    trustedWrite: true,
    secondary: chatDialogs('[data-scope="messages_table"],[data-pagelet*=Messenger],main[data-conversation-id]',
      '[data-lexical-editor=true],[contenteditable=true][role=textbox],textarea'),
// #messages
    safeArea(el) {
      const footer=el.matches('[contenteditable=true][role=textbox],[data-lexical-editor=true],textarea') &&
        (el.closest('[role=main],main,footer,[data-pagelet*=Messenger]') || el.matches('[aria-label*=message i],[aria-label*=消息]')) &&
        (el.closest('footer,[role=form],[data-testid*=composer i]') || el.parentElement);
      return footer && {footer};
    },
    messages() {
      return {
        draftRoute: /^\/(?:e2ee\/)?t\/[^/]+\/?$/,
        pane: () => document.querySelector('[data-scope="messages_table"]'),
        accepts: (el) => !!el.closest('[role="row"], [data-message-id]'),
        senderHint: true,
      };
    },
// #endmessages
  };
}
