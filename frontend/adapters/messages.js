// Adapter hooks can narrow the shared scan or supply a complete reader.
// Returning undefined from a reader leaves the generic text fallback intact.
function defaultContactKey(el) {
  const id = threadIdFor(el);
  if (id) return JSON.stringify([location.origin, 'thread', id]);
  const header = conversationHeader(el);
  const title =
    header?.querySelector('[title],h1,h2,[role=heading]')?.getAttribute('title') ||
    header?.querySelector('h1,h2,[role=heading]')?.textContent ||
    '';
  return JSON.stringify([location.href, clean(title)]);
}
function conversationHeader(el) {
  return (el?.closest('#main,[role="main"]') || document).querySelector('header');
}
function threadElement(el) {
  return el?.closest('[data-conversation-id],[data-thread-id],[data-chat-id]');
}
function threadIdFor(el) {
  const thread = threadElement(el);
  return (
    thread?.getAttribute('data-conversation-id') ||
    thread?.getAttribute('data-thread-id') ||
    thread?.getAttribute('data-chat-id')
  );
}
function messageAdapter(site) {
  const rules = site.messages();
  // 路由可能先于复用的会话节点切换。地址里的收件人和 DOM 编号一致时沿用原键，
  // 冲突时同时绑定两个编号，避免另一人的草稿和中文发送偏好随旧节点恢复。
  function sessionKey(el, mark) {
    if (!rules.draftAddress && !rules.draftRoute) return mark;
    const thread=threadIdFor(el);
    if (!thread) return mark;
    if (rules.draftAddress) {
      const address=rules.draftAddress(true);
      return address ? JSON.stringify([mark,address]) : mark;
    }
    if (!rules.draftRoute.test(location.pathname)) return mark;
    // All registered draftRoute patterns end in the recipient segment.
    const id=location.pathname.replace(/\/$/,'').split('/').pop();
    return id===thread ? mark : JSON.stringify([mark,id]);
  }
  const picker = ['[data-testid*="emoji-picker" i]','[role=dialog][aria-label*="emoji" i]',
    '[role=dialog][aria-label*="表情"]','emoji-picker','[class*="emoji-picker" i]',
    '[class*="EmojiPicker"]',site.emojiPicker].filter(Boolean).join(',');
  return {
    ...rules,
    sessionKey,
    picking: rules.picking || ((el, target) => {
      if(!el)return false;
      if(!target)return [...document.querySelectorAll(picker)].some(n=>n.getClientRects().length &&
        !n.closest('[aria-hidden=true],[hidden],[inert]') && getComputedStyle(n).visibility==='visible');
      if(target.closest('[data-message-id],[role=log],[contenteditable],input,textarea,[data-sticker-id],[data-gif-id]'))return false;
      if(target.closest(picker))return true;
      const item=target.closest('button,[role=button],[role=option],[role=gridcell],[data-emoji]');
      const glyph=item && (item.dataset.emoji || item.querySelector('img[alt]')?.alt || item.textContent.trim());
      return !!glyph && emojiOnlyEdit('',glyph);
    }),
    threadElement: rules.threadElement || threadElement,
    watchEdit: rules.watchEdit || site.watchEdit,
    // A site may reuse its editor and button when only the recipient changes.
    // Keep the explicit thread and recognised route, never the display name.
    sendRecipient(el) {
      if (rules.sendAddress) return rules.sendAddress();
      if (rules.getContactKey) return this.draftKey(el, rules.getContactKey(el));
      const id = threadIdFor(el);
      const address = rules.draftAddress?.(!!id) ??
        (rules.draftRoute?.test(location.pathname) ? location.pathname : null);
      return JSON.stringify([id, address]);
    },
    // A display name can be shared by several chats. Never use it to restore text.
    draftKey(el, mark) {
      if (!el || !mark || site.pendingThread?.(mark)) return null;
      if (rules.draftKey) return rules.draftKey(mark);
      if (rules.hasThread) return rules.hasThread() ? mark : null;
      if (threadIdFor(el)) return sessionKey(el, mark);
      if (rules.draftAddress) return rules.draftAddress();
      return rules.draftRoute?.test(location.pathname) ? location.pathname : null;
    },
    // 同名联系人可以共用地址和编辑器。节点身份仅约束在途操作，不写入持久化的会话键。
    fallbackHeader: el => rules.getContactKey || threadIdFor(el) ? null : conversationHeader(el),
    getContactKey: (el) => (el && rules.getContactKey ? rules.getContactKey(el) : defaultContactKey(el)),
    readMessages: rules.readMessages || scanMessages,
    pane: rules.pane || ((el) => el?.closest('main,[role="main"],.conversation,#conversation-scene')),
    rows: rules.rows || '[data-message-id],gv-text-message-item,li.conversation-message',
    composerSelector:
      rules.composerSelector ||
      'gv-message-entry textarea, [data-testid="conversation-compose-box-input"], [data-testid="message-input"], [data-lexical-editor="true"][role="textbox"], textarea[placeholder]',
  };
}
const messageRules = messageAdapter(btSite);
const EXTRA = !!btSite.extra || !!btSite.desktop;
const EXTRA_ROW =
  'gv-message-item,gv-text-message-item,[role="row"],[role="listitem"],li,[class*="message" i],[class*="bubble" i]';
const EXTRA_TEXT =
  'gv-message-list gv-message-item .message-row .subject-content-container.bubble,gv-text-message-item .text,gv-message-item .message-text,gv-text-message-item [class*="caption" i],gv-message-item [class*="caption" i],gv-message-item figcaption,gv-text-message-item figcaption,gv-text-message-item .content,gv-message-item .content,[class*="message-text" i],[class*="messageText" i],[class*="bubble" i] p,[class*="bubble" i] span[dir="auto"],li span[dir="auto"],[role="listitem"] span[dir="auto"],[role="row"] span[dir="auto"],li.conversation-message .text';
function isMessageText(el, keep = false) {
  if (messageRules.isMessageText) return messageRules.isMessageText(el, keep);
  if (!el || own(el) || !el.isConnected) return false;
  if (el.closest('[data-tr-owned], #ct-ui, #ct-reverse, #ct-settings')) return false;
  const classified = messageRules.classify?.(el);
  if (classified !== undefined) return classified;
  const buttonBubble = messageRules.allowButton?.(el);
  const blocker = el.closest(
    '[contenteditable]:not([contenteditable="false"]), textarea, input, header, footer, ' +
      (buttonBubble ? '' : 'button, [role="button"], ') +
      '#conversationList, .sidebar, [data-testid="chat-list"]',
  );
  if (blocker && !messageRules.allowBlocker?.(blocker)) return false;
  const inGeneric = !!genericListEl?.isConnected && genericListEl.contains(el);
  if (messageRules.accepts && !messageRules.accepts(el, keep, inGeneric)) return false;
  const whole = messageRules.whole?.(el);
  if (EXTRA) {
    // Only the message column above the open composer; never the conversation list.
    if (!(el.closest(EXTRA_ROW) || inGeneric)) return false;
    if (messageRules.acceptsRow && !messageRules.acceptsRow(el)) return false;
    if (!keep && !messageRules.skipBounds?.(el)) {
      const ed = extraComposerBox(),
        r = el.getBoundingClientRect();
      if (!ed || r.bottom > ed.top + 4 || r.right < ed.left - 8) return false;
      if (r.left > ed.right + 80) {
// #target web desktop
        if (!messageRules.outsideComposer?.(el)) return false;
// #endtarget
// #target compat
        return false;
// #endtarget
      }
    }
    if (
      !messageRules.merged &&
      !whole &&
      $$(EXTRA_TEXT, el).some((child) => child !== el && !own(child) && original(child))
    )
      return false;
  }

  const txt = original(el);
  // 屏蔽短标签时保留自己发出的单字汉字警示，不扩展普通翻译范围。
  if (!txt || (txt.length < 2 && (!warnOutgoingHan(txt) || isIncoming(el)))) return false;
  if (UI_LABEL.test(txt)) return false;
  // 时间戳：有“时:分”，去掉月份 / 星期 / today / at / AM / PM 之后没有别的单词（如 “Nov 10, 10:12 PM”“Today, 9:41”）
  if (
    txt.length <= 32 &&
    /\d{1,2}:\d{2}/.test(txt) &&
    !/[A-Za-z\u3400-\u9fff]{4,}/.test(
      txt.replace(
        /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|yesterday|at|am|pm)\b/gi,
        '',
      ),
    )
  )
    return false;
  if (
    /^(?:[A-Z][a-z]{2,8},?\s+)?(?:[A-Z][a-z]{2,8}\s+\d{1,2}(?:,\s*\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?:,?\s*(?:at\s+)?\d{1,2}:\d{2}\s*(?:AM|PM)?)?$/i.test(
      txt,
    )
  )
    return false; // 日期分隔：Mon, Nov 9 at 3:14 PM
  if (
    /^(Use WhatsApp on your phone|Messages and calls are|end-to-end encrypted|\d{1,2}:\d{2}\s*(AM|PM)?)$/i.test(
      txt,
    )
  )
    return false;
  if (/^\d{1,2}:\d{2}/.test(txt) && txt.length < 15) return false;

  if (
    !messageRules.skipNested?.(el) &&
    !whole &&
    $$('.msg-text, span.selectable-text, div[dir="auto"]', el).some((child) => !own(child) && original(child))
  )
    return false;

  return /[\p{L}\p{N}]/u.test(txt);
}
const messageSelector = '.msg-text, span.selectable-text, div[dir="auto"], .message-text, .msg-body' +
  (messageRules.extraSelector || '') + (EXTRA ? ',' + EXTRA_TEXT : '');
// Scrolling does not change selector membership. Keep no message text,
// visibility, warning decisions or sender identity in this index.
let messageGroups, messageChanges;
function invalidateGroups(changes) {
  // None of the indexed selectors test text or :empty. Replacing the text of
  // an existing row changes its live body but not the set of matching nodes.
  if (!messageGroups) return;
  const element = n => n.nodeType === 1;
  for (const m of changes) {
    if (m.type !== 'childList' || Array.prototype.some.call(m.addedNodes, element) ||
        Array.prototype.some.call(m.removedNodes, element)) {
      messageGroups = null;
      return;
    }
  }
}
function messageElements(root) {
  // Only static selectors with a complete list of attribute dependencies can opt in.
  if ((messageRules.extraSelector && !messageRules.selectorAttributes) ||
      typeof MutationObserver !== 'function' || root.getRootNode()!==document)
    return $$(messageSelector,root);
  if (!messageChanges) {
    messageChanges = new MutationObserver(invalidateGroups);
    // An ancestor outside the scan root can also qualify a descendant.
    const attributeFilter = ['class','role','dir',...(messageRules.selectorAttributes || [])];
    messageChanges.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter});
  }
  // A virtual list may be recycled synchronously before the callback.
  invalidateGroups(messageChanges.takeRecords());
  messageGroups ??= new WeakMap();
  let elements=messageGroups.get(root);
  if (!elements) {
    elements=root.querySelectorAll(messageSelector);
    messageGroups.set(root,elements);
  }
  return elements;
}
// A warning needs Han text. Only adapters whose custom readers stay inside
// the row may use this negative result, never for translating or sending.
const warningSources = new WeakMap();
function mayNeedWarning(list) {
  if (typeof MutationObserver !== 'function' || list.childElementCount < 100) return true;
  const existing = warningSources.get(list);
  if (existing) {
    if (!existing.observer.takeRecords().length) return existing.possible;
    existing.observer.disconnect();
    warningSources.delete(list);
  }
  // Emoji alt text and slotted content need the real reader. Fragments of
  // astral Han can also be joined by the reader after it skips a hidden node.
  const possible = !!list.querySelector('img[alt],slot') || /[\p{Script=Han}\uD800-\uDFFF]/u.test(list.textContent);
  const observer = new MutationObserver(() => {
    observer.disconnect();
    warningSources.delete(list);
  });
  observer.observe(list,{subtree:true,childList:true,characterData:true,attributeFilter:['alt']});
  warningSources.set(list,{observer,possible});
  return possible;
}
function scanMessages(warningsOnly = false) {
  const result = new Set();
  messageRules.seed?.(result);
  const roots = [
    ...new Set(
      [
        document.querySelector('#main'),
        document.querySelector('.conversation'),
        document.getElementById('conversation-scene'),
        ...$$('[role="main"], main'),
      ].filter(Boolean),
    ),
  ];
  if (messageRules.roots) roots.push(...messageRules.roots());
  if (messageRules.list) {
    const list = document.querySelector(messageRules.list);
    if (list) roots.push(list);
  }
  for (const root of roots.length ? roots : [document]) {
    for (const el of messageElements(root)) {
      if (nearScreen(el) && isMessageText(el)) result.add(el);
    }
  }
  const checkRows = warningsOnly && messageRules.localWarningText ? mayNeedWarning : null;
  messageRules.collect?.(result,checkRows);
  if (!result.size && (messageRules.fallback || EXTRA)) {
    const list = genericList();
    // A custom reader may obtain text outside the list. In that case DOM
    // text alone cannot prove the absence of an outgoing warning.
    if (list && (!checkRows || checkRows(list))) for (const el of genericTexts(list, false, warningsOnly && !messageRules.readText))
      if (nearScreen(el) && isMessageText(el)) result.add(el);
  }
  messageRules.finish?.(result);
  return outermostMessages(result);
}
