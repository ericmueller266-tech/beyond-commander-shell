  // Only the synthetic click on the active option may pass the unknown-button guard.
  let selection;
  const selecting = () => selection && choosingMention(selection.key) === selection.option &&
    !composerAdapter.sendButton(selection.option) && !unknownSend(selection.option);
  document.addEventListener('bt-final-mention', e => {
    if (selection?.option === e.target && selection.click.currentTarget === window &&
        selection.click.eventPhase === Event.CAPTURING_PHASE && selecting()) e.preventDefault();
  }, true);
  function finishButton(e, button) {
    // Desktop has no MAIN listener. A final-event handler can still change Quill.
    if (btSite.desktop && (button.dispatchEvent(new Event('bt-final-'+e.type, {bubbles:true,cancelable:true})) ||
        !machine.finalModel(e.type,button,e))) {
      stop(e);
      cancel('编辑器草稿不一致，未发送');
    }
    return true;
  }
