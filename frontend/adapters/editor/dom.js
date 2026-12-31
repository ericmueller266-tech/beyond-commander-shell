        // Keep internal line breaks and emoji joiners. Only normalize browser
        // space substitutions and padding at the end of the draft.
        const normalize = s => s.replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ').replace(/[ \t\n]+$/,'');
        function emoji(value) {
          if (typeof value !== 'string' || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(value) ||
              /[\p{Letter}\p{Script=Han}\s]/u.test(value)) invalid();
          return value;
        }
        function dom(n) {
          if (n.nodeType === 3) return n.data;
          if (n.nodeType !== 1) return '';
          const style = getComputedStyle(n);
          if (n.hidden || style.display === 'none' || style.visibility !== 'visible' ||
              style.contentVisibility === 'hidden' || style.opacity === '0') {
            // An empty caret spacer is not a paragraph or a message. Never
            // discard hidden text, embedded images or custom editor nodes.
            if (n!==el && n.matches('span,div,br') && /^[ \t\r\n\u00a0\uFEFF\u200B]*$/.test(n.textContent) &&
                !n.querySelector(':not(br)') && !n.matches('[data-lexical-decorator],[data-slate-void]')) return null;
            invalid('hidden-node');
          }
          if (n.tagName === 'IMG') return emoji(n.alt);
          if (n.matches('object,embed,iframe,svg,canvas,video,audio,input,textarea,select,script,style')) invalid();
          if (n.matches('[data-slate-zero-width]') && /^[\uFEFF\u200B]*$/.test(n.textContent)) return '';
          if (n.tagName === 'BR') return n.parentNode.childNodes.length === 1 ? '' : '\n';
          let text = '', seen = false;
          for (const child of n.childNodes) {
            const part=dom(child);
            if (part==null) continue;
            if (seen && child.matches?.('p,div,li,[data-block=true]')) text += '\n';
            text += part;
            seen = true;
          }
          if (n!==el && n.matches('[contenteditable=false],[data-lexical-decorator],[data-slate-void]'))
            return emoji(text);
          return text;
        }
