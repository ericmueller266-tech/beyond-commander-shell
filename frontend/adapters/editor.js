function editingField(e) {
    return editingGesture(e) && e.target?.closest?.('textarea,input[type=text],input:not([type]),[contenteditable]:not([contenteditable=false]),[role=textbox]');
}
function nonChat(target) {
    const el=target?.closest?.('input,textarea,[contenteditable],[role=textbox],button,[role=button],form');
    if (!el) return false;
    if (el.closest('[role=search],[role=searchbox],nav,#side,#pane-side,[data-tr-owned],input[type=tel],input[type=password],input[type=search],[autocomplete=one-time-code]')) return true;
    const hint=n=>['aria-label','aria-placeholder','placeholder','data-placeholder','data-testid','title','name','autocomplete'].map(k=>n?.getAttribute(k)||'').join(' ');
    if (el.matches('input,textarea,[role=textbox],[contenteditable]') && /recipient|收件人/i.test(hint(el)) && !/message|caption|消息|配文/i.test(hint(el))) return true;
    const safe=/search|搜索|搜尋|查找|verification code|one.time.code|phone number|login code|验证码|驗證碼|手机号|電話號碼|电话号码|(?:first|last|full|given|family|display|group|profile|contact|user)[ _-]?name|group subject|edit name|昵称|暱稱|姓名|名字|姓氏|群名|群组名称|群組名稱|个人简介|bio\b/i;
    if (el.closest('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"],.CompositionArea') && !/search|搜索|搜尋/i.test(hint(el))) return false;
    if (safe.test(hint(el)) || el.matches('input[inputmode=numeric]')) return true;
    if (/message|caption|消息|訊息|说明|說明/i.test(hint(el))) return false;
    const panel=el.closest('[role=dialog],dialog,[data-testid^="drawer-"],[data-testid*="profile"],[data-testid*="contact"],form');
    if (!panel || panel.querySelector('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"]')) return false;
    const head=panel.querySelector('h1,h2,h3,[role=heading],header');
    return /(?:add|new|edit) (?:a )?(?:contact|profile|group|name)|link with phone|新建联系人|新联系人|编辑联系人|修改联系人|编辑群名|编辑资料|关联手机号|個人資料/i.test(hint(panel)+' '+(head?.textContent||'')) ||
        (el.matches('button,[role=button],form,input[type=submit]') &&
         [...panel.querySelectorAll('input:not([type=hidden]):not([type=submit]),textarea,[contenteditable]')].some(n=>safe.test(hint(n))||n.type==='tel') &&
         !panel.querySelector('[contenteditable][aria-label*="message" i],textarea[placeholder*="message" i]'));
}
function choosingMention(e) {
    if (!e.isTrusted || e.type !== 'keydown' || e.key !== 'Enter' || e.repeat ||
        e.isComposing || e.keyCode===229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    return activeMention(e.target.closest?.('[contenteditable],textarea,input,[role=textbox]'));
}
function activeMention(el) {
    if (!el || !/@[^\s@]*$/u.test(el.value ?? el.innerText ?? '')) return;
    const combo=el.closest('[aria-expanded],[role=combobox]');
    if (combo?.getAttribute('aria-expanded')!=='true') return;
    const list=document.getElementById(combo.getAttribute('aria-controls') || combo.getAttribute('aria-owns'));
    const visible=n=>n?.getClientRects().length && !n.closest('[hidden],[aria-hidden=true],[inert],[aria-disabled=true]') &&
        n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true});
    if (!list?.matches('[role=listbox]') || !visible(list)) return;
    const id=combo.getAttribute('aria-activedescendant') || el.getAttribute('aria-activedescendant');
    const selected=id ? [document.getElementById(id)] : list.querySelectorAll('[role=option][aria-selected=true]');
    const option=selected[0];
    if (selected.length===1 && option?.matches('[role=option]') && option.closest('[role=listbox]')===list &&
        visible(option) && !option.closest('a,button:not([type=button]),input,[type=submit]')) return option;
}
function unknownSend(target) {
    if (!target?.closest || target.closest('button,[role=button],input,textarea,[contenteditable],[role=textbox]')) return false;
    const candidate=target.closest('[tabindex],[onclick],[aria-label],[data-icon],[data-testid],[class*="send" i]');
    if (!candidate || !candidate.closest('footer,form,[class*="composer" i],[data-testid*="compose"],[role=dialog]')) return false;
    const label=[candidate.ariaLabel,candidate.title,candidate.dataset.icon,candidate.dataset.testid,
        candidate.getAttribute('class'),candidate.childElementCount?null:candidate.textContent].join(' ');
    return /(?:^|[\s_-])send|发送|傳送|送信|enviar/i.test(label) &&
        !/verification|code|验证码|驗證碼|phone|关联|登录/i.test(label);
}

const readSendEditor=function readSendEditor(tag, mode) {
      // Only CDP asks for diagnostics. Never return a caught error, node,
      // or draft fragment as the failure reason.
      let reason='read-error';
      const rejected=Symbol();
      function invalid(code='node-type') { reason=code; throw rejected; }
      // Only optional framework probes may fail open to the checked DOM.
      // A detected conflict or unsupported embed is always a hard failure.
      function probe(read) {
        try { return read(); }
        catch (e) { if (e===rejected) throw e; }
      }
      try {
        const nodes = typeof tag === 'string' ? document.querySelectorAll('[data-bt-read="' + tag + '"]') : [tag];
        const el = nodes[0];
        if (nodes.length !== 1 || !el?.isConnected || document.hidden || !el.getClientRects().length) invalid('unavailable');
        // Media and Enter-only sends recheck the host's model in the dispatch task.
        if (typeof tag === 'string' && (mode==='media' || location.protocol === 'file:' ||
            location.hostname==='web.snapchat.com' ||
            location.hostname==='www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))) {
          const expected = readSendEditor(el,mode);
          if (typeof expected !== 'string') return expected;
          // Signal has no MAIN guard. Re-read after final acknowledgement as well
          // as before dispatch, with a separate one-use check for the form submit.
          const suffixes=mode==='media' ? ['', '-click', '-submit', '-enter'] : [''];
          for (const suffix of suffixes) {
            const event = 'bt-recheck-' + tag + suffix;
            const check = e => { if (readSendEditor(el,mode) === expected) e.preventDefault(); };
            el.addEventListener(event,check,{once:true});
            setTimeout(()=>el.removeEventListener(event,check),2200);
          }
          return expected;
        }
        // A preview without a caption control is distinct from an unreadable editor.
        // The host must still recheck the same surface if a control mounts during verification.
        if (mode==='media' && el.matches('dialog,[role=dialog],[aria-modal=true],.module-Modal,.CompositionArea,footer,form,[class*="composer" i],[data-testid*="media-preview"]') && !el.matches('input,textarea,[contenteditable]')) {
          const fields='[contenteditable],[role=textbox],textarea,input:not([type]),input[type=text],.ql-editor,.ql-container,[data-lexical-editor],[data-slate-editor],.ProseMirror';
          if (el.matches(fields) || el.querySelector(fields) || !el.querySelector('video,canvas,audio,img,[class*="Attachment" i],[data-testid*="ptt-"],[aria-label="Pause recording"],[aria-label="Stop recording"]') ||
              !el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})) invalid('unavailable');
          return '';
        }
        const reactProps = () => {
          const key=Object.getOwnPropertyNames(el).find(k=>k.startsWith('__reactProps$'));
          return key && el[key];
        };
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const value = Object.getOwnPropertyDescriptor(proto,'value').get.call(el);
          if (mode==='raw' || mode==='visible') return value;
          if (value!==el.value) invalid('mismatch');
          const controlled=probe(()=>reactProps()?.value);
          if (controlled!=null && String(controlled)!==value) invalid('mismatch');
          const tracked=probe(()=>el._valueTracker?.getValue());
          if (tracked!==undefined && tracked!==value) invalid('mismatch');
          return value;
        }
        if (!el.isContentEditable || el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false) invalid('unavailable');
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
        const display = dom(el);
        if (mode === 'raw') return display;
        const visible = normalize(display);
        if (mode === 'visible') return visible;
        // A readable model is independent evidence. Never discard a
        // mismatch because a different binding is absent or throws.
        const props=probe(reactProps);
        const direct=probe(()=>el.__lexicalEditor);
        let matched=false;
        const add = text => {
          if (typeof text !== 'string') invalid();
          if (normalize(text)!==visible) invalid('mismatch');
          matched=true;
        };
        const lexical = el.hasAttribute('data-lexical-editor') || el.querySelector('[data-lexical-text]') || direct;
        const quill = el.matches('.ql-editor');
        const draft = el.matches('[data-contents],[data-block],[data-offset-key]') || el.querySelector('[data-block],[data-offset-key],[data-contents]') || probe(()=>props?.editorState?.getCurrentContent);
        const slate = el.matches('[data-slate-editor]');
        const prose = el.matches('.ProseMirror');
        function leaf(n) {
          if (n.type === 'linebreak' || n.type === 'hard_break' || n.type === 'hardBreak') {
            if (n.text && n.text!=='\n') invalid();
            return '\n';
          }
          if (/emoji/i.test(n.type)) {
            const values = [n.text,n.emoji,n.alt,n.unicode,n.attrs?.emoji,n.attrs?.alt].filter(v=>typeof v==='string' && v);
            if (new Set(values).size !== 1) invalid();
            return emoji(values[0]);
          }
          if (typeof n.text !== 'string') invalid();
          return n.text;
        }
        function tree(n) {
          const children = n.children ?? n.content;
          if (Array.isArray(children) && !/emoji/i.test(n.type)) {
            if (n.text || (!children.length && n.type && n.type!=='paragraph')) invalid();
            return children.map(tree).join('');
          }
          if (n.type === 'paragraph' && !children && prose) return '';
          return leaf(n);
        }
        const blocks = children => children.map(tree).join('\n');
        const editors = new Set();
        function bind(editor) {
          if (!editor) return;
          if (lexical && typeof editor.getEditorState==='function' &&
              typeof editor.getRootElement==='function' && editor.getRootElement()===el) editors.add(editor);
          if (quill && editor.root===el && (probe(()=>typeof editor.getText==='function') ||
              probe(()=>typeof editor.getContents==='function'))) editors.add(editor);
          if (slate && Array.isArray(editor.children)) editors.add(editor);
          if (prose && editor.dom === el && editor.state?.doc) editors.add(editor);
        }
        // A DOM expando can still point at the previous commit. Walk back
        // down from HostRoot.current, including shared (bailed-out) subtrees.
        function committedPath(fiber) {
          const path=[], visited=new Set();
          for (; fiber; fiber=fiber.return) {
            if (path.length>=4096) return 'depth';
            if (visited.has(fiber)) return 'cycle';
            visited.add(fiber);
            path.push(fiber);
          }
          let parent=path.at(-1)?.stateNode?.current;
          if (!parent) {
            if (path.some(f=>f.alternate)) return 'fiber';
            return path;
          }
          // Bound total work across all sibling lists, not the position of
          // the composer in a long conversation. Detect cycles independently.
          visited.clear();
          for (let i=path.length-1; i>=0; i--) {
            const expected=path[i];
            let node=i===path.length-1 ? parent : parent.child;
            while (node && node!==expected && node!==expected.alternate) {
              if (visited.has(node)) return 'cycle';
              if (visited.size>=65536) return 'siblings';
              visited.add(node);
              node=node.sibling;
            }
            if (!node) return 'fiber';
            path[i]=parent=node;
          }
          return path;
        }
        function react(p) {
          if (!p) return;
          probe(()=>bind(p.editor));
          probe(()=>bind(p.editorRef?.current));
          probe(()=>bind(p.view));
          probe(()=>bind(p.quill));
          probe(()=>{
            const value=p.value;
            if (Array.isArray(value)) bind(value[0]);
            else if (lexical || quill || slate) bind(value);
            if (slate && Array.isArray(value) && value.every(n=>n?.children)) add(blocks(value));
          });
          if (draft) probe(()=>{
            const state=p.editorState;
            if (typeof state?.getCurrentContent==='function') editors.add(state);
          });
        }
        if (direct) probe(()=>{
          if (typeof direct.getEditorState!=='function') return;
          if (typeof direct.getRootElement==='function' && direct.getRootElement()!==el) invalid('wrong-root');
          editors.add(direct);
        });
        if (quill) {
          const container=el.closest('.ql-container');
          probe(()=>bind(el.__quill));
          probe(()=>bind(container?.__quill));
          if (!editors.size && container) probe(()=>bind(window.Quill?.find?.(container)));
        }
        if (prose) {
          probe(()=>bind(el.pmViewDesc?.view));
          probe(()=>{
            const doc=el.pmViewDesc?.node;
            if (doc?.type?.name==='doc') add(blocks(doc.toJSON().content ?? []));
          });
        }
        if (lexical || quill || draft || slate || prose) {
          react(props);
          for (const key of probe(()=>Object.getOwnPropertyNames(el)) || []) {
            if (key.startsWith('__lexicalEditor')) probe(()=>bind(el[key]));
          }
          // Quill manages its own DOM. Its React owner can be on the
          // container above the editable root, with only a local ref.
          const owner=quill ? el.closest('.ql-container') : null;
          const roots=owner ? [el,owner,owner.parentElement].filter(Boolean) : [el];
          for (const root of roots) {
            const path=probe(()=>{
              const key=Object.getOwnPropertyNames(root).find(k=>k.startsWith('__reactFiber$'));
              return key && committedPath(root[key]);
            });
            if (!Array.isArray(path)) continue;
            for (let i=0;i<path.length;i++) {
              if (i>=32 && (editors.size || matched)) break;
              const fiber=path[i];
              react(probe(()=>fiber.memoizedProps));
              if (lexical || quill) {
                probe(()=>bind(fiber.stateNode?.editor));
                probe(()=>bind(fiber.ref?.current));
                let hook=probe(()=>fiber.memoizedState);
                for (let j=0; hook && j<32; j++,hook=probe(()=>hook.next)) {
                  const value=probe(()=>hook.memoizedState);
                  probe(()=>bind(value?.current));
                  probe(()=>bind(value));
                }
              }
              let dep=probe(()=>fiber.dependencies?.firstContext);
              for (let j=0; dep && j<16; j++,dep=probe(()=>dep.next)) {
                const ctx=probe(()=>dep.memoizedValue);
                probe(()=>bind(Array.isArray(ctx) ? ctx[0] : ctx));
                if (slate) probe(()=>bind(ctx?.editor));
              }
            }
          }
          let readable=0;
          for (const editor of editors) probe(()=>{
            if (lexical) {
              const state = editor.getEditorState().toJSON();
              add(blocks(state.root.children));
            } else if (quill) {
              // Quill getText omits embeds. Delta retains their positions.
              const text=probe(()=>editor.getText());
              const delta=probe(()=>{
                const ops=editor.getContents?.().ops;
                if (!ops) return;
                const plain=ops.map(o=>typeof o.insert==='string'?o.insert:'').join('');
                if (typeof text==='string' && normalize(text)!==normalize(plain)) invalid('mismatch');
                return ops.map(({insert})=>{
                  if (typeof insert === 'string') return insert;
                  if (Object.keys(insert).length !== 1 || !insert.emoji) invalid();
                  return emoji(insert.emoji.value ?? insert.emoji);
                }).join('');
              });
              if (typeof delta==='string') add(delta);
              else if (typeof text==='string') add(text);
              else return;
            } else if (draft) add(editor.getCurrentContent().getPlainText('\n'));
            else if (slate) add(blocks(editor.children));
            else if (prose) add(blocks(editor.state.doc.toJSON().content ?? []));
            readable++;
          });
          if (readable>1) invalid('ambiguous');
          if (mode==='media' && !matched) invalid('unavailable');
        } else {
          const children=probe(()=>props?.children);
          if (typeof children==='string') add(children);
        }
        const value=probe(()=>props?.value);
        if (typeof value==='string') add(value);
        return visible;
      } catch { return mode==='host' || mode==='media' ? {reason} : null; }
    };
