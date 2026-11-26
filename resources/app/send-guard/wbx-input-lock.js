// Standalone at document_start so a failed translator or guard cannot enable the page.
(() => {
    'use strict';
    function chatPage(target) {
        const host = location.hostname, path = location.pathname;
        if (/^\/(?:login|accounts\/login|signup|register|checkpoint|two_factor|recover|link|landing|code)(?:[/?#]|$)/i.test(path)) return false;
        if (document.querySelector('input[type="password"]')) return false;
        // 指挥舱自己的面板（翻译、客户跟进）里的输入框不算：不然扫码 / 输入手机号的登录页也被当成聊天页锁住
        if (host === 'web.whatsapp.com') return [...document.querySelectorAll('#side,#pane-side,#main,[contenteditable="true"],[role="textbox"],textarea')]
            .some(el => !el.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]'));
        if (host === 'www.messenger.com' || host === 'web.snapchat.com') return true;
        if (host === 'www.facebook.com') return path.startsWith('/messages/') || !!target?.closest?.('[role="dialog"] [role="textbox"],[role="dialog"] footer');
        if (host.endsWith('instagram.com')) return path.startsWith('/direct/') || !!target?.closest?.('[role="dialog"] [role="textbox"],[role="dialog"] footer');
        if (host === 'voice.google.com') return path.includes('/messages');
        if (host === 'www.textnow.com') return path.startsWith('/messaging');
        if (host === 'www.snapchat.com') return path.startsWith('/web');
        return /^(?:www\.)?pof\.com$/.test(host) && (/message|inbox|conversation/i.test(path) || !!document.querySelector('#conversation-message-list,ul[title="message list"]'));
    }
    function ready(name) {
        return !document.dispatchEvent(new Event(name, {cancelable:true}));
    }
    function protect(e) {
        const target = e.composedPath?.()[0] || e.target;
        if (!chatPage(target)) return;
        if (e.type.startsWith('key') && e.key !== 'Enter' && e.key !== ' ' && e.key?.length !== 1) return;
        if (ready('bt-strict-send-guard-ready') && ready('bt-strict-translator-ready')) {
            document.getElementById('bt-input-lock-status')?.remove();
            return;
        }
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
        if (!document.body || document.getElementById('bt-input-lock-status')) return;
        const note = document.createElement('div');
        note.id = 'bt-input-lock-status';
        note.setAttribute('role','alert');
        note.textContent = '发送保护尚未就绪，聊天操作已锁住。请等待加载或刷新此页。';
        note.style.cssText = 'position:fixed;bottom:24px;left:20px;background:#8b1d27;color:white;padding:12px;z-index:2147483647;pointer-events:none';
        document.body.append(note);
    }
    for (const event of ['beforeinput','paste','drop','keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) {
        window.addEventListener(event, protect, {capture:true,passive:false});
    }
})();
