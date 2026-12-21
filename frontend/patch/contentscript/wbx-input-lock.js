// Standalone at document_start so a failed translator or guard cannot enable the page.
(() => {
    'use strict';
    if(globalThis.__btEarlySendLock)return;
    globalThis.__btEarlySendLock=true;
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
function chatPage(target) {
        const host = location.hostname, path = location.pathname;
        if (/^\/(?:login|accounts\/login|signup|register|checkpoint)(?:\/|$)/i.test(path)) return false;
        if (document.querySelector('input[type="password"]') && !target?.closest?.('footer,[data-testid*=compose],[class*=composer i]')) return false;
        if(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname))return (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?messages\/[^/]+/i.test(location.pathname))&&!!target?.closest?.('form.csms-chat-composer-frame');
        if (host === 'web.whatsapp.com') return !!document.querySelector('#side,#pane-side,#main,footer [contenteditable],[data-testid*=compose],[data-testid*=caption]');
        if (host === 'www.messenger.com' || host === 'web.snapchat.com') return true;
        if (host === 'www.facebook.com') return path.startsWith('/messages/') || !!target?.closest?.('[role="dialog"] [role="textbox"],[role="dialog"] footer,footer[role="dialog"],[role=dialog] [aria-label*="message" i]');
        if (host.endsWith('instagram.com')) return path.startsWith('/direct/') || !!target?.closest?.('[role="dialog"] [role="textbox"],[role="dialog"] footer,footer[role="dialog"],[role=dialog] [aria-label*="message" i]');
        if (host === 'voice.google.com') return path.includes('/messages');
        if (host === 'www.textnow.com') return path.startsWith('/messaging');
        if (host === 'www.snapchat.com') return path.startsWith('/web');
        return /^(?:www\.)?pof\.com$/.test(host) && (/message|inbox|conversation/i.test(path) || !!document.querySelector('#conversation-message-list,ul[title="message list"]'));
    }
    // 保护没就绪时只拦“会把内容发出去”的操作：输入框里按回车、点发送按钮、提交表单
    const SEND_WORDS = /send|发送|傳送|送信|enviar|envoyer|senden|invia|보내기|전송/i;
    function sendLike(target) {
        const b = target?.closest?.('button,[role="button"],input[type="submit"]');
        if (!b) return false;
        if(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(location.hostname))return b.matches('form.csms-chat-composer-frame > .csms-chat-composer-frame__action:last-child button.csms-chat-composer-action--active');
        const words = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-icon'), b.getAttribute('data-testid'), b.value, b.textContent];
        for (const c of b.querySelectorAll('[aria-label],[data-icon],[data-testid],title')) words.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'), c.tagName === 'title' ? c.textContent : '');
        return b.matches('input[type="submit"],button[type="submit"]') || words.some(w => SEND_WORDS.test(String(w || '').slice(0, 80)));
    }
    function risky(e, target) {
        if (unknownSend(target)) return true;
        if (e.type === 'submit') return [...target.querySelectorAll('textarea,[contenteditable],[role=textbox],input[type=text]')].some(n=>!nonChat(n)&&!waContactControl(n));
        if (e.type.startsWith('key') && sendLike(target)) return true;
        if (e.type==='beforeinput' && /^insert(Paragraph|LineBreak)$/.test(e.inputType) || e.type.startsWith('key') && e.key!==' ') return !!target?.closest?.('[contenteditable]:not([contenteditable="false"]),textarea,input,[role="textbox"]') &&
            // BT_INPUT_LOCK_SEARCH_V1：搜索框不算
            !target.closest('[role="search"],#side,#pane-side,input[type="search"],[aria-label*="search" i],[aria-label*="搜索"],[aria-label*="搜尋"],[placeholder*="search" i],[placeholder*="搜索"],[placeholder*="搜尋"],[data-testid*="search" i]');
        if (/^(?:pointer|mouse|touch|click)/.test(e.type)) {
            const button=target.closest?.('button,[role=button],input[type=submit]');
            return sendLike(target) || !!button?.closest('footer,[data-testid*=compose],[data-testid*=caption],[class*=composer i]') &&
                !/emoji|表情|attach|附件|cancel|取消|close|关闭|更多|menu/i.test([button.ariaLabel,button.title,button.textContent].join(' '));
        }
        return false;
    }
    function ready(name) {
        return !document.dispatchEvent(new Event(name, {cancelable:true}));
    }
    function protect(e) {
        const target = e.composedPath?.()[0] || e.target;
        if (!chatPage(target) || nonChat(target) || waContactControl(target) || editingField(e)) return;
        if (e.type.startsWith('key') && e.key !== 'Enter' && e.code!=='Enter' && e.code!=='NumpadEnter' && e.key !== ' ') return;
        // 注入版：指挥舱断开（异常退出等）时补丁的翻译、存储都不工作了，也锁住。扩展版没有运行时，不查这一项
        const hostOk = !globalThis.__btRuntime?.hostAlive || globalThis.__btRuntime.hostAlive();
        if (hostOk && globalThis.__btSendGate && ready('bt-strict-send-guard-ready') && ready('bt-strict-translator-ready')) {
            document.getElementById('bt-input-lock-status')?.remove();
            try { globalThis.__btSendGate(e); return; } catch { /* fall through to the independent lock */ }
        }
        if (!risky(e, target)) return;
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
})();
