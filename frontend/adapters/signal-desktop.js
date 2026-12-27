function signalDesktop() {
  // GIF dialogs also mount CompositionInput. Their Quill must never borrow
  // the chat's Enter binding, draft or send button.
  const captionArea = el=>globalThis.__sdGate.captions().includes(el) ?
    el.closest('[role=dialog],[aria-modal=true],dialog,.module-Modal,[class*=SendMedia],[class*=AddCaption]') : null;
  const stagedRail = el=>el.closest('.CompositionArea')?.querySelector('.CompositionArea__attachment-list .module-attachments__rail');
  // The modal picker temporarily hides its owner from assistive technology.
  // Keep the same mounted conversation and draft until the picker closes.
  function pickerCovers(el){
    if(!el?.isConnected || !el.matches(globalThis.__sdGate.field) ||
        !el.getClientRects().length || el.closest('[hidden]'))return false;
    return [...document.querySelectorAll('.FunPopover__Dialog .FunPanel')]
      .some(p=>p.getClientRects().length && globalThis.__sdGate.pickerEditor?.(p)===el);
  }
  return {
    enterOnly: true,
    desktop: true,
    emojiPicker: '.FunPopover,.FunPanel,[data-fun-overlay],.FunPanelEmojis__CellPopoverDialog',
    pickedEmoji(target,el){
      const item=globalThis.__sdGate.pickerItem?.(target);
      if(item?.editor===el)return item?.emoji;
    },
    pickerOrigin(target,el){
      // Radix restores the trigger after Signal has already focused Quill.
      // Only that specific button may transfer focus back to this draft.
      const popup=target.closest?.('.FunPopover[role=dialog][aria-labelledby]');
      if(!popup || !el || globalThis.__sdGate.pickerEditor?.(target)!==el)return;
      const trigger=document.getElementById(popup.getAttribute('aria-labelledby'));
      const owner=trigger?.closest('.CompositionArea,.CompositionTextArea');
      if(owner?.contains(el))return {trigger,popup};
    },
    pickerCovers,
    recheckDraft: true,
    chatRoot: button => button.closest('.ConversationPanel,.module-conversation-panel'),
    secondary: {
      edit(n) {
        const area = n.closest('.CompositionArea');
        return area?.querySelector('.CompositionArea__button-edit') ? area : null;
      },
      save: b => !!b.closest('.CompositionArea__button-edit'),
      reference: area => area.querySelector('.module-quote,[data-message-id]'),
    },
    captionArea,
    watchCaption(el){
      const rail=stagedRail(el);
      if(!rail)return watchPreviewMedia(el,captionArea);
      // The chat editor stays mounted when an attachment is replaced.
      // Bind both thumbnails and their sources, including button-wrapped images.
      const media=()=>[...rail.querySelectorAll('.module-staged-attachment,img,video,source,[data-attachment-id]')];
      const key=n=>JSON.stringify([n.getAttribute('src'),n.dataset.attachmentId]);
      const before=media(),keys=before.map(key);
      return ()=>{
        const now=media();
        return stagedRail(el)===rail && before.length>0 && before.length===now.length &&
          now.every((n,i)=>n===before[i] && key(n)===keys[i]);
      };
    },
    threadRevision: () => globalThis.__sdGate.threadRevision,
    editors: ({ visible }) =>
      [...new Set([...document.querySelectorAll(globalThis.__sdGate.field)]
        .filter(visible)
        .concat(globalThis.__sdGate.captions()))],
    contactControl: (target) => globalThis.__sdGate.approved({ target }),
    isEnterOnly(el, composerAdapter, overlayFocused) {
      if (
        !el.matches(globalThis.__sdGate.field) ||
        el.closest('[role=dialog],dialog,.module-Modal') ||
        (!overlayFocused && document.activeElement !== el) ||
        composerAdapter.buttonFor(el)
      )
        return false;
      const area = el.closest('.CompositionArea') || el.closest('[data-testid="CompositionInput"]');
      return (
        !!area && !area.querySelector('.CompositionArea__button-edit,.CompositionArea__button-send') &&
        ![...area.querySelectorAll('button,[role=button],input[type=submit]')].some(
          (b) =>
            composerAdapter.sendButton(b) ||
            /send|发送|傳送|送信|enviar/i.test(
              [b.ariaLabel, b.title, b.className, b.dataset.testid, b.textContent].join(' '),
            ),
        )
      );
    },
    stagedImages(el) {
      const area = el.closest('.CompositionArea');
      if (!area || area.querySelector('.module-quote,textarea,input:not([type=file]),[class*="Caption"],video,audio') ||
          area.querySelectorAll('[contenteditable]:not([contenteditable=false])').length !== 1 ||
          [...document.querySelectorAll('[role=dialog],dialog[open],.module-Modal')].some(n=>n.getClientRects().length)) return null;
      const rail = area.querySelector('.CompositionArea__attachment-list .module-attachments__rail');
      if (!rail?.getClientRects().length) return null;
      const images = [...rail.querySelectorAll('.module-attachments--editable .module-staged-attachment img')];
      return images.length && images.length === rail.querySelectorAll('.module-staged-attachment').length &&
        images.every(node => node.complete && node.naturalWidth && node.getClientRects().length) ? images : null;
    },
    manualText: (el) =>
      el.matches(globalThis.__sdGate.field) &&
      !el.closest('.CompositionArea')?.querySelector('.module-quote,[class*="Attachment"]'),
    approved: (e) => globalThis.__sdGate.approved(e),
    nativeInput: (e) =>
      e.isTrusted &&
      e.target.closest?.(globalThis.__sdGate.field) &&
      ((e.type === 'beforeinput' &&
        /^(insertText|insertCompositionText|insertFromPaste|delete)/.test(e.inputType)) ||
        e.type === 'paste'),
// #messages
    safeArea(el) {
      const preview=captionArea(el);
      if(preview)return {footer:preview,caption:true,focusRoot:preview};
      if(el.matches(globalThis.__sdGate.field)){
        const footer=el.closest('.CompositionArea') || el.closest('[data-testid="CompositionInput"]');
        return footer && {footer,staged:!!stagedRail(el)};
      }
      return null;
    },
    messages() {
      function signalConversationVisible() {
        const visibleNode = (n) =>
          !!n.getClientRects().length &&
          getComputedStyle(n).visibility === 'visible' &&
          !n.closest('[aria-hidden="true"],[hidden]');
        if (
          [
            ...document.querySelectorAll(
              globalThis.__sdGate.field + ',.module-ConversationHeader__header__info__title',
            ),
          ].some(n=>visibleNode(n) || pickerCovers(n))
        )
          return true;
        return (
          !!globalThis.__sdGate.thread() &&
          [...document.querySelectorAll('.module-message__text')].some(visibleNode)
        );
      }
      return {
        conversationVisible: signalConversationVisible,
        observeConversation() {
          const sends = new WeakMap();
          setInterval(() => {
            if (document.hidden) return;
            const thread = globalThis.__sdGate.thread();
            if (!thread) return;
            for (const node of document.querySelectorAll(
              '.module-message--outgoing .module-message__metadata__status-icon--sending',
            )) {
              const state = sends.get(node),
                now = Date.now();
              if (!state || state.thread !== thread || now - state.last > 15000) {
                sends.set(node, { thread, start: now, last: now });
                continue;
              }
              state.last = now;
              if (!state.warned && now - state.start >= 45000) {
                state.warned = true;
                notify(
                  navigator.onLine
                    ? 'Signal 仍在发送。请检查网络、手机端消息和已关联设备，避免重复发送。'
                    : '网络已断开，请恢复连接后核对发送状态，避免重复发送。',
                );
              }
            }
          }, 5000);
          let wasChat,
            queued = false;
          const checkChat = () => {
            queued = false;
            const isChat = signalConversationVisible();
            if (isChat === wasChat) return;
            wasChat = isChat;
            if (!isChat) {
              if (crmOpen()) crmCommand('close');
              globalThis.closeBeyondMediaDraft?.();
              for (const id of ['bt-more-tools', 'bt-rail-menu']) {
                const el = document.getElementById(id);
                if (el) {
                  el.hidden = true;
                  el.style.setProperty('display', 'none', 'important');
                }
              }
            }
            applyBar();
          };
          const queueChat = (changes) => {
            if (queued || document.hidden) return;
            if (
              Array.isArray(changes) &&
              changes.every((m) =>
                m.target.closest?.('#ct-ui,[data-tr-owned],.ql-editor,.module-message__text'),
              )
            )
              return;
            queued = true;
            setTimeout(checkChat, 80);
          };
          document.addEventListener('visibilitychange', queueChat);
          new MutationObserver(queueChat).observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['hidden', 'aria-hidden', 'class'],
          });
          window.addEventListener('resize', queueChat);
          queueChat();
        },
        reminderRows: (key) =>
          [
            ...document.querySelectorAll('.module-conversation-list__item--contact-or-conversation[data-id]'),
          ].filter((n) => 'signal:' + n.dataset.id === key),
        clickReminder(nodes) {
          nodes[0].click();
          return true;
        },
        hasThread: () => !!globalThis.__sdGate.thread(),
        threadElement: () => document.querySelector('.module-conversation-list__item--contact-or-conversation--is-selected'),
        legacyKey: () => ['signalDesktop', globalThis.__sdGate.thread(), globalThis.__sdGate.label()],
        getContactKey: () => JSON.stringify(['signalDesktop', globalThis.__sdGate.thread()]),
        sender(el) {
          if (el.closest('.module-message__text--outgoing,.module-message--outgoing')) return '我';
          if (el.closest('.module-message__text--incoming,.module-message--incoming')) return '对方';
        },
        readText(el) {
          if (el.matches('.module-message__text')) {
            if (el.closest('.module-message__alt-accessibility-tree')) return '';
            const clone = el.cloneNode(true);
            clone
              .querySelectorAll('[data-tr-owned],button,time,[class*="metadata"],[class*="timestamp"]')
              .forEach((n) => n.remove());
            return clean(clone.textContent);
          }
        },
        appendInside: (el) => el.matches('.module-message__text'),
        isMessageText: (el) =>
          el.matches(
            '.module-message__text:not(.module-message__text--error):not(.module-message__text--delete-for-everyone)',
          ) &&
          !el.closest('.module-message__alt-accessibility-tree') &&
          !!original(el) &&
          !!el.getClientRects().length,
        readMessages: () =>
          new Set(
            [...document.querySelectorAll('.module-message__text')].filter(
              (n) => nearScreen(n) && isMessageText(n),
            ),
          ),
      };
    },
// #endmessages
  };
}
