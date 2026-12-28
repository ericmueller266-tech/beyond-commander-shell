// #include adapters/controls.js
function chatPage(target) {
        const path = location.pathname;
        if (/^\/(?:login|accounts\/login|signup|register|checkpoint)(?:\/|$)/i.test(path)) return false;
        if (document.querySelector('input[type="password"]') && !target?.closest?.('footer,[data-testid*=compose],[class*=composer i]')) return false;
        return btSite.chatPage(target, false);
    }
    // 输入和提交分别判断。页面已有草稿时，禁止输入仍不足以防止发送。
    const SEND_WORDS = /forward|转发|轉發|send|发送|傳送|送信|enviar|envoyer|senden|invia|보내기|전송/i;
    function sendLike(target) {
        const b = target?.closest?.('button,[role="button"],input[type="submit"]');
        if (!b) return false;
        // A prefilled edit can be saved before either full guard is ready.
        if (btSite.isSend?.(b) || btSite.isEditConfirm?.(b)) return true;
        const words = [controlDescription(b),b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-icon'), b.getAttribute('data-testid'), b.value, b.textContent];
        for (const c of b.querySelectorAll('[aria-label],[data-icon],[data-testid],title')) words.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'), c.tagName === 'title' ? c.textContent : '');
        return b.matches('input[type="submit"],button[type="submit"]') || words.some(w => SEND_WORDS.test(String(w || '').slice(0, 80)));
    }
    function risky(e, target) {
        if (unknownSend(target)) return true;
        if (e.type === 'submit') return sendLike(e.submitter) || [...target.querySelectorAll('textarea,[contenteditable],[role=textbox],input[type=text]')].some(n=>!nonChat(n)&&!contactControl(n));
        if (e.type.startsWith('key') && sendLike(target)) return true;
        if (e.type==='beforeinput' && /^insert(Paragraph|LineBreak)$/.test(e.inputType) || e.type.startsWith('key') && e.key!==' ') return !!target?.closest?.('[contenteditable]:not([contenteditable="false"]),textarea,input,[role="textbox"]') &&
            // BT_INPUT_LOCK_SEARCH_V1：搜索框不算
            !target.closest('[role="search"],#side,#pane-side,input[type="search"],[aria-label*="search" i],[aria-label*="搜索"],[aria-label*="搜尋"],[placeholder*="search" i],[placeholder*="搜索"],[placeholder*="搜尋"],[data-testid*="search" i]');
        if (/^(?:pointer|mouse|touch|click)/.test(e.type)) {
            const button=target.closest?.('button,[role=button],input[type=submit]');
            return sendLike(target) || !!button?.closest('footer,[data-testid*=compose],[data-testid*=caption],[class*=composer i]') &&
                !/emoji|表情|attach|附件|cancel|取消|close|关闭|更多|menu|gif|sticker|贴纸|voice|mic|语音|录音|相机|camera/i.test([button.ariaLabel,button.title,button.textContent,button.dataset.icon,button.querySelector('[data-icon]')?.dataset.icon].join(' '));
        }
        return false;
    }
    function ready(name) {
        return !document.dispatchEvent(new Event(name, {cancelable:true}));
    }
    const connected=()=>!globalThis.__btRuntime?.hostAlive || globalThis.__btRuntime.hostAlive();
    const operational=()=>connected() && globalThis.__btSendGate && ready('bt-strict-send-guard-ready') && ready('bt-strict-translator-ready');
    function clearOnRecovery(note){
        if(!note.isConnected)return;
        if(operational())note.remove();
        else setTimeout(()=>clearOnRecovery(note),500);
    }
    function protect(e) {
        const target = e.composedPath?.()[0] || e.target;
        const field=textEntry(e) && target?.closest?.(textFieldSelector);
        if (!field && (editingField(e) || e.type.startsWith('key') && e.key !== 'Enter' && e.code!=='Enter' && e.code!=='NumpadEnter' && e.key !== ' ')) return;
        if (!chatPage(target) || nonChat(target) || contactControl(target)) return;
        if (operational()) {
            document.getElementById('bt-input-lock-status')?.remove();
            if(field && e.key!==' ')return;
            try { globalThis.__btSendGate(e); return; } catch { /* fall through to the independent lock */ }
        }
        if (field ? !chatInputArea(field) && (!field.matches('textarea,[contenteditable],[role=textbox]') || btSite.ignoreField?.(field)) : !risky(e, target)) return;
        if (window !== window.top && window.frameElement && !target.closest?.('footer,form,[role=dialog],[data-testid*=compose],[class*=composer i]') &&
            !sendLike(target) && !unknownSend(target) && !/message|caption|消息|配文/i.test([target.ariaLabel,target.placeholder].join(' '))) return;
        pauseTextEntry(e,field);
        const lockText = connected() ? '发送保护正在加载，聊天输入和发送已暂停。提示消失后可继续输入。' : '发送保护已断开，聊天输入和发送已暂停。请检查指挥舱连接。';
        const shown = document.getElementById('bt-input-lock-status');
        if (shown) { if (shown.textContent !== lockText) shown.textContent = lockText; return; }
        if (!document.body) return;
        const note = document.createElement('div');
        note.id = 'bt-input-lock-status';
        note.dataset.trOwned='1';
        note.setAttribute('role','alert');
        note.textContent = lockText;
        note.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;max-width:min(560px,calc(100vw - 32px));background:rgba(24,28,38,.96);color:#f5f7fb;border-radius:12px;border-left:4px solid #f5a524;box-shadow:0 10px 30px rgba(0,0,0,.28);font:13.5px/1.6 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;padding:11px 16px;bottom:24px;pointer-events:none';
        document.body.append(note);
        clearOnRecovery(note);
    }
    for (const event of ['compositionstart','beforeinput','paste','drop','keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) {
        window.addEventListener(event, protect, {capture:true,passive:false});
    }
