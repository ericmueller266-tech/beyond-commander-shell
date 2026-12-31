  function editors() {
    if (!active()) return [];
    if (btSite.editors) return btSite.editors({ visible, owned, fields });
    return fields().filter((el) => {
      if (
        el.disabled ||
        el.readOnly ||
        el.parentElement?.closest(editSelector) ||
        owned(el) ||
        !visible(el) ||
        nonChat(el) ||
        contactControl(el)
      )
        return false;
      const description=hint(el);
      if (
        el.matches('input') &&
        !/message|caption|消息|訊息|说明|說明/i.test(description) &&
        !el.closest('[data-testid*="caption"],[data-testid*="compose"]')
      )
        return false;
      if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]'))
        return false;
      if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(description))
        return false;
      // Do not include profile fields, file inputs, filename labels or page navigation.
      return (
        !!el.closest(scopeSelector + ',footer,[data-testid*="compose"]') ||
        /message|caption|消息|訊息|说明|說明/i.test(description) ||
        (extraSite &&
          (/chat|text|聊天|短信/i.test(description) ||
            !!el.closest(
              'gv-message-entry,[class*="composer" i],[class*="message-input" i],[class*="chat-input" i]',
            ))) ||
        btSite.acceptsComposer?.(el)
      );
    });
  }
  function editorAt(target) {
    const el = node(target)?.closest(editSelector);
    return el && editors().includes(el) ? el : null;
  }
