    async function trustedReplace(el, target, check) {
        check(); el.focus();
        const token = crypto.randomUUID(), source = value(el);
        let live = true, deadline;
        const previous = globalThis.__btTrustedWriteCheck;
        const guard = (id, after = false) => {
            try { check(); return live && id === token && !document.hidden && (document.activeElement === el || el.contains(document.activeElement)) && (after === 'empty' ? value(el) === '' : after ? same(el, target) : value(el) === source); }
            catch { return false; }
        };
        globalThis.__btTrustedWriteCheck = guard;
        try {
            let result;
            try {
                result = await new Promise((resolve,reject) => {
                    deadline=setTimeout(()=>reject(Error('trusted-write-timeout')),12000);
                    Promise.resolve(chrome.runtime.sendMessage({channel:'__bt_remote',op:'write',text:target,token})).then(resolve,reject);
                });
            } catch { const error=Error('写入结果未确认，请核对草稿，已停止后续写入');error.unconfirmed=true;throw error; }
            check();
            if (result?.contextChanged) { const error=Error('聊天或输入焦点已变化，已停止写入');error.contextChanged=true;throw error; }
            if (result?.unconfirmed) { const error=Error('写入结果未确认，请核对草稿，已停止后续写入');error.unconfirmed=true;throw error; }
            return result;
        } finally { live = false; clearTimeout(deadline); if(globalThis.__btTrustedWriteCheck === guard)globalThis.__btTrustedWriteCheck=previous; }
    }

    // Empty pastes can be accepted without deleting a text or image emoji.
    // Give the editor's own selection deletion a chance to commit first.
    async function clearSelectedDraft(el, current) {
        if (!btSite.syncSelection?.(el)) {
            const data=new DataTransfer();
            data.setData('text/plain','');
            if (el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true})) &&
                current() && document.activeElement===el) document.execCommand('delete');
            return;
        }
        const selected=window.getSelection();
        if (document.activeElement!==el || selected?.rangeCount!==1 || selected.isCollapsed ||
            !el.contains(selected.anchorNode) || !el.contains(selected.focusNode)) throw Error('草稿选区已变化');
        const {anchorNode,anchorOffset,focusNode,focusOffset}=selected;
        const before=readSendEditor(el,'raw');
        if (before==null) throw Error('无法读取原草稿');
        el.dispatchEvent(new InputEvent('beforeinput',{
            inputType:'deleteContentBackward',bubbles:true,cancelable:true,composed:true
        }));
        await Promise.resolve();
        // A cancelled event is not a receipt. Only retry the original, still
        // selected draft. A changed selection may belong to the next user edit.
        if (readSendEditor(el,'raw')!==before || !current() || document.activeElement!==el ||
            selected.anchorNode!==anchorNode || selected.anchorOffset!==anchorOffset ||
            selected.focusNode!==focusNode || selected.focusOffset!==focusOffset) return;
        document.execCommand('insertText',false,'');
    }
    let writeTarget = null;
    async function forceSetText(el, text, allowIdleMenu=false, targetHan=false, handoff=null) {
        if(leaksChinese(text) && safeComposer?.accepts(el) && !(targetHan && hanOk(text)))
            throw Error('安全框不写入中文原文，请先翻译');
        const seq = gate.revision();
        writeTarget = clean(text);
        try { return await writeEditor(el, text, seq, allowIdleMenu, handoff); }
        finally { writeTarget = null; handoff?.restore(); }
    }
    async function writeEditor(el, text, seq, allowIdleMenu, handoff) {
        const target = clean(text);
        const safeWrite = watchComposer(el,allowIdleMenu);
        const owner = {epoch, config:configRev, mark:stamp(el)};
        let ownsFocus = false;
        const initialDraft = value(el);
        const checkRetry = () => {
            check();
            if (composing || (value(el) !== initialDraft && !same(el,target))) {
                throw Object.assign(Error('草稿已变化，已停止写入'),{contextChanged:true});
            }
            return true;
        };
        const check = () => {
            if (seq !== gate.revision()) throw Object.assign(Error('输入已变化'),{contextChanged:true});
            if (!safeWrite()) throw Object.assign(Error('引用或弹窗已变化，已停止写入'),{contextChanged:true});
            if (editor !== el || !el.isConnected || !visible(el) || epoch !== owner.epoch || configRev !== owner.config || stamp(el) !== owner.mark) throw Error('聊天或输入框已变化，已停止写入');
            if (ownsFocus && document.activeElement !== el && !el.contains(document.activeElement) && !handoff?.active()) throw Error('输入焦点已变化，已停止写入');
        };
        check();
        if (handoff){
            handoff.borrow();
            // Allow Lexical to commit its focus update before selecting the draft.
            await Promise.resolve();
        }else el.focus();
        ownsFocus = true; checkRetry();
        if (el.matches('textarea,input')) {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (!setter) throw Error('当前输入框不支持可靠写入');
            setter.call(el, target);
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: target }));
            handoff?.restore();
            return verifyWritten(el, target, check, handoff?.confirmCommit);
        }
        // Some controlled inputs append programmatic edits instead of replacing the draft.
        if (!handoff && btSite.trustedWrite) {
            try {
                el.focus();
                const r = await trustedReplace(el, target, check);
                if (r && r.ok) for (const d of [80, 160, 260, 360]) { await sleep(d); check(); if (same(el, target)) break; }
            } catch (error) { if (error?.unconfirmed || error?.contextChanged) throw error; check(); }
            check();
            if (same(el, target)) return verifyWritten(el,target,check);
        }
        const selectEditor = () => {
            checkRetry();
            if (handoff && document.activeElement!==el) handoff.borrow();
            else el.focus();
            checkRetry();
            if(handoff && initialDraft && btSite.selectDraft?.(el))return;
            const range = document.createRange();
            range.selectNodeContents(el);
            const selection = window.getSelection();
            selection.removeAllRanges(); selection.addRange(range);
            // Lexical / Draft (Messenger) track their own selection; execCommand selectAll syncs it so
            // the next paste/insert replaces the draft instead of appending to it.
            try { document.execCommand('selectAll'); } catch {}
        };
        if(handoff && !initialDraft && btSite.syncSelection?.(el) && el.firstElementChild?.matches('p:only-child')){
            // A root selection can insert a new paragraph before the empty one.
            const selection=window.getSelection();
            selection.collapse(el.firstElementChild,0);
            document.dispatchEvent(new Event('selectionchange'));
            checkRetry();
        }else if(initialDraft && btSite.syncSelection?.(el)){
            // Lexical updates its model selection on selectionchange. Pasting
            // before that event can append to an existing emoji or old draft.
            const controller=new AbortController();
            try{
                const changed=new Promise(resolve=>document.addEventListener('selectionchange',resolve,{once:true,signal:controller.signal}));
                selectEditor();
                // Never leave keyboard focus in the web editor across an input task.
                if(handoff){
                    document.dispatchEvent(new Event('selectionchange'));
                    await Promise.resolve();
                }
                else if(!await Promise.race([changed,sleep(350)]))throw Error('编辑器没有确认选区');
                checkRetry();
                const selection=window.getSelection();
                if(selection?.rangeCount!==1 || selection.isCollapsed || !el.contains(selection.anchorNode) ||
                    !el.contains(selection.focusNode) || value(el)!==initialDraft)
                    throw Error('无法完整选中原草稿');
                // Selection.toString doubles paragraph breaks and can omit image emoji.
                // Verify text boundaries and atomic nodes in the actual range instead.
                const range=selection.getRangeAt(0);
                const nodes=document.createTreeWalker(el,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
                for(let n=nodes.nextNode();n;n=nodes.nextNode()){
                    if(n.nodeType===3 ? n.length && (range.comparePoint(n,0) || range.comparePoint(n,n.length)) :
                        n.matches('img,[contenteditable=false],[data-lexical-decorator]') && !selection.containsNode(n,false))
                        throw Error('无法完整选中原草稿');
                }
            }finally{controller.abort();}
        }else selectEditor();
        if (!target) {
            if (!allowIdleMenu || !btSite.syncSelection?.(el)) document.execCommand('delete');
            else await clearSelectedDraft(el,checkRetry);
            if(handoff){await Promise.resolve();handoff.restore();}
            return verifyWritten(el, target, check);
        }
        if(handoff?.replaceLines){
            if(initialDraft || readSendEditor(el,'visible')!=='')throw Error('网页草稿已变化');
            el.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertReplacementText',
                data:target,bubbles:true,cancelable:true,composed:true}));
            await Promise.resolve();
            handoff.restore();
            return verifyWritten(el,target,check,handoff.confirmCommit);
        }
        // If the site's editor took the paste (preventDefault), it applies it on its own schedule:
        // wait for it instead of also inserting, or a late paste lands on top of our text
        // (and can bring the translation back after the message was sent).
        let sitePasted = false;
        try {
            const dt = new DataTransfer();
            dt.setData('text/plain', target);
            sitePasted = !el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        } catch {}
        if(handoff){await Promise.resolve();handoff.restore();}
        if (await waitForPaste(el,target,check,sitePasted,handoff?.confirmCommit)) return true;
        // The site can still commit a cancelled paste after the last poll.
        // Retrying here can dispatch once and restore the body after sending.
        if (sitePasted) throw Object.assign(Error('网页尚未确认粘贴，请核对草稿后重试'), {unconfirmed:true});
        // Some editors drop a single programmatic insert; retry a couple of times before giving up so a
        // transient failure doesn't force the "译文未稳定写入" copy fallback.
        for (let attempt = 0; attempt < 3; attempt++) {
            selectEditor();
            document.execCommand('insertText', false, target);
            if(handoff){await Promise.resolve();handoff.restore();}
            if (same(el, target) && await verifyWritten(el, target, check, handoff?.confirmCommit)) return true;
            await sleep(60); check();
        }
        // Background keyboard input cannot be scoped to a synchronous focus handoff.
        if (!handoff && !same(el, target)) {
            // Last resort: framework editors (Messenger/Snapchat Lexical, React, …) intercept programmatic
            // edits and append instead of replacing; ask the background to replace via trusted browser-level
            // input (select-all + type), which is indistinguishable from a real user and cannot be rejected.
            try {
                el.focus();
                checkRetry();
                const r = await trustedReplace(el, target, check);
                if (r && r.ok) for (const d of [80, 160, 260, 360]) { await sleep(d); check(); if (same(el, target)) break; }
            } catch (error) { if (error?.unconfirmed || error?.contextChanged) throw error; check(); }
            check();
            if (!same(el, target)) btLog('写入失败', '编辑器 ' + el.tagName + ' cls=' + String(el.className || '').slice(0, 80) + ' aria=' + (el.getAttribute('aria-label') || '').slice(0, 40) + ' host=' + location.hostname + ' 结果长度=' + value(el).length + '/' + target.length);
        }
        check(); return same(el,target) && verifyWritten(el,target,check);
    }
