function telegram() {
  const active = () => /^\/(a|k)\//.test(location.pathname);
  const webA = () => location.pathname.startsWith('/a/');
  const scope = () => webA() ? '#MiddleColumn .Composer' : '.chat.active .chat-input-main';
  const composer = () => scope() + (webA() ? ' [data-testid="message-input"]' :
    ' .input-message-input[data-chat-input-editor="tiptap"]') + '[role="textbox"][contenteditable="true"]';
  const thread = () => /^#(?:-?\d+|@[\w]+)(?:$|[/?_&])/.test(location.hash) ? location.href : '';
  return {
    active,
    enterOnly: false,
    // ProseMirror may paste at the old cursor before it observes a DOM selection change.
    trustedWrite: true,
    requireModel: true,
    recheckDraft: true,
    editors: ({visible, owned}) => [...document.querySelectorAll(composer())]
      .filter(el => !owned(el) && visible(el)),
    isSend: b => b.matches(scope() + (webA() ?
      ' button.main-button.send[data-testid="composer-main-button"]' :
      ' .btn-send-container button.btn-send.send')),
    chatPage: target => active() && !!target?.closest?.(scope()),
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
