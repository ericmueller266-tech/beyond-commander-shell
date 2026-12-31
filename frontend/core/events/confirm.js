  function confirmDraft(state, button, manual, identity) {
    const el = state.el;
    if (manual) {
      if (btSite.manualText) {
        if (!btSite.manualText(el)) {
          notify('手动确认仅支持无附件和引用的纯文字消息');
          return false;
        }
      } else {
        manualDraft = { button, snapshot: state };
        try {
          if (el.dispatchEvent(new Event('bt-review-single-body', { bubbles: true, cancelable: true }))) return;
        } finally {
          manualDraft = null;
        }
      }
      // Confirmation belongs to the private world. A page listener
      // cancelling a custom event cannot replace this user action.
      if (
        !window.confirm(
          '仅发送这一条中文原文？\n收件人：' + manualRecipient(el, identity) + '\n\n' + state.text,
        )
      )
        return;
    }
    const diff = entityDifference((manual ? translated : state)?.original, state.text);
    if (diff && !window.confirm(diff + '\n确认按当前内容发送？')) return;
    return true;
  }
