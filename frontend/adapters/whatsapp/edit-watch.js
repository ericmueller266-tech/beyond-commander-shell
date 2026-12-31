        // An unfocused portal may open and close without a pointer or key event.
        coverChanged(records){
          const touched=n=>n.nodeType===1 && (n.matches(coverSelector) || n.querySelector(coverSelector));
          return records.some(r=>r.type==='childList' &&
            !r.target.closest?.('[data-tr-owned],.message-in,.message-out,[data-message-id]') &&
            ([...r.addedNodes].some(touched) || [...r.removedNodes].some(touched)));
        },
        watchEdit(input){
          const dialog=editDialog(input);
          if(!dialog)return null;
          // A portal without a chat ID stays "pending" across navigation.
          // Bind pending work to the underlying chat and original message.
          const main=document.querySelector('#main'),thread=main && waStamp(main);
          const original=()=>dialog.querySelector('.message-out,[data-testid="msg-container"]') || editRowSource(dialog);
          const bubble=original();
          // A clock update or a newly rendered translation does not change the original.
          const key=()=>editPreviewKey(dialog,bubble,'[data-tr-owned],[data-testid="msg-meta"],[data-testid="message-time"],time,svg');
          const before=key();
          return ()=>dialog===editDialog(input) && main===document.querySelector('#main') &&
            (!main || thread===waStamp(main)) && bubble===original() && before===key();
        },
        picking: (el) =>
          !!el &&
          [
            ...document.querySelectorAll(
              '[data-testid="emoji-picker"],[data-testid="emoji-panel"],[data-testid="emoji-picker-panel"],[data-testid="expression-picker"],[data-testid="emoji-picker-container"],[role="dialog"] [data-emoji],footer [aria-expanded="true"],[data-emoji-index="0"],footer [data-icon="keyboard"]',
            ),
          ].some((n) => visible(n) && !(n.hasAttribute('data-emoji') && n.closest('.message-out,[contenteditable]') && editDialog(n))),
        threadKey(node) {
          let id = '';
          const receive = (e) => {
            if (typeof e.detail === 'string') id = e.detail;
          };
          document.addEventListener('bt-wa-typing-id', receive);
          try {
            document.dispatchEvent(new CustomEvent('bt-wa-typing-query'));
          } finally {
            document.removeEventListener('bt-wa-typing-id', receive);
          }
          if (id) return 'wa:' + id;
          return stamp(node);
        },
