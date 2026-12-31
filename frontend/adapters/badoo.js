function badoo() {
  const active = () => /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?messages\/[^/]+/i.test(location.pathname);
  const secondary = chatDialogs('form.csms-chat-composer-frame,.chat-footer',
    'textarea,.csms-chat-controls-base-input-message__field');
  const isSend = (button) =>
    button.matches(
      'form.csms-chat-composer-frame > .csms-chat-composer-frame__action:last-child button.csms-chat-composer-action--active',
    );
  return {
    active,
    enterOnly: false,
    secondary,
    isSend: b => isSend(b) || !!secondary.caption(b) && secondary.send(b),
    chatPage: (target) => active() && !!target?.closest?.('form.csms-chat-composer-frame,footer,.chat-footer,[role=dialog],dialog,[aria-modal=true]'),
    // A dialog or form can change roles while retaining its textarea.
    editors: ({ visible, owned, fields }) =>
      fields().filter(el => el.matches(
        'form.csms-chat-composer-frame textarea.csms-chat-controls-base-input-message__field,'+
        ':is(dialog,[role=dialog],[aria-modal=true]) textarea') &&
        visible(el) && !owned(el) && !el.disabled && !el.readOnly &&
        (el.closest('form.csms-chat-composer-frame') || secondary.caption(el) || secondary.edit(el))),
    exemptButton: (b) =>
      b?.matches(
        'form.csms-chat-composer-frame > .csms-chat-composer-frame__action:first-child > button.csms-chat-composer-action--base[type=button]',
      ),
// #messages
    safeArea(el) {
      const footer=el.matches('textarea.csms-chat-controls-base-input-message__field') &&
        el.closest('form.csms-chat-composer-frame');
      return footer && {footer};
    },
    messages() {
      const selector =
        '.csms-chat-messages .csms-chat-message-item .csms-chat-bubble-simple__content > .csms-chat-message-content-text > .csms-chat-message-content-text__message';
      return {
        draftRoute: /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?messages\/[^/]+\/?$/i,
        sender: (el) => (el.closest('.csms-chat-message-item--out') ? '我' : '对方'),
        isMessageText: (el) =>
          el.matches(selector) && !own(el) && !!original(el) && !!el.getClientRects().length,
        readMessages: () =>
          new Set(
            [...document.querySelectorAll(selector)].filter((el) => nearScreen(el) && isMessageText(el)),
          ),
      };
    },
// #endmessages
  };
}
