function messenger() {
  return {
    enterOnly: false,
    trustedWrite: true,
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
