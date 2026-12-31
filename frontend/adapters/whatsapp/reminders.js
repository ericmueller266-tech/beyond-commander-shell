      function waHeaderLabel() {
        const n = document.querySelector(
          '#main header [data-testid="conversation-info-header-chat-title"],#main header [data-testid="conversation-info-header-chat-title"] span,#main header span[title],#main header [role="heading"],#main header span[dir="auto"]',
        );
        return clean(n?.title || n?.textContent || '');
      }
      const waKnownNames = new Map();
      const threadElement = host => host?.querySelector('[data-id^="true_"],[data-id^="false_"]');
      function waStamp(el) {
        let id = '';
        const receive = (e) => {
          if (/^\d+(?:-\d+)?@(c\.us|lid|g\.us)$/.test(e.detail)) id = e.detail;
        };
        document.addEventListener('bt-wa-typing-id', receive);
        try {
          document.dispatchEvent(new CustomEvent('bt-wa-typing-query'));
        } finally {
          document.removeEventListener('bt-wa-typing-id', receive);
        }
        const label = waHeaderLabel();
        const dialog = el.closest('[role=dialog]');
        // A detached preview keeps its own editor when the underlying chat
        // changes. Track the chat ID even when both headers have the same name.
        const host =
          el.closest('#main') ||
          ((dialog || captionArea(el)) && document.querySelectorAll('#main').length === 1 && document.querySelector('#main'));
        const raw = threadElement(host)?.dataset.id;
        const wid = raw?.match(/^(?:true|false)_(\d+(?:-\d+)?@(?:c\.us|lid|g\.us))_/);
        if (!id && wid) id = wid[1];
        if (dialog && !el.closest('#main')) {
          const recipient = dialog.dataset.chatId || dialog.dataset.conversationId;
          if (!id || recipient !== id) return 'wa:pending';
        }
        if (id) {
          if (label) waKnownNames.set(label, true);
          return JSON.stringify([location.origin, 'thread', id]);
        }
        // A temporary empty header or missing thread id is not a new English conversation.
        if (waKnownNames.has(label) || (!label && waKnownNames.size)) return 'wa:pending';
        return JSON.stringify([location.origin, label]);
      }
      function waReminderRows(key, name) {
        const rows = [...document.querySelectorAll('#pane-side [role="row"],#pane-side [role="listitem"]')];
        const matches = rows.filter((row) =>
          [row, ...row.querySelectorAll('[data-id],[data-chat-id]')].some(
            (x) => key.startsWith('wa:') && [x.dataset.id, x.dataset.chatId].includes(key.slice(3)),
          ),
        );
        if (matches.length) return matches;
        if (!name || name === '当前会话') return [];
        return rows.filter((row) => {
          const label = row.querySelector('span[title],[role="heading"],span[dir="auto"]');
          return clean(label?.title || label?.textContent || '') === name;
        });
      }
