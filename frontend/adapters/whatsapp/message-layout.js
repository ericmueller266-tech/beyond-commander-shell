      function waPaintHost(el, row) {
        // A WhatsApp message may have many transparent wrappers and a square tail corner.
        const message = el.closest('.message-in,.message-out') || el.closest('[data-testid="msg-container"]');
        if (!message || !message.contains(row)) return null;
        const bounds = message.getBoundingClientRect();
        let fallback = null;
        for (let n = el.parentElement; n && message.contains(n); n = n.parentElement) {
          if (!n.contains(row)) continue;
          if (n.matches('[role=log],main,#main,[role=main]') || n.querySelectorAll('.ct-row').length > 1)
            break;
          const r = n.getBoundingClientRect();
          const cs = getComputedStyle(n);
          if (!r.width || !r.height || cs.display === 'contents') continue;
          const marked = n.matches('[data-testid="msg-container"],._amk4,._amk6,[data-bt-paint]');
          const filled = (s) =>
            s.backgroundImage !== 'none' ||
            (s.backgroundColor !== 'transparent' && !/,[ ]*0[ ]*\)$/.test(s.backgroundColor));
          const painted = filled(cs) || filled(getComputedStyle(n, '::before'));
          if (painted && (marked || n !== message || paintedBubble(n))) return n;
          if (marked && !fallback) fallback = n;
          if (
            !fallback &&
            n !== message &&
            r.width < bounds.width * 0.97 &&
            n.querySelector('[data-pre-plain-text]')
          )
            fallback = n;
          if (n === message) break;
        }
        return fallback;
      }
      let groupSeen = { at: 0, group: false };
      function inGroupChat() {
        if (Date.now() - groupSeen.at < 1000) return groupSeen.group;
        let id = '';
        const take = (e) => {
          if (!id && typeof e.detail === 'string') id = e.detail;
        };
        document.addEventListener('bt-wa-active-chat', take);
        try {
          document.dispatchEvent(new Event('bt-wa-active-chat-ask'));
        } finally {
          document.removeEventListener('bt-wa-active-chat', take);
        }
        groupSeen = { at: Date.now(), group: /@g\.us(?:\||$)/.test(id) };
        return groupSeen.group;
      }
