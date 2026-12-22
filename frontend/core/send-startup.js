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
function unknownSend(target) {
    if (!target?.closest || target.closest('button,[role=button],input,textarea,[contenteditable],[role=textbox]')) return false;
    const candidate=target.closest('[tabindex],[onclick],[aria-label],[data-icon],[data-testid],[class*="send" i]');
    if (!candidate || !candidate.closest('footer,form,[class*="composer" i],[data-testid*="compose"],[role=dialog]')) return false;
    const label=[candidate.ariaLabel,candidate.title,candidate.dataset.icon,candidate.dataset.testid,
        candidate.getAttribute('class'),candidate.childElementCount?null:candidate.textContent].join(' ');
    return /(?:^|[\s_-])send|发送|傳送|送信|enviar/i.test(label) &&
        !/verification|code|验证码|驗證碼|phone|关联|登录/i.test(label);
}
function chatPage(target) {
        const host = location.hostname, path = location.pathname;
        if (/^\/(?:login|accounts\/login|signup|register|checkpoint)(?:\/|$)/i.test(path)) return false;
        if (document.querySelector('input[type="password"]') && !target?.closest?.('footer,[data-testid*=compose],[class*=composer i]')) return false;
        return btSite.chatPage(target, false);
    }
    // 保护没就绪时只拦“会把内容发出去”的操作：输入框里按回车、点发送按钮、提交表单
    const SEND_WORDS = /send|发送|傳送|送信|enviar|envoyer|senden|invia|보내기|전송/i;
    function sendLike(target) {
        const b = target?.closest?.('button,[role="button"],input[type="submit"]');
        if (!b) return false;
        if (btSite.isSend) return btSite.isSend(b);
        const words = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-icon'), b.getAttribute('data-testid'), b.value, b.textContent];
        for (const c of b.querySelectorAll('[aria-label],[data-icon],[data-testid],title')) words.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'), c.tagName === 'title' ? c.textContent : '');
        return b.matches('input[type="submit"],button[type="submit"]') || words.some(w => SEND_WORDS.test(String(w || '').slice(0, 80)));
    }
    function risky(e, target) {
        if (unknownSend(target)) return true;
        if (e.type === 'submit') return [...target.querySelectorAll('textarea,[contenteditable],[role=textbox],input[type=text]')].some(n=>!nonChat(n)&&!contactControl(n));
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
    function protect(e) {
        const target = e.composedPath?.()[0] || e.target;
        if (!chatPage(target) || nonChat(target) || contactControl(target) || editingField(e)) return;
        if (e.type.startsWith('key') && e.key !== 'Enter' && e.code!=='Enter' && e.code!=='NumpadEnter' && e.key !== ' ') return;
        // 注入版：指挥舱断开（异常退出等）时补丁的翻译、存储都不工作了，也锁住。扩展版没有运行时，不查这一项
        const hostOk = !globalThis.__btRuntime?.hostAlive || globalThis.__btRuntime.hostAlive();
        if (hostOk && globalThis.__btSendGate && ready('bt-strict-send-guard-ready') && ready('bt-strict-translator-ready')) {
            document.getElementById('bt-input-lock-status')?.remove();
            try { globalThis.__btSendGate(e); return; } catch { /* fall through to the independent lock */ }
        }
        if (!risky(e, target)) return;
        if (window !== window.top && window.frameElement && !target.closest?.('footer,form,[role=dialog],[data-testid*=compose],[class*=composer i]') &&
            !sendLike(target) && !unknownSend(target) && !/message|caption|消息|配文/i.test([target.ariaLabel,target.placeholder].join(' '))) return;
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
        const lockText = hostOk ? '发送保护还在加载，这条先没发出去（打字不受影响）。稍等几秒再发；一直这样就刷新此页。' : '与指挥舱的连接断开了，这条先没发出去，防止中文误发。请确认指挥舱正在运行；几秒内没恢复就刷新此页。';
        const shown = document.getElementById('bt-input-lock-status');
        if (shown) { if (shown.textContent !== lockText) shown.textContent = lockText; return; }
        if (!document.body) return;
        const note = document.createElement('div');
        note.id = 'bt-input-lock-status';
        note.setAttribute('role','alert');
        note.textContent = lockText;
        note.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;max-width:min(560px,calc(100vw - 32px));background:rgba(24,28,38,.96);color:#f5f7fb;border-radius:12px;border-left:4px solid #f5a524;box-shadow:0 10px 30px rgba(0,0,0,.28);font:13.5px/1.6 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;padding:11px 16px;bottom:24px;pointer-events:none';
        document.body.append(note);
    }
    for (const event of ['beforeinput','paste','drop','keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) {
        window.addEventListener(event, protect, {capture:true,passive:false});
    }
