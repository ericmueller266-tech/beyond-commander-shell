using System.Text.RegularExpressions;

namespace BeyondShell;

// The same page, editor model and confirmed text must still agree at dispatch.
internal static partial class Core
{
    // Check only the candidate for this composer. No global keyboard hook.
    // Never log, store or forward the body.
    internal static string DraftDecision(string text, string language)
    {
        if (string.IsNullOrWhiteSpace(text) || text.Length > 12000 || string.IsNullOrWhiteSpace(language)) return "block";
        if (SignalBridge.BridgeSendApi.ChineseProblem(text) == null) return language == "zh-CN" ? "review" : "ok";
        if (language is "zh-CN" or "yue" || language == "ja" && Regex.IsMatch(text, @"[ぁ-ヿ]")) return "review";
        return "block";
    }

    internal static string FinalDraftDecision(string text, string language, string stage)
    {
        // 替换前可核对空稿和待翻译原文。match 不授予写入或发送许可。
        if (stage == "inspect") return text != null && text.Length <= 12000 ? "match" : "block";
        // Empty captions are only valid for the model-checked media path.
        if (stage == "media") return text == "" ? "ok" : "block";
        if (stage == "voice") return DraftDecision(text, "en") == "ok" ? "ok" : "block";
        if (string.IsNullOrWhiteSpace(text) || text.Length > 12000) return "block";
        if (stage == "write") return DraftDecision(text, language);
        bool han = SignalBridge.BridgeSendApi.ChineseProblem(text) != null;
        if (stage == "confirmed") return han && language == "zh-CN" ? DraftDecision(text, language) : "block";
        if (stage != "send" || (han && language is not ("yue" or "ja"))) return "block";
        return DraftDecision(text, language);
    }

    // Evaluate in the page world. Editor instances are invisible to the
    // isolated world. Only a random, short-lived locator crosses into the page.
    const string ReadSendEditor = """
    (()=>{
    let spareVisits;
    return function readSendEditor(tag, mode, control) {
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
        // Keep the selector stable across host reads. The editor and submitter
        // can be the same node, but neither role may have two owners.
        let el=tag;
        if (typeof tag==='string') {
          el=control=undefined;
          for (const n of document.querySelectorAll('[data-bt-read],[data-bt-submit-read]')) {
            if (Element.prototype.getAttribute.call(n,'data-bt-read')===tag) {
              if (el) invalid('unavailable');
              el=n;
            }
            if (Element.prototype.getAttribute.call(n,'data-bt-submit-read')===tag) {
              if (control) invalid('ambiguous');
              control=n;
            }
          }
        }
        if (!el?.isConnected || document.hidden) invalid('unavailable');
        // A hidden message field mirrors the editor, it is not a second composer.
        // Inspect successful controls by form ownership, including external buttons
        // and inputs. Constructing FormData here would invoke page listeners.
        function bodyField(name) {
          const parts=name.replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z0-9\p{Script=Han}]+/u).filter(Boolean);
          if (parts.some(p=>/^(?:csrf|xsrf|token|id|ids|uuid|nonce|key|hash|signature|timestamp|type|url|metadata)$/.test(p))) return false;
          return parts.some(p=>/^(?:message|msg|caption|body|text|content|description|messagebody|messagetext|messagecontent|正文|消息|訊息|配文|说明|說明)$/.test(p));
        }
        function checked(text) {
          if (control===undefined && mode!=='form') return text;
          const forms=new Set([el,control].filter(Boolean).map(n=>n.form || n.closest('form')));
          for (const form of forms) {
            if (!form) continue;
            for (const n of form.elements) {
              if (!n.matches('input[type=hidden]:not(:disabled)') || !bodyField(n.name || n.id)) continue;
              const value=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').get.call(n);
              if (value!==n.value || value && value.replace(/\r\n?/g,'\n')!==text.replace(/\r\n?/g,'\n')) invalid('mismatch');
            }
          }
          return text;
        }
        if (mode==='form') return checked('');
        if (!el.getClientRects().length) invalid('unavailable');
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
        if (mode==='draftPair') return {raw:display,text:visible};
        if (mode === 'visible') return checked(visible);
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
          // Reuse storage, never a decision or a node. A getter may re-enter
          // the reader, so a nested walk must get its own visit table.
          const visited=spareVisits || new WeakMap();
          spareVisits=null;
          try { return traceCommit(fiber,visited); }
          finally { spareVisits=visited; }
        }
        function traceCommit(fiber,visited) {
          const path=[], up={}, across={};
          for (; fiber; fiber=fiber.return) {
            if (path.length>=4096) return 'depth';
            if (visited.get(fiber)===up) return 'cycle';
            visited.set(fiber,up);
            path.push(fiber);
          }
          let parent=path.at(-1)?.stateNode?.current;
          if (!parent) {
            if (path.some(f=>f.alternate)) return 'fiber';
            return path;
          }
          // Bound total work across all sibling lists, not the position of
          // the composer in a long conversation. Detect cycles independently.
          let siblings=0;
          for (let i=path.length-1; i>=0; i--) {
            const expected=path[i];
            let node=i===path.length-1 ? parent : parent.child;
            while (node && node!==expected && node!==expected.alternate) {
              if (visited.get(node)===across) return 'cycle';
              if (siblings++>=65536) return 'siblings';
              visited.set(node,across);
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
          // A cached binding can outlive a remount. Compare every instance for this root.
          if (container) probe(()=>bind(window.Quill?.find?.(container)));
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
              const state = editor.getEditorState();
              // Custom emoji nodes can reject JSON export. Only use the
              // committed root inside its own read scope, never DOM text.
              const json = probe(()=>state.toJSON());
              if (json) add(blocks(json.root.children));
              else add(state.read(()=>{
                const root=state._nodeMap.get('root'), text=root.getTextContent();
                const nodes=root.getChildren?.();
                // Lexical separates blocks with two newlines. A custom block
                // counts as a paragraph only when the editor binds its key
                // to the corresponding direct <p>. Keep breaks inside it.
                if (!Array.isArray(nodes) || nodes.length<2 ||
                    !nodes.every((n,i)=>n.isInline?.()===false && (n.getType?.()==='paragraph' ||
                      el.childNodes.length===nodes.length && el.childNodes[i].nodeName==='P' &&
                      probe(()=>editor.getElementByKey(n.getKey()))===el.childNodes[i]))) return text;
                const lines=nodes.map(n=>n.getTextContent());
                if (lines.some(s=>typeof s!=='string') || lines.join('\n\n')!==text) invalid('mismatch');
                return lines.join('\n');
              }));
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
          if ((mode==='media' || commitProof) && !matched) invalid('unavailable');
        } else {
          const children=probe(()=>props?.children);
          if (typeof children==='string') add(children);
        }
        const value=probe(()=>props?.value);
        if (typeof value==='string') add(value);
        if (commitProof && !matched) invalid('unavailable');
        return checked(visible);
      } catch { return mode==='host' || mode==='media' || mode==='committed' ? {reason} : null; }
    };
    })()
    """;

    // Only a checked string can match expected. A visible-only read is
    // restricted to discarding an old draft, never proof of a sendable body.
    // Only allow fixed reason codes into the log. Neither a page-supplied
    // value nor a CDP exception is safe to print, even on failed reads.
    static async Task<string> SendEditorFailure(PatchPage page, string tag, string expected, bool requireModel, bool visibleOnly = false, bool commitProof = false)
    {
        try
        {
            string mode = visibleOnly ? "visible" : commitProof ? "committed" : requireModel ? "media" : "host";
            var check = await ReadCurrentEditor(page, tag, mode);
            if (J.Get(check,"exceptionDetails") != null) return "read-error";
            var value = J.At(check,"result","value");
            if (J.IsStr(value)) return J.Str(value) == expected ? null : "mismatch";
            var code = J.Get(value,"reason");
            if (!J.IsStr(code)) return "read-error";
            var reason = J.Str(code);
            return reason switch {
                "unavailable" or "hidden-node" or "node-type" or "wrong-root" or "ambiguous" or "mismatch" => reason,
                _ => "read-error"
            };
        }
        catch (TimeoutException) { return "timeout"; }
        catch (Exception) { return "cdp-error"; }
    }

    static bool DraftSessionReady(PatchPage page, int ctx, string key) =>
        ctx > 0 && page.ctx == ctx && page.chat && !page.green && !page.greenDirty && !string.IsNullOrEmpty(key) &&
        (sessionAlive(page) || SdAlive(key,page)) && envKeyFor(page.cdp) == key && !greenFor(key);
}
