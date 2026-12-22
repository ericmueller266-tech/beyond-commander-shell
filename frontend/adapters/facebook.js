function facebook() {
  return {
    enterOnly: false,
    trustedWrite: true,
    popup: true,
    active: () => location.pathname.startsWith('/messages/'),
// #messages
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
