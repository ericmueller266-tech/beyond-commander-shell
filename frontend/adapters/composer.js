function createBTComposerAdapter(messages) {
// #include adapters/composer/candidates.js
// #include adapters/composer/editors.js
// #include adapters/composer/controls.js
// #include adapters/composer/media.js
// #include adapters/composer/buttons.js
// #include adapters/composer/route.js
// #include adapters/composer/action.js
// #include adapters/composer/visibility.js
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
