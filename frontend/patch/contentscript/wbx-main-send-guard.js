/* Beyond Translator MAIN-world text send guard v2.
 * Site DOM heuristics are layered protection, not network interception.
 * No API keys, chat text, or storage are sent over the bridge.
 */
(() => {
'use strict';
// R31：页面里已经有一份在跑就不再跑（后台补装脚本时不会装重）
// R48：不再往网页里写全局变量（window.__btSendGuardV2）和 <html> 上的标记（data-bt-guard），网页脚本看不到守卫。
// 改成“问一声”：发一个可取消的事件，已经在跑的守卫会把它取消；后台看门狗也这样问守卫在不在。
const BT_GUARD_PING = 'bt-guard-ping-v4';
if (!document.dispatchEvent(new Event(BT_GUARD_PING, { cancelable: true }))) return;
document.addEventListener(BT_GUARD_PING, e => e.preventDefault(), true);
// BT_COMPOSER_ADAPTER_V2 - identical in MAIN and ISOLATED worlds.
function editingGesture(e) {
    if (e.type==='beforeinput') return e.inputType==='insertLineBreak' || e.inputType==='insertCompositionText';
    if (!e.type.startsWith('key')) return false;
    return e.isComposing || e.keyCode===229 || (e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter') &&
        e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
}
function editingField(e) {
    return editingGesture(e) && e.target?.closest?.('textarea,input[type=text],input:not([type]),[contenteditable]:not([contenteditable=false]),[role=textbox]');
}
function nonChat(target) {
    const el=target?.closest?.('input,textarea,[contenteditable],[role=textbox],button,[role=button],form');
    if (!el) return false;
    if (el.closest('[role=search],[role=searchbox],nav,#side,#pane-side,[data-tr-owned],input[type=tel],input[type=password],input[type=search],[autocomplete=one-time-code]')) return true;
    const hint=n=>['aria-label','aria-placeholder','placeholder','data-placeholder','data-testid','title','name','autocomplete'].map(k=>n?.getAttribute(k)||'').join(' ');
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
function unknownSend(target) {
    if (!target?.closest || target.closest('button,[role=button],input,textarea,[contenteditable],[role=textbox]')) return false;
    const candidate=target.closest('[tabindex],[onclick],[aria-label],[data-icon],[data-testid],[class*="send" i]');
    if (!candidate || !candidate.closest('footer,form,[class*="composer" i],[data-testid*="compose"],[role=dialog]')) return false;
    const label=[candidate.ariaLabel,candidate.title,candidate.dataset.icon,candidate.dataset.testid,
        candidate.getAttribute('class'),candidate.childElementCount?null:candidate.textContent].join(' ');
    return /(?:^|[\s_-])send|发送|傳送|送信|enviar/i.test(label) &&
        !/verification|code|验证码|驗證碼|phone|关联|登录/i.test(label);
}
function snapEnter(el,adapter) {
    if (location.protocol!=='https:' || !(location.hostname==='web.snapchat.com' ||
        location.hostname==='www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))) return false;
    if (el!==document.activeElement || adapter.editorAt(el)!==el || adapter.editors().length!==1 ||
        el.closest('dialog,[role=dialog],[aria-modal=true],nav,aside,[data-testid*="caption" i],[data-testid*="preview" i]') ||
        /caption|comment|search|recipient|说明|說明|评论|搜索/i.test([el.ariaLabel,el.placeholder,el.dataset.testid].join(' ')) ||
        adapter.buttonFor(el)) return false;
    const area=el.closest('footer,[data-testid*="compose" i],[class*="composer" i],[class*="chat-input" i],[class*="message-input" i],form');
    if (!area && !/message|chat|聊天|消息|訊息/i.test([el.ariaLabel,el.placeholder,el.dataset.placeholder,el.dataset.testid].join(' '))) return false;
    // Disabled controls are invisible to route(). They may sit beside an
    // inner composer wrapper, so also inspect its enclosing form or footer.
    const root=el.closest('footer') || el.closest('form') || area || el.parentElement;
    return ![...root.querySelectorAll('button,[role=button],input[type=submit],[data-icon],[data-testid],[onclick]')].some(b=>
        !adapter.owned(b) && (adapter.sendButton(b) || unknownSend(b) ||
        /(?:^|[\s_-])send(?:$|[\s_-])|发送|傳送|送信|enviar/i.test([b.id,b.ariaLabel,b.title,b.dataset.icon,b.dataset.testid,
            b.getAttribute('class'),b.matches('button,[role=button]')?b.textContent:''].join(' '))));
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
        // Enter-only sends need a one-shot check of the host's exact model
        // immediately before dispatch. Snapchat also rechecks inside MAIN.
        if (typeof tag === 'string' && (location.protocol === 'file:' ||
            location.hostname==='web.snapchat.com' ||
            location.hostname==='www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))) {
          const expected = readSendEditor(el,mode);
          if (typeof expected !== 'string') return expected;
          const event = 'bt-recheck-' + tag;
          const check = e => { if (readSendEditor(el) === expected) e.preventDefault(); };
          el.addEventListener(event,check,{once:true});
          setTimeout(()=>el.removeEventListener(event,check),2200);
          return expected;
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
        } else {
          const children=probe(()=>props?.children);
          if (typeof children==='string') add(children);
        }
        const value=probe(()=>props?.value);
        if (typeof value==='string') add(value);
        return visible;
      } catch { return mode==='host' ? {reason} : null; }
    };
function createBTComposerAdapter() {
    const editSelector = '[contenteditable]:not([contenteditable="false"]),textarea,input[type=text],input:not([type])';
    const buttonSelector = 'button,[role="button"],input[type="submit"]';
    const scopeSelector = '[role="dialog"],#main,[role="main"],main';
    const node = x => x?.nodeType === 1 ? x : x?.parentElement;
    const owned = x => !!node(x)?.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
    const active = () => location.protocol === 'https:' && (
        location.hostname === 'web.whatsapp.com' || location.hostname === 'www.messenger.com' ||
        (location.hostname === 'www.facebook.com' && location.pathname.startsWith('/messages/')) ||
        (['www.instagram.com', 'instagram.com'].includes(location.hostname) && location.pathname.startsWith('/direct/')) ||
        (location.hostname === 'voice.google.com' && location.pathname.includes('/messages')) ||
        (location.hostname === 'www.textnow.com' && location.pathname.startsWith('/messaging')) ||
        location.hostname === 'web.snapchat.com' || (location.hostname === 'www.snapchat.com' && location.pathname.startsWith('/web')) ||
        ['www.pof.com', 'pof.com'].includes(location.hostname) || (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname) && (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?messages\/[^/]+/i.test(location.pathname)))
    );
    // Google Voice / TextNow / Snapchat (beta): generic composer rules.
    const extraSite = /^(?:voice\.google\.com|www\.textnow\.com|web\.snapchat\.com|www\.snapchat\.com|www\.pof\.com|pof\.com)$/.test(location.hostname);
    // POF（R29）：聊天页消息列表下面的输入框就是回复框。它的提示文字不一定带 message / chat，页面也不一定有 main，
    // 以前这种情况认不出回复框：输入翻译、拦中文、消息翻译（要以回复框定位消息那一栏）全都不工作。
    const pofSite = /^(?:www\.)?pof\.com$/.test(location.hostname);
    const pofReplyBox = el => {
        const list = document.querySelector('#conversation-message-list, ul[title="message list"]');
        if (!list || !(list.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const a = list.getBoundingClientRect(), b = el.getBoundingClientRect();
        return b.right > a.left && b.left < a.right;
    };
    const text = el => (readSendEditor(el,'visible') ?? el?.value ?? el?.innerText ?? '').trim();
    const visible = el => !!el?.isConnected && el.getClientRects().length > 0 &&
        !el.closest('[hidden],[aria-hidden="true"],[inert]') &&
        getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
    const hint = el => ['aria-label','title','data-placeholder','placeholder','data-testid'].map(k => el.getAttribute(k) || '').join(' ');
    function editors() {
        if (!active()) return [];
        if(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname))return [...document.querySelectorAll('form.csms-chat-composer-frame textarea.csms-chat-controls-base-input-message__field')].filter(el=>visible(el)&&!owned(el)&&!el.disabled&&!el.readOnly);
        return [...document.querySelectorAll(editSelector)].filter(el => {
            if (!visible(el) || owned(el) || nonChat(el) || waContactControl(el) || el.disabled || el.readOnly || el.parentElement?.closest(editSelector)) return false;
            if (el.matches('input') && !/message|caption|消息|訊息|说明|說明/i.test(hint(el)) &&
                !el.closest('[data-testid*="caption"],[data-testid*="compose"]')) return false;
            if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]')) return false;
            if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(hint(el))) return false;
            // Do not include profile fields, file inputs, filename labels or page navigation.
            return !!el.closest(scopeSelector + ',footer,[data-testid*="compose"]') || /message|caption|消息|訊息|说明|說明/i.test(hint(el)) ||
                (extraSite && (/chat|text|聊天|短信/i.test(hint(el)) || !!el.closest('gv-message-entry,[class*="composer" i],[class*="message-input" i],[class*="chat-input" i]'))) ||
                (pofSite && pofReplyBox(el));
        });
    }
    function editorAt(target) {
        const el = node(target)?.closest(editSelector);
        return el && editors().includes(el) ? el : null;
    }
    const sendLabel = /^(?:send|send reply|发送回复|傳送回覆|send message|send now|send photo|send photos|send video|send attachment|send voice message|send audio|发送|发送消息|发送图片|发送语音|傳送|傳送訊息|送信|送信する|전송|보내기|enviar|envoyer|senden|invia|отправить)$/i;
    const sendIcon = /^(?:send|send-light|send-filled|wds-ic-send-filled|compose-btn-send|send-button|send_message|send-message|ptt-send)$/i;
    function sendButton(target) {
        if (!active()) return null;
        const b = node(target)?.closest(buttonSelector);
        if (!b || owned(b) || nonChat(b) || !visible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return null;
        if(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname))return b.matches('form.csms-chat-composer-frame > .csms-chat-composer-frame__action:last-child button.csms-chat-composer-action--active')?b:null;
        if (b.closest('.message-in,.message-out,[data-message-id]')) return null;
        // 按钮上显示的文字。不能用 text()：<button> 也有 value 属性（默认空字符串），text() 会读到空，
        // 认不出只写着“Send”、没有 aria-label 的发送按钮 —— 点它时中文保护就拦不住。
        const labels = [b.getAttribute('aria-label'), b.getAttribute('title'), String(b.innerText || b.textContent || '').trim()];
        // IG commonly labels the nested SVG instead of its role=button parent.
        for (const child of b.querySelectorAll('svg[aria-label],svg title,[data-icon],[data-testid]')) {
            labels.push(child.getAttribute('aria-label'), child.tagName.toLowerCase() === 'title' ? text(child) : '');
            if (sendIcon.test(child.getAttribute('data-icon') || '') || sendIcon.test(child.getAttribute('data-testid') || '')) return b;
        }
        if (extraSite && (/(?:^|[-_])send(?:[-_]|$)|^send/i.test(b.id || '') || /(?:^|[-_ ])send(?:[-_ ]?(?:button|btn|message))?(?:$|[-_ ])/i.test(String(b.getAttribute('class') || '')))) return b;
        if (labels.some(s => sendLabel.test((s || '').trim())) ||
            sendIcon.test(b.getAttribute('data-icon') || '') || sendIcon.test(b.getAttribute('data-testid') || '')) return b;
        // Any integrated platform may label the send control "按 Enter 键发送" / "Press Enter to send"
        // (Messenger, and others after a redesign) instead of a bare "发送"; accept that phrasing everywhere.
        if (labels.some(s => /(?:press\s+)?enter(?:\s+key)?\s+to\s+send|按[\s\u00a0]*enter[\s\u00a0]*键?[\s\u00a0]*(?:发送|傳送)|回车发送|送信する?|傳送訊息/i.test((s || '').trim()))) return b;
        return null;
    }
    function voiceButton(b) {
        // Explicit voice-send controls never use the text-draft workflow.
        return /^(?:send voice message|send audio|发送语音|发送语音消息|傳送語音)$/i.test((b.getAttribute('aria-label') || b.getAttribute('title') || '').trim()) ||
            b.matches('[data-testid="ptt-send"],[data-icon="ptt-send"]') || !!b.querySelector('[data-testid="ptt-send"],[data-icon="ptt-send"]');
    }
    function route(target) {
        const b = sendButton(target);
        if (!b) return null;
        if (voiceButton(b)) return { kind: 'media', button: b, editors: [] };
        const dialog = b.closest('[role="dialog"]');
        const list = editors().filter(el => el.closest('[role="dialog"]') === dialog);
        const boundary = b.closest(scopeSelector);
        // Associate only a local composer, never the previously focused draft.
        for (let root = b.parentElement, depth = 0; root && root !== document.body && depth < 12; root = root.parentElement, depth++) {
            if (root !== boundary && root.querySelector('[data-testid="ptt-preview"],[data-testid="ptt-recording"],[data-icon="ptt-stop"],[data-icon="ptt-pause"],[aria-label="Pause recording"],[aria-label="Stop recording"]')) {
                return { kind: 'media', button: b, editors: [] };
            }
            const local = list.filter(el => root.contains(el));
            if (local.length) {
                if (local.length !== 1) return { kind: 'ambiguous', button: b, editors: local };
                return { kind: 'text', button: b, editor: local[0], editors: local };
            }
            if (root === boundary) break;
        }
        // Voice, attachment-only and other non-text sends must keep native behavior.
        return { kind: 'media', button: b, editors: [] };
    }
    function buttonFor(el) {
        const boundary = el?.closest(scopeSelector);
        for (let root = el?.parentElement, depth = 0; root && root !== document.body && depth < 12; root = root.parentElement, depth++) {
            const buttons = [...root.querySelectorAll(buttonSelector)].filter(b => {
                const r = route(b);
                return r?.kind === 'text' && r.editor === el;
            });
            if (buttons.length === 1) return buttons[0];
            if (buttons.length > 1 || root === boundary) return null;
        }
        return null;
    }
    return { active, editors, editorAt, sendButton, route, buttonFor, text, owned };
}

const adapter = createBTComposerAdapter();
const acceptedEvents = new WeakSet();

function translatorReady() {
    return !document.dispatchEvent(new Event('bt-strict-translator-ready', {cancelable:true}));
}
function manualRecipient(editor, identity=[]) {
    const heading=editor.closest('#main,[role="main"],main')?.querySelector('header [title],header h1,header h2,[role="heading"]');
    const name=globalThis.__sdGate?.label() || heading?.title || heading?.textContent || '';
    const param=params=>{
        for (const [key,value] of params)
            if (/^(itemId|thread|threadId|conversation|conversationId|chatId)$/i.test(key) && value) return value;
    };
    const route=path=>/\/(?:t|thread|conversations?|inbox|messages|chat)\/([^/?#]+)\/?$/i.exec(path)?.[1];
    const hash=location.hash.slice(1);
    const id=(identity[1]==='thread' && identity[2]) || globalThis.__sdGate?.thread() ||
        param(new URLSearchParams(location.search)) || param(new URLSearchParams(hash.slice(hash.indexOf('?')+1))) ||
        route('/'+hash.split('?')[0]) || route(location.pathname);
    const label=value=>String(value||'').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,160);
    const title=label(name), thread=label(id);
    return title && thread ? title+' ('+thread+')' : thread || title || location.host+location.pathname;
}
function manualContext(editor, button) {
    if (!translatorReady() || !editor?.isConnected || adapter.editors().length !== 1 ||
        adapter.route(button)?.editor !== editor || draftConflict(editor) || !chinese(editor)) return null;
    if (button.dispatchEvent(new Event('bt-verify-manual-intent',{bubbles:true,cancelable:true}))) return null;
    const scope = editor.closest('form,footer,[role="dialog"]') || editor.parentElement;
    if (quoteInfo(editor).nodes.length || scope?.querySelector('[data-testid*="attachment-preview" i],[data-testid*="media-preview" i]') ||
        [...(scope?.querySelectorAll('input[type="file"]') || [])].some(field => field.files?.length)) return null;
    const recipient = manualRecipient(editor);
    return recipient ? {recipient, body:adapter.text(editor), url:location.href} : null;
}
document.addEventListener('bt-review-single-body', e => {
    const editor = adapter.editorAt(e.target), button = editor && adapter.buttonFor(editor);
    if (!button) return;
    const context = manualContext(editor,button);
    if (!context) return notice('无法核实收件人、正文或保护状态。手动发送仅支持可识别会话中的纯文字。');
    e.preventDefault();
},true);
const forbidden = /[\p{Script=Han}\u2E80-\u2FDF\u3001-\u3003\u3005-\u3011\u3014-\u301F\u3030\u303D\u3100-\u312F\u31A0-\u31BF\u31C0-\u31EF\uFE10-\uFE1F\uFE30-\uFE6F\uFF01-\uFF60]/u;
// No persistent DOM switch can authorize another message.
// BT_CANTONESE_V1：翻译模块确认是刚翻好、没改过的粤语译文时放行（每次发送都重新问，不留开关）
const yueApproved = el => !el.dispatchEvent(new Event('bt-verify-translated-han', {bubbles:true, cancelable:true}));
function draftConflict(el) {
    // Use the same strict DOM and optional model checks as the host.
    return readSendEditor(el)==null;
}
const chinese = el => !!el && (draftConflict(el) || (forbidden.test(adapter.text(el)) && !yueApproved(el)));
let timer;
function notice(message = '已阻止中文原文发送；翻译模块尚未响应，请检查翻译工具是否已加载。') {
    if (!document.body) return;
    let n = document.getElementById('bt-main-guard-alert');
    if (!n) {
        n = document.createElement('div'); n.id = 'bt-main-guard-alert';
        n.setAttribute('data-tr-owned', 'true'); n.setAttribute('role', 'status');
        n.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;max-width:min(560px,calc(100vw - 32px));background:rgba(24,28,38,.96);color:#f5f7fb;border-radius:12px;border-left:4px solid #f5a524;box-shadow:0 10px 30px rgba(0,0,0,.28);font:13.5px/1.6 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;padding:11px 16px;bottom:92px';
        document.body.appendChild(n);
    }
    n.textContent = message; n.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => n.hidden = true, 5000);
}
function block(e, preserveDefault = false) {
    if (editingField(e)) return;
    if (!preserveDefault && e.cancelable) e.preventDefault();
    e.stopImmediatePropagation();
}

// A candidate can still be Latin text. Some IMEs end composition before the
// Enter keyup or omit the flag on its keydown. Keep the default IME action.
let composingEditor = null, justCommitted = null, commitAt = 0, candidateKey = null;
const chatEditor = target => adapter.editorAt(target) || popupEditorAt(target) || scBox(target);
window.addEventListener('compositionstart', e => {
    composingEditor = chatEditor(e.target); justCommitted = null; candidateKey = null;
}, true);
window.addEventListener('compositionend', e => {
    justCommitted = chatEditor(e.target); commitAt = Date.now(); composingEditor = null;
}, true);
window.addEventListener('focusout', () => {
    composingEditor = justCommitted = candidateKey = null;
}, true);
window.addEventListener('input', e => {
    if (composingEditor && e.isComposing === false && e.inputType !== 'insertCompositionText') composingEditor = null;
}, true);
window.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (!e.isComposing && e.keyCode !== 229 && !composingEditor && !candidateKey && !justCommitted) return;
    const editor = chatEditor(e.target);
    if (!editor) return;
    if (e.isComposing || e.keyCode === 229 || editor === composingEditor ||
        (editor === justCommitted && Date.now() - commitAt < 80) || (e.repeat && editor === candidateKey)) {
        candidateKey = editor;
        if (!e.isComposing && e.keyCode !== 229) composingEditor = null;
        justCommitted = null;
        block(e, true);
    } else candidateKey = null;
}, true);
window.addEventListener('keyup', e => {
    if (e.key !== 'Enter' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (!e.isComposing && e.keyCode !== 229 && !composingEditor && !candidateKey && !justCommitted) return;
    const editor = chatEditor(e.target);
    if (editor && (editor === candidateKey || editor === composingEditor ||
        e.isComposing || e.keyCode === 229 || (editor === justCommitted && Date.now() - commitAt < 80))) block(e, true);
    candidateKey = justCommitted = null;
}, true);
function guardExtraEvents(e) {
    const target=eventTarget(e);
    if (acceptedEvents.has(e) || adapter.owned(target) || nonChat(target) || waContactControl(target) ||
        !adapter.active() && !popupSurface()) return;
    const key=e.type.startsWith('key'), paragraph=e.type==='beforeinput';
    if (paragraph && !/^insert(Paragraph|LineBreak)$/.test(e.inputType)) return;
    const enter=e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter';
    if (key && !enter && e.key!==' ') return;
    if (unknownSend(target)) {
        block(e);
        if(e.type==='click'||e.type==='keydown')notice('发送控件已变化，无法核实本次发送。');
        return;
    }
    const field=(key||paragraph)&&chatEditor(target);
    if (field && key && !enter) return;
    if (field && editingGesture(e)) {
        // Let the editor and React root handle candidate selection, but keep
        // document-level Enter shortcuts from treating it as a send.
        if (key && (e.isComposing || e.keyCode===229))
            document.body?.addEventListener(e.type,event=>{if(event===e)event.stopPropagation();},{once:true});
        return;
    }
    const submit=e.type==='submit';
    const route=adapter.route(submit?e.submitter:target);
    const fields=field?[field]:submit?[...target.querySelectorAll(FB_EDIT)].map(chatEditor).filter(Boolean):
        route?.editors?.length?route.editors:popupRoute(target);
    const el=fields[0];
    if (!el) {
        const area=target.closest?.('footer,[class*="composer" i],[data-testid*="compose"],[data-testid*="caption"],[role=dialog]');
        const b=route?.button || scSendLike(target);
        if (area && (b||submit) && !scLoginPage() && !area.closest('[data-testid^="drawer-"]') &&
            !area.querySelector('[data-testid*="ptt-"],[data-icon*="ptt-"],[data-testid*="attachment-preview"],[data-testid*="media-preview"]') &&
            !/voice|audio|语音|語音/i.test(b?.getAttribute('aria-label')||'') &&
            ![...area.querySelectorAll(FB_EDIT)].some(nonChat)) {
            block(e);
            if (e.type==='click'||submit) notice('无法确认聊天输入框，未发送。请检查网站是否改版。');
            return;
        }
        if (key && fbRiskyButton(target)) block(e);
        return;
    }
    if (!field && !fields.some(n=>adapter.text(n)||draftConflict(n)) &&
        el.closest('[role=dialog],[data-testid*="caption"],[data-testid*="media-preview"]')) return;
    // The isolated window listener must already have consumed the exact
    // KeyboardEvent. Re-read the page's React model before reaching the site.
    if (e.type==='keydown' && !e.isTrusted && e.key==='Enter' && target===el &&
        snapEnter(el,adapter) && translatorReady() && !chinese(el) &&
        !el.dispatchEvent(new Event('bt-final-enter',{bubbles:true,cancelable:true}))) return;
    if ((submit || e.type==='click') && route?.editor===el && fields.length===1 && translatorReady() &&
        !draftConflict(el) && !route.button.dispatchEvent(new Event('bt-final-'+e.type,{bubbles:true,cancelable:true}))) {
        acceptedEvents.add(e);
        return;
    }
    block(e);
    if (e.type==='click'||e.type==='keydown'&&!e.repeat||submit) {
        if (scBox(el)) scReport(el,'unrecognized');
        else if (popupSurface()) notice('小窗无法核实发送，请打开完整私信页翻译后发送。');
        else notice(!translatorReady()?'发送保护尚未就绪，已阻止发送。请刷新页面。':'未核实本次发送或编辑器状态，已保留草稿。');
    }
}
for (const type of ['keydown','keypress','keyup','beforeinput','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) window.addEventListener(type,guardExtraEvents,{capture:true,passive:false});
const POPUP_HOSTS = ['www.facebook.com', 'www.instagram.com', 'instagram.com'];
const POPUP_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea';
const POPUP_MSG = '小窗里不能发送中文：请打开完整私信页（Facebook 的 /messages，Instagram 的 /direct）翻译后再发送，或把内容改成外语。';
const popupSurface = () => location.protocol === 'https:' && POPUP_HOSTS.includes(location.hostname) && !adapter.active();
const popupHintOk = el => {
    const h = ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title'].map(k => el.getAttribute(k) || '').join(' ');
    return /message|消息|訊息|信息|メッセージ|메시지|mensaje|mensagem|nachricht/i.test(h) &&
        !/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(h);
};
function popupEditorAt(target) {
    if (!popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const el = n?.closest(POPUP_EDIT);
    if (!el || nonChat(el) || waContactControl(el) || el.closest('[data-tr-owned]') || el.disabled || el.readOnly) return null;
    if (el.parentElement?.closest(POPUP_EDIT)) return null;
    if (!el.isConnected || el.getClientRects().length === 0) return null;
    return popupHintOk(el) ? el : null;
}
const POPUP_SEND = /^(?:send|send message|send now|press enter to send|发送|发送消息|傳送|傳送訊息|送信|送信する|전송|보내기|enviar|envoyer|senden|invia|отправить)$/i;
function popupRoute(target) {
    if (!popupSurface()) return [];
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const b = n?.closest('button,[role="button"]');
    if (!b || b.closest('[data-tr-owned]') || b.getAttribute('aria-disabled') === 'true') return [];
    const labels = [b.getAttribute('aria-label'), b.getAttribute('title'), String(b.innerText || '').trim()];
    for (const c of b.querySelectorAll('svg[aria-label]')) labels.push(c.getAttribute('aria-label'));
    if (!labels.some(s => POPUP_SEND.test(String(s || '').trim()))) return [];
    for (let root = b.parentElement, d = 0; root && root !== document.body && d < 10; root = root.parentElement, d++) {
        const list = [...new Set([...root.querySelectorAll(POPUP_EDIT)].map(popupEditorAt).filter(Boolean))];
        if (list.length) return list;
    }
    return [];
}

// ---- 3. 引用块检查：被引用的消息含中文时，对方会在引用框里看到它 ----
const QUOTE_SEL = '[data-testid*="quote" i],[data-testid*="reply" i],[aria-label*="repl" i],[aria-label*="回复"],[aria-label*="回覆"],[aria-label*="返信"]';
const QUOTE_SKIP = '.message-in,.message-out,[data-message-id],[role="row"],[role="log"],[data-testid="conversation-panel-messages"],[data-tr-owned]';
const REPLY_HEAD = /^(?:replying to|reply to|正在回复|回复|回覆|正在回覆|返信先|返信中|responder a|respondiendo a|répondre à|antworten)/i;
// 按文本节点分段（不依赖 innerText 的换行：作者名和正文即使是并排的行内元素也能分开）
function textSegments(c) {
    const out = [];
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = (n.nodeValue || '').trim();
        if (!t) continue;
        const pe = n.parentElement;
        if (!pe || pe.closest('button,[role="button"],svg,script,style,[data-tr-owned]')) continue;
        out.push(t);
    }
    return out;
}
function quoteInfo(editor) {
    const er = editor.getBoundingClientRect();
    let root = editor.closest('footer');
    if (!root) { root = editor; for (let i = 0; i < 7 && root.parentElement && root.parentElement !== document.body; i++) root = root.parentElement; }
    const cands = new Set(root.querySelectorAll(QUOTE_SEL));
    for (const el of root.querySelectorAll('div,span,p')) {
        if (el.childElementCount || !el.parentElement) continue;
        const t = (el.textContent || '').trim();
        if (t && t.length < 80 && REPLY_HEAD.test(t)) cands.add(el.parentElement);
    }
    const out = { chinese: false, key: '', nodes: [] };
    for (const c of cands) {
        if (c.contains(editor) || editor.contains(c) || c.closest(QUOTE_SKIP) || c.matches('button,[role="button"],input,svg')) continue;
        const r = c.getBoundingClientRect();
        // 引用框紧贴在输入框正上方；聊天记录里的引用不算。
        if (!r.width || !r.height || r.bottom > er.top + 8 || er.top - r.bottom > 200 || r.right <= er.left || r.left >= er.right) continue;
        const segs = textSegments(c);
        const body = segs;
        out.nodes.push(c.outerHTML.slice(0, 400));
        if (!out.chinese && body.some(l => forbidden.test(l))) { out.chinese = true; out.key = body.join('|'); }
    }
    return out;
}
// R81：不再因为引用里有中文而拦。被引用的是对方（或自己已经发出）的消息，对方本来就看得到，
// 拦了反而没法单独回复对方发来的中文消息。只检查自己要发出去的文字。
function quoteGate(editor, e) {
    return false;
    // eslint-disable-next-line no-unreachable
    if (!editor || !quoteInfo(editor).chinese) return false;
    block(e);
    notice('引用中含汉字或中文标点，请移除引用后重新发送。');
    return true;
}

// ---- 事件挂接（注册在原有监听器之后；原有监听器已拦下的事件不会到这里） ----
const plainEnter = e => e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) && !e.isComposing && e.keyCode !== 229;
window.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const pop = popupEditorAt(e.target);
    if (pop) {
        const editing = e.isComposing || e.keyCode === 229;
        const newline = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
        if (chinese(pop)) { block(e, editing || newline); if (!editing && !newline && !e.repeat) notice(POPUP_MSG); return; }
        if (plainEnter(e)) quoteGate(pop, e);
        return;
    }
    if (!plainEnter(e)) return;
    const el = adapter.editorAt(e.target);
    if (el && !chinese(el)) quoteGate(el, e);
}, true);
window.addEventListener('keyup', e => {
    if (e.key === 'Enter' && !editingField(e) && chinese(popupEditorAt(e.target))) e.stopImmediatePropagation();
}, true);
window.addEventListener('click', e => {
    if (acceptedEvents.has(e)) return;
    const list = popupRoute(e.target);
    if (list.length) {
        if (list.some(chinese)) { block(e); if (e.detail <= 1) notice(POPUP_MSG); return; }
        list.some(el => quoteGate(el, e));
        return;
    }
    // 完整页面：翻译脚本确认后会用程序点击发送按钮，最终都会落到这里。
    const r = adapter.route(e.target);
    if (r?.kind === 'text') quoteGate(r.editor, e);
    else r?.editors.some(el => quoteGate(el, e));
}, true);

// ---- 调试探针：在页面控制台执行 localStorage['bt-guard-debug']='1' 后刷新，再用 __btGuardProbe() ----
try {
    if (localStorage.getItem('bt-guard-debug') === '1') {
        window.__btGuardProbe = () => {
            const ae = document.activeElement;
            const ed = adapter.editorAt(ae) || popupEditorAt(ae);
            const q = ed ? quoteInfo(ed) : null;
            const out = { host: location.hostname, surface: adapter.active() ? 'full' : popupSurface() ? 'popup' : 'none',
                editor: ed ? ed.tagName : null, quote: !!q };
            console.log('[BT-GUARD-PROBE]', out);
            return out;
        };
    }
} catch {}
/* /BEYOND GUARD EXT v1 */

/* BEYOND GUARD EXT v2 (UI 5.12): 网站改版保护——聊天输入框没被翻译识别时，禁止把中文原文发出去 */
const SC_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"],input:not([type]),input[type="text"]';
const SC_MSG = '已禁止发送：翻译没有识别到这个聊天输入框，可能是网站改版了。为防止中文原文直接发给客户，请先更新翻译器到最新版本。';
const scHint = el => ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title', 'data-testid', 'name'].map(k => el.getAttribute(k) || '').join(' ');
// 登录 / 验证 / 关联设备的页面（扫码、输入手机号、输入验证码）上没有聊天，只有手机号、验证码这种框。以前把这种框当成
// “认不出的聊天输入框”整个锁住：WhatsApp 手机号打不进去、Next 点不了，还弹“可能改版了”“聊天保护尚未就绪”。
// 所有接入的网站一样认（和单独的发送保护扩展同一套规则）：登录 / 注册 / 验证相关的网址，或页面上露着密码框；
// WhatsApp 还有：页面上聊天界面一样都没有（聊天列表、打开的聊天、可编辑的输入区；指挥舱自己的面板不算）。
// 网站改版、聊天页上认不出聊天输入框时照样拦：聊天页上总有聊天列表或可编辑的输入区，也不会露着密码框。
const SC_AUTH_PATH = /^\/(?:login|accounts\/login|signup|register|checkpoint|two_factor|recover|link|landing|code)(?:[/?#]|$)/i;
const SC_CHAT_UI = '#side,#pane-side,#main,[data-testid="chat-list"],[aria-label="Chat list" i],[aria-label="聊天列表"],' +
    '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"]';
function scLoginPage() {
    if (SC_AUTH_PATH.test(location.pathname)) return true;
    for (const el of document.querySelectorAll('input[type="password"]')) if (el.getClientRects().length && !adapter.owned(el)) return true;
    if (location.hostname !== 'web.whatsapp.com') return false;
    for (const el of document.querySelectorAll(SC_CHAT_UI)) if (!adapter.owned(el)) return false;
    return true;
}
// 手机号、验证码这种框（任何网站）：聊天输入框不会是这样
const SC_AUTH = /phone|手机|手機|电话|電話|telephone|\btel\b|mobile number|verification|验证码|驗證碼|one[- ]time|passcode/i;
function waContactControl(target) {
    if (location.hostname !== 'web.whatsapp.com' || !target?.closest) return false;
    const input = 'input:not([type]),input[type=text],input[type=tel],[role=textbox],[contenteditable=true]';
    const control = target.closest(input + ',button,[role=button],input[type=submit],form');
    if (!control || control.closest('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"],[data-message-id],.message-in,.message-out,[data-tr-owned]')) return false;
    const title = /^(new contact|add (?:a )?contact|edit contact|新联系人|新聯絡人|添加联系人|新增聯絡人|编辑联系人|編輯聯絡人)$/i;
    const identity = /^(first name|last name|given name|family name|username|phone(?: number)?|mobile number|名字|姓名|姓氏|用户名|用戶名稱|使用者名稱|电话号码|電話號碼|手机号码|手機號碼)$/i;
    function named(field, pattern) {
        const labels = [field.getAttribute('aria-label'), field.getAttribute('placeholder'), field.getAttribute('data-placeholder')];
        for (const id of (field.getAttribute('aria-labelledby') || '').split(/\s+/)) {
            if (id) labels.push(document.getElementById(id)?.textContent);
        }
        for (const label of field.labels || []) labels.push(label.textContent);
        for (let node = field, depth = 0; node?.parentElement && depth < 9; node = node.parentElement, depth++) {
            if (node.parentElement.querySelectorAll(input).length !== 1) break;
            for (const sibling of node.parentElement.children) {
                if (sibling !== node && !sibling.matches(input) && !sibling.querySelector(input)) labels.push(sibling.textContent);
            }
        }
        return labels.some(label => pattern.test((label || '').trim()));
    }
    const field = control.matches(input);
    if (field && !named(control, identity)) return false;
    if (!field && !control.matches('form') && !/^(save(?: contact)?|保存(?:联系人)?|儲存(?:聯絡人)?)$/i.test((control.getAttribute('aria-label') || control.textContent || control.value || '').trim())) return false;
    for (let panel = control, depth = 0; panel && depth < 16; panel = panel.parentElement, depth++) {
        if (panel.matches('#app,#side,#pane-side,body,html')) break;
        const heading = panel.querySelector('header,[role=heading],h1,h2,h3,[data-testid="drawer-title"]');
        const knownTitle = title.test((panel.getAttribute('aria-label') || '').trim()) ||
            heading && title.test(heading.textContent.trim());
        const plainHeading = !knownTitle && panel.querySelectorAll(input).length >= 2 && [...panel.querySelectorAll('span,div,label')].some(node =>
            node.childElementCount === 0 && !node.closest('[contenteditable],[role=textbox],.message-in,.message-out,[data-message-id]') &&
            title.test(node.textContent.trim()));
        if (!(knownTitle || plainHeading) || panel.querySelector('#main,#pane-side,footer:not(form footer),[data-testid*="compose"]')) continue;
        const fields = [...panel.querySelectorAll(input)].filter(el => !el.parentElement.closest(input));
        if (fields.length >= 2 && fields.some(el => el.type === 'tel' || named(el, /^(?:phone(?: number)?|mobile number|电话号码|電話號碼|手机号码|手機號碼)$/i))) {
            return field || fields.every(el => el.type === 'tel' || named(el, identity));
        }
    }
    return false;
}
function scAuthField(el) {
    if (waContactControl(el)) return true;
    const mode = (el.getAttribute('inputmode') || '').toLowerCase(), auto = (el.getAttribute('autocomplete') || '').toLowerCase();
    return mode === 'tel' || mode === 'numeric' || /(?:^|\s)(?:tel|one-time-code)/.test(auto) || SC_AUTH.test(scHint(el));
}
function scBox(target) {
    if (!adapter.active() && !popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const el = n?.closest(SC_EDIT);
    if (!el || nonChat(el) || waContactControl(el) || el.closest('[data-tr-owned]') || el.disabled || el.readOnly || el.parentElement?.closest(SC_EDIT)) return null;
    if (adapter.editorAt(el) || popupEditorAt(el)) return null; // 已被翻译接管，正常流程
    if (location.hostname === 'web.whatsapp.com' && el.closest('[data-testid^="drawer-"],[data-testid="chatlist-header"],#side,#pane-side')) return null;
    if (adapter.editors().length && !el.closest('footer,[data-testid*="compose"],[role="dialog"]')) return null;
    if (!el.isConnected || !el.getClientRects().length) return null;
    if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"],nav')) return null;
    if (scAuthField(el) || scLoginPage()) return null;
    const h = scHint(el);
    if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人|subject|主题|e-?mail|password|密码/i.test(h)) return null;
    if (popupSurface() && !el.closest('[role="dialog"]')) return null;
    if (/^(?:www\.)?pof\.com$/.test(location.hostname) &&
        !document.querySelector('#conversation-message-list,ul[title="message list"]') &&
        !/message|inbox|conversation/i.test(location.pathname)) return null;
    return el;
}
const scSendLike = target => {
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const b = n?.closest('button,[role="button"],input[type="submit"]');
    if (!b || b.closest('[data-tr-owned]')) return null;
    const labels = [b.getAttribute('aria-label'), b.getAttribute('title'), String(b.innerText || b.value || '').trim()];
    for (const c of b.querySelectorAll('svg[aria-label],[data-icon],[data-testid]')) labels.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'));
    labels.push(b.getAttribute('data-icon'), b.getAttribute('data-testid'));
    return labels.some(s => POPUP_SEND.test(String(s || '').trim()) || /(?:^|[-_ ])send(?:$|[-_ ])/i.test(String(s || ''))) ? b : null;
};
let scLast = 0;
function scReport(el, why) {
    const info = JSON.stringify({ why, host: location.hostname, path: location.pathname.slice(0, 80), tag: el.tagName.toLowerCase(), hint: scHint(el).slice(0, 160), cls: String(el.className || '').slice(0, 120), parent: String(el.parentElement?.className || '').slice(0, 120) });
    const unhandled = document.dispatchEvent(new CustomEvent('bt-site-changed-v1', { detail: info, cancelable: true }));
    if (unhandled && (why !== 'typing' || Date.now() - scLast > 10000)) notice(SC_MSG);
    scLast = Date.now();
}
// 认不出的输入框：只有里面有中文时才算危险（没中文的群名、简介、搜索随便用）
function unknownFields(root) {
    return [...root.querySelectorAll(SC_EDIT)].map(scBox).filter(el => el && chinese(el));
}
function eventTarget(e) { return e.composedPath?.()[0] || e.target; }
function lockUnknown(e) {
    // 只管回车（要发出去的那一下）；打字、粘贴、拖放都不拦
    if (!e.type.startsWith('key') || e.key !== 'Enter' || (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey)) return;
    const el = scBox(eventTarget(e));
    if (!el || !chinese(el)) return;
    block(e);
    if (!e.repeat && Date.now() - scLast > 1500) scReport(el, 'unrecognized');
}
for (const type of ['beforeinput','paste','drop','keydown','keypress','keyup']) {
    window.addEventListener(type, lockUnknown, true);
}
function protectControl(e) {
    {const b=eventTarget(e)?.closest?.('button');if(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname)&&b?.matches('form.csms-chat-composer-frame > .csms-chat-composer-frame__action:first-child > button.csms-chat-composer-action--base[type=button]'))return;}
    if (acceptedEvents.has(e)) return;
    const target = eventTarget(e);
    const b = target?.closest?.('button,[role="button"],input[type="submit"]');
    if (!b || nonChat(b) || waContactControl(b) || adapter.owned(b)) return;
    const route = adapter.route(b);
    const form = b.closest('form');
    const explicitControl = (b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText || '').trim();
    if (!route && !scSendLike(b) && explicitControl && !b.matches('input[type="submit"],button[type="submit"]')) return;
    const container = form || b.closest('footer,[role="dialog"],[class*="composer" i]') || b.parentElement;
    const fields = container ? unknownFields(container) : [];
    if (fields.length) { block(e); if (e.type === 'click') scReport(fields[0], 'click'); return; }
    // Media buttons, including icon-only submits, may share a caption or quote with a form.
    const associated = form ? adapter.editors().filter(el => form.contains(el) && !waContactControl(el)) :
        route?.kind === 'media' ? adapter.editors().filter(el => el.closest('[role="dialog"],footer')?.contains(b)) : [];
    if (associated.some(chinese) || associated.some(el => quoteInfo(el).chinese)) {
        block(e); if (e.type === 'click') notice('发送区的文字或引用含汉字，已拦截。');
    }
}
for (const type of ['pointerdown','mousedown','pointerup','mouseup','touchstart','touchend','click']) {
    window.addEventListener(type, protectControl, true);
}
window.addEventListener('submit', e => {
    if (acceptedEvents.has(e)) return;
    if (!e.target?.querySelectorAll) return;
    const fields = unknownFields(e.target);
    if (fields.length) { block(e); scReport(fields[0], 'submit'); return; }
    const editors = adapter.editors().filter(el => e.target.contains(el) && !waContactControl(el));
    if (editors.some(chinese) || editors.some(el => quoteInfo(el).chinese)) block(e);
}, true);
for (const key of ['keypress','keyup']) {
    window.addEventListener(key, e => {
        if (!plainEnter(e)) return;
        const el = chatEditor(eventTarget(e));
        if (el && (chinese(el) || quoteInfo(el).chinese)) block(e);
    },true);
}
document.addEventListener('bt-strict-send-guard-ready', e => e.preventDefault(), true);
function lockUnready(e) {
    if (editingField(e)) return;
    if (e.type.startsWith('key') && e.key !== 'Enter') return;
    const target = eventTarget(e);
    if (nonChat(target) || waContactControl(target) || adapter.owned(target) || translatorReady() || (!adapter.active() && !popupSurface()) || scLoginPage()) return;
    const field = chatEditor(target);
    const send = !field && (adapter.sendButton(target) || popupRoute(target).length || (adapter.active() && scSendLike(target)));
    const form = e.type === 'submit' && target?.querySelectorAll &&
        [...target.querySelectorAll(SC_EDIT)].some(el => chatEditor(el));
    if (!field && !send && !form) return;
    block(e);
    if (!e.repeat) notice('聊天保护尚未就绪，输入和发送已锁住。请刷新聊天页。');
}
for (const event of ['beforeinput','paste','drop','keydown','keypress','keyup','click','submit','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend']) {
    window.addEventListener(event, lockUnready, true);
}
/* BEYOND GUARD FALLBACK v1：网站改版后认不出输入框 / 发送按钮时的兜底（宁可多拦，不能漏发）
 * 网站把发送按钮改了名字 / 图标（比如 “Send message now”、新图标名），原有逻辑认不出就会放行。
 * 现在：输入区里认不出的按钮，附近的输入框含中文时，除了明确不是发送的（表情、附件、语音、关闭…）一律先拦。 */
const FB_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"],input:not([type]),input[type="text"]';
const FB_SKIP_AREA = '[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"],nav,[role="navigation"],[role="banner"]';
const FB_SKIP_HINT = /search|搜索|搜尋|查找|filter|筛选|recipient|收件人|to:|subject|标题|name|名字|名称|email|phone|password|密码|comment|评论|評論|what's on your mind|在想什么|bio|简介|个性签名/i;
// Facebook / Instagram 非私信页：只看聊天小窗里的框，动态、评论区不管
const FB_POPUP_AREA = '[role="dialog"],[aria-label*="chat" i],[aria-label*="message" i],[aria-label*="聊天"],[aria-label*="消息"],[aria-label*="訊息"]';
const fbHint = el => ['aria-label','aria-placeholder','placeholder','data-placeholder','title','name','data-testid'].map(k => el.getAttribute?.(k) || '').join(' ');
const fbVisible = el => !!el?.isConnected && el.getClientRects().length > 0;
function fbEditorAt(target) {
    if (!adapter.active() && !popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    let el = n?.closest(FB_EDIT);
    while (el?.parentElement?.closest(FB_EDIT)) el = el.parentElement.closest(FB_EDIT);
    if (!el || nonChat(el) || waContactControl(el) || adapter.owned(el) || el.disabled || el.readOnly || !fbVisible(el)) return null;
    if (el.closest(FB_SKIP_AREA) || FB_SKIP_HINT.test(fbHint(el)) || scAuthField(el) || scLoginPage()) return null;
    if (!adapter.active() && !el.closest(FB_POPUP_AREA)) return null;
    return el;
}
const fbChinese = el => !!el && forbidden.test(String(('value' in el && el.tagName !== 'DIV') ? el.value : (el.innerText || el.textContent) || ''));
const FB_NOT_SEND = /emoji|表情|sticker|贴纸|貼圖|gif|attach|附件|附加|clip|plus|添加|加号|media|照片|photo|image|图片|file|文件|camera|相机|voice|语音|mic|麦克风|record|录音|ptt|close|关闭|cancel|取消|back|返回|dismiss|format|bold|italic|格式|menu|菜单|more|更多|options|选项|reply|回复|react|回应|expand|展开|collapse|收起|scroll|滚动|translate|翻译/i;
function fbButtonLabels(b) {
    const out = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-icon'), b.getAttribute('data-testid'), String(b.innerText || '').trim()];
    for (const c of b.querySelectorAll('[aria-label],[data-icon],[data-testid],svg title')) out.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'), c.tagName.toLowerCase() === 'title' ? c.textContent : '');
    return out.filter(Boolean).join(' ');
}
function fbRiskyButton(target) {
    if (!adapter.active() && !popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const b = n?.closest('button,[role="button"],input[type="submit"]');
    if (!b || nonChat(b) || waContactControl(b) || adapter.owned(b) || b.closest('.message-in,.message-out,[data-message-id],[role="row"],' + FB_SKIP_AREA)) return null;
    if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname)&&b?.matches('form.csms-chat-composer-frame > .csms-chat-composer-frame__action:first-child > button.csms-chat-composer-action--base[type=button]'))return null;
    if (adapter.sendButton(b) || popupRoute(b).length) return null;   // 认得出的发送按钮，原有逻辑已经在管
    const labels = fbButtonLabels(b);
    if (labels && FB_NOT_SEND.test(labels) && !scSendLike(b) && !/^(reply|回复|回覆)$/i.test(labels.trim())) return null;
    // 只看按钮“附近”的输入框：往上最多 6 层，找到含输入框的那层就停
    for (let root = b.parentElement, d = 0; root && root !== document.body && d < 6; root = root.parentElement, d++) {
        const list = [...root.querySelectorAll(FB_EDIT)].map(fbEditorAt).filter(Boolean);
        if (list.length) return list.some(el=>(el.closest('footer,[class*=composer i],[data-testid*=compose]') && adapter.text(el)) || fbChinese(el)) ? b : null;
    }
    return null;
}
const FB_MSG = '输入框里有中文，这个按钮认不出是不是发送，已先拦下。请先按回车翻译，再发送。';
// 认不出的输入框（按回车 / 打字）由上面的 EXT v2 lockUnknown 整个锁住，这里只补“认得出的输入框 + 认不出的按钮”。
for (const type of ['pointerdown','mousedown','pointerup','mouseup','touchstart','touchend','click']) {
    window.addEventListener(type, e => {
        if (acceptedEvents.has(e)) return;
        if (!fbRiskyButton(eventTarget(e))) return;
        block(e);
        if (type === 'click' && e.detail <= 1) notice(FB_MSG);
    }, true);
}
window.addEventListener('submit', e => {
    if (acceptedEvents.has(e) || nonChat(e.target) || waContactControl(e.target) || (!adapter.active() && !popupSurface()) || !e.target?.querySelectorAll) return;
    if ([...e.target.querySelectorAll(FB_EDIT)].map(fbEditorAt).filter(Boolean).some(fbChinese)) { block(e); notice(FB_MSG); }
}, true);
/* /BEYOND GUARD FALLBACK v1 */
/* /BEYOND GUARD EXT v2 */
})();
