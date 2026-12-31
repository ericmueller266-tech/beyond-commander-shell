        sender(el) {
          if (el.closest('gv-message-item .message-row.outgoing')) return '我';
          if (el.closest('gv-message-item .message-row.incoming')) return '对方';
        },
        localWarningText: true,
        readText: (el) =>
          el?.closest?.('gv-text-message-item,gv-message-item') ? clean(voiceBody(el)) : undefined,
        classify(el) {
          if (el.closest(gvBubbleSelector)) {
            if (!el.matches(gvBubbleSelector)) return false;
            const txt = gvText(el);
            return !!txt && /[\p{L}\p{N}]/u.test(txt) && !/^\d{1,2}:\d{2}(?:\s*[ap]m)?$/i.test(txt);
          }
        },
        acceptsRow(el) {
          const row = el.closest('gv-text-message-item,gv-message-item');
          const bubble = el.closest(
            'gv-message-list gv-message-item .message-row .subject-content-container.bubble',
          );
          if (bubble && bubble.querySelector('gv-annotation.content') && bubble !== el) return false;
          if (bubble === el && !bubble.querySelector('gv-annotation.content')) return false;
          if (
            !row ||
            el === row ||
            (el.closest('[class*="attachment" i]') && !el.closest('[class*="caption" i],figcaption')) ||
            el.closest(
              'time,button,[role="button"],[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,[class*="timestamp" i]',
            )
          )
            return false;
          const box = el.getBoundingClientRect();
          if (box.width <= 2 || box.height <= 2 || getComputedStyle(el).visibility === 'hidden') return false;
          // 一个消息正文仅插入一份译文，图注已由外层正文合并。
          const parentBody = el.parentElement?.closest('.content,.message-text,.text');
          if (
            parentBody &&
            row.contains(parentBody) &&
            parentBody.matches(EXTRA_TEXT) &&
            !parentBody.closest('[class*="attachment" i]')
          )
            return false;
          if (!voiceBody(el)) return false;
          if (!el.innerText?.trim()) return false;
          return true;
        },
        skipBounds: (el) => el.closest('gv-message-list gv-message-item .message-row'),
        skipNested: (el) => el.matches(EXTRA_TEXT),
        merged: true,
        seed(result) {
          for (const bubble of document.querySelectorAll(gvBubbleSelector)) {
            const r = bubble.getBoundingClientRect();
            if (
              r.bottom >= -200 &&
              r.top <= innerHeight + 200 &&
              r.right > 0 &&
              r.left < innerWidth &&
              isMessageText(bubble)
            )
              result.add(bubble);
          }
        },
        roots: () => document.querySelectorAll('gv-message-list'),
        prepareRow(row, text) {
          row.translate = false;
          row.style.minWidth = '0';
          row.style.maxWidth = '100%';
          row.style.boxSizing = 'border-box';
          text.style.whiteSpace = 'pre-wrap';
          text.style.overflowWrap = 'anywhere';
          text.dir = 'auto';
        },
        appendInside: (el) => el.matches('gv-message-list gv-message-item .subject-content-container.bubble'),
        alwaysCheck: true,
