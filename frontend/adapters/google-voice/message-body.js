      function gvRendered(el) {
        if (
          !el?.isConnected ||
          el.closest('[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,gv-thread-list,[data-tr-owned]')
        )
          return false;
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 2 &&
          rect.height > 2 &&
          getComputedStyle(el).visibility === 'visible' &&
          (!el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
        );
      }
      function gvText(bubble) {
        if (!gvRendered(bubble)) return '';
        const skip =
          '[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,[data-tr-owned],.ct-row,button,textarea,input,time,svg,mat-icon,[class*="timestamp" i],[class*="attachment" i],video,audio,gv-avatar';
        const body =
          bubble.querySelector('gv-annotation.content,gv-annotation.message-content,.message-text') || bubble;
        if (body.closest(skip)) return '';
        const out = [];
        function visit(node) {
          if (node.nodeType === 3) {
            out.push(node.nodeValue);
            return;
          }
          if (node.nodeType !== 1 || node.matches(skip)) return;
          const css = getComputedStyle(node);
          if (
            css.display === 'none' ||
            css.visibility !== 'visible' ||
            css.contentVisibility === 'hidden' ||
            css.opacity === '0'
          )
            return;
          if (node.localName === 'br') {
            out.push('\n');
            return;
          }
          if (node.localName === 'img' && node.classList.contains('emoji')) out.push(node.alt || '');
          for (const child of node.childNodes) visit(child);
          if (node !== body && css.display === 'block') out.push('\n');
        }
        for (let n = body; n && n !== bubble; n = n.parentElement) {
          const css = getComputedStyle(n);
          if (css.display === 'none' || css.visibility !== 'visible' || css.opacity === '0') return '';
        }
        visit(body);
        return out.join('').trim();
      }
      function voiceBody(el) {
        if (el.matches(gvBubbleSelector)) return gvText(el);
        const skip =
          'img,video,audio,time,button,[role="button"],[hidden],[aria-hidden="true"],.cdk-visually-hidden,.visually-hidden,.sr-only,[class*="timestamp" i],[data-tr-owned]';
        const attachment = '[class*="attachment" i]';
        const caption = '[class*="caption" i],figcaption';
        const lines = [];
        let current = '';
        function flush(force = false) {
          if (force || current.trim()) lines.push(current.trim());
          current = '';
        }
        function walk(node, inAttachment) {
          if (node.nodeType === 3) {
            if (!inAttachment) current += node.nodeValue;
            return;
          }
          if (node.nodeType !== 1 || node.matches(skip)) return;
          const css = getComputedStyle(node);
          if (
            css.display === 'none' ||
            css.visibility === 'hidden' ||
            css.visibility === 'collapse' ||
            css.contentVisibility === 'hidden'
          )
            return;
          const isCaption = node.matches(caption);
          const suppress = !isCaption && (inAttachment || node.matches(attachment));
          if (node.localName === 'br') {
            if (!suppress) flush(true);
            return;
          }
          const block =
            isCaption ||
            ['block', 'flex', 'grid', 'list-item', 'table-row', 'flow-root'].includes(css.display);
          if (block) flush();
          for (const child of node.childNodes) walk(child, suppress);
          if (block) flush();
        }
        if (el.closest(skip)) return '';
        walk(el, false);
        flush();
        return lines.join(String.fromCharCode(10)).trim();
      }
