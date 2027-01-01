        // Recheck the committed model in the dispatch task. An inspection without a submitter needs no event listeners.
        // A single local snapshot may need both forms. Never reuse it across
        // events or for host verification, model checks or submission.
        if (mode==='draftPair' && (typeof tag==='string' || control!==undefined)) invalid('unavailable');
        const commitProof=mode==='committed';
        if (typeof tag === 'string' && control && (mode==='media' || commitProof || location.protocol === 'file:' ||
            location.hostname==='web.snapchat.com' ||
            location.hostname==='www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))) {
          const expected = readSendEditor(el,mode,control);
          if (typeof expected !== 'string') return expected;
          // The one-shot checks share a lifetime, never a decision. Re-read
          // the live model for each event, including a subsequent form submit.
          const check = e => { if (readSendEditor(el,mode,control) === expected) e.preventDefault(); };
          const events = (mode==='media' || commitProof ? ['', '-click', '-submit', '-enter'] : [''])
            .map(suffix=>'bt-recheck-' + tag + suffix);
          for (const event of events) el.addEventListener(event,check,{once:true});
          setTimeout(()=>{
            for (const event of events) el.removeEventListener(event,check);
          },2200);
          return expected;
        }
        // A preview without a caption control is distinct from an unreadable editor.
        // The host must still recheck the same surface if a control mounts during verification.
        if (mode==='media' && el.matches('dialog,[role=dialog],[aria-modal=true],.module-Modal,[class*="ForwardMessage"],.CompositionArea,footer,form,[class*="composer" i],[data-testid*="media-preview"],[data-testid="ptt-recording"],[data-testid="ptt-preview"]') && !el.matches('input,textarea,[contenteditable]')) {
          const fields='[contenteditable],[role=textbox],textarea,input:not([type]),input[type=text],.ql-editor,.ql-container,[data-lexical-editor],[data-slate-editor],.ProseMirror';
          const preview='video,canvas,audio,img,[role=img],[class*="Attachment" i],[data-testid*="attachment-preview" i],[data-testid*="media-preview" i],[data-testid*="ptt-"],[aria-label="Pause recording"],[aria-label="Stop recording"]';
          const description=control?.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ');
          const forward=control && el.contains(control) && el.matches('dialog,[role=dialog],[aria-modal=true],.module-Modal,[class*="ForwardMessage"]') &&
            [control.ariaLabel,description,control.title,control.value,control.textContent].some(s=>/^(?:forward(?: messages?)?|转发|轉發)$/i.test(s?.trim()));
          // Only an empty, non-submitting upload button may be marked
          // contenteditable=false. An unknown wrapper could hide a caption.
          const uploadOnly=n=>n.matches('button[type=button][contenteditable=false]:not([role],.ql-editor,.ql-container,[data-lexical-editor],[data-slate-editor],.ProseMirror)') &&
            n.childElementCount===1 && n.firstElementChild.matches('input[type=file]:not(:disabled)') &&
            !n.textContent.trim() && !n.value && !n.getAttribute('value');
          const draft=[...el.querySelectorAll(fields)].some(n=>!uploadOnly(n) && (!n.matches('input') ||
            !/search|搜索|搜尋|recipient|收件人/i.test([n.ariaLabel,n.placeholder].join(' '))));
          if (el.matches(fields) || draft || !(forward || el.matches(preview) || el.querySelector(preview) || [...el.querySelectorAll('input[type=file]')].some(n=>n.files?.length)) ||
              !el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})) invalid('unavailable');
          return checked('');
        }
        const reactProps = () => {
          const key=Object.getOwnPropertyNames(el).find(k=>k.startsWith('__reactProps$'));
          return key && el[key];
        };
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const value = Object.getOwnPropertyDescriptor(proto,'value').get.call(el);
          if (mode==='draftPair') return {raw:value,text:value};
          if (mode==='raw' || mode==='visible') return checked(value);
          if (value!==el.value) invalid('mismatch');
          const controlled=probe(()=>reactProps()?.value);
          if (controlled!=null && String(controlled)!==value) invalid('mismatch');
          // A DOM value or a tracker alone does not prove a framework commit.
          if (commitProof && typeof controlled!=='string') invalid('unavailable');
          const tracked=probe(()=>el._valueTracker?.getValue());
          if (tracked!==undefined && tracked!==value) invalid('mismatch');
          return checked(value);
        }
