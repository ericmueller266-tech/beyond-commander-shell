function telegram() {
  const active = () => /^\/(a|k)\//.test(location.pathname);
  const webA = () => location.pathname.startsWith('/a/');
  const scope = () => webA() ? '#MiddleColumn .Composer' : '.chat.active .chat-input-main';
  const composer = () => scope() + (webA() ? ' [data-testid="message-input"]' :
    ' .input-message-input[data-chat-input-editor="tiptap"]') + '[role="textbox"][contenteditable="true"]';
  const peer = () => /^#(?:-?\d+|@[\w]+)(?=$|[/?_&])/.exec(location.hash)?.[0] || '';
  const thread = () => peer() ? location.href : '';
  const caption = () => webA() ? '#caption-input-text [data-testid="caption-input"][contenteditable=true]' :
    '.simple-message-input-container .input-message-input.simple-message-input-input[contenteditable=true]';
  const preview = () => webA() ? '.Modal,[role=dialog]' : '.popup-send-photo.popup-new-media';
  const sendMedia = b => b.matches(webA() ? 'button[data-testid="attachment-send"]' :
    '.simple-message-input-container button.simple-message-input-confirm');
  const save = () => webA() ? 'button.main-button.edit[data-testid="composer-main-button"]' :
    '.btn-send-container button.btn-send.edit';
  function captionArea(n) {
    const root = n.closest(preview());
    return root && root.querySelector(caption()) ? root : null;
  }
  return {
    active,
    emojiPicker: '.SymbolMenu,.emoji-dropdown,.emoji-tabs',
    enterOnly: false,
    // ProseMirror may paste at the old cursor before it observes a DOM selection change.
    trustedWrite: true,
    // ProseMirror tracks its own selection. A DOM-only selection can append
    // the revision at the previous caret instead of replacing the old text.
    syncSelection: el=>el.matches(composer()) && el.classList.contains('ProseMirror'),
    requireModel: true,
    recheckDraft: true,
    secondary: {
      caption: captionArea,
      send: sendMedia,
      edit(n) {
        const root = n.closest(scope());
        return root?.querySelector(save()) ? root : null;
      },
      save: b => b.matches(save()),
      reference: root => root.querySelector(webA() ? '.EmbeddedMessage' : '.reply-wrapper'),
    },
    editors: ({visible, owned, fields}) => {
      // A/K navigation and preview ownership must be checked on each read.
      const main=composer(), media=caption();
      return fields().filter(el => (el.matches(main) || el.matches(media) && captionArea(el)) &&
        !owned(el) && visible(el));
    },
    isSend: b => !!captionArea(b) && sendMedia(b) || b.matches(scope()+' '+save()) ||
      b.matches(scope() + (webA() ?
      ' button.main-button.send[data-testid="composer-main-button"]' :
      ' .btn-send-container button.btn-send.send')),
    chatPage: target => active() && !!target?.closest?.(scope()+','+preview()),
    threadRevision: () => {
      const header = document.querySelector(webA() ? '#MiddleColumn [data-testid="chat-header-info"] .title' :
        '.chat.active .topbar .user-title');
      const reply = document.querySelector(scope() + (webA() ? ' .EmbeddedMessage' : ' .reply-wrapper'));
      return JSON.stringify([thread(), header?.textContent, reply?.textContent]);
    },
// #messages
    safeArea(el) {
      const footer=el.matches(composer()) &&
        el.closest(scope());
      return footer && {footer};
    },
    messages() {
      const selector = webA() ? '#MiddleColumn .Message[data-message-id] .text-content' :
        '.chat.active .bubble[data-mid][data-peer-id] .message.spoilers-container';
      return {
        composerSelector: composer(),
        hasThread: () => !!thread(),
        sendAddress: peer,
        getContactKey: () => JSON.stringify([location.origin, 'thread', thread()]),
        sender: el => el.closest('.Message.own,.bubble.is-out') ? '我' : '对方',
        readText(el) {
          const copy = el.cloneNode(true);
          copy.querySelectorAll('[data-tr-owned],.MessageMeta,.time,.reactions,.reply,.EmbeddedMessage').forEach(n => n.remove());
          copy.querySelectorAll('br').forEach(n => n.replaceWith('\n'));
          copy.querySelectorAll('img.emoji[alt]').forEach(n => n.replaceWith(n.alt));
          return clean(copy.textContent);
        },
        isMessageText: el => el.matches(selector) && !own(el) && !!original(el) && !!el.getClientRects().length,
        readMessages: () => new Set([...document.querySelectorAll(selector)].filter(el => nearScreen(el) && isMessageText(el))),
      };
    },
// #endmessages
  };
}
