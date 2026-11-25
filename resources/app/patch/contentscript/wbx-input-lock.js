// Standalone at document_start so a failed translator or guard cannot enable the page.
(() => {
    'use strict';
    function chatPage(target) {
        const host = location.hostname, path = location.pathname;
        if (/^\/(?:login|accounts\/login|signup|register|checkpoint)(?:\/|$)/i.test(path)) return false;
        if (document.querySelector('input[type="password"]')) return false;
        if (host === 'web.whatsapp.com') return !!document.querySelector('#side,#pane-side,#main,[contenteditable="true"],[role="textbox"],textarea');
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
        // 注入版：指挥舱断开（异常退出等）时补丁的翻译、存储都不工作了，也锁住。扩展版没有运行时，不查这一项
        const hostOk = !globalThis.__btRuntime?.hostAlive || globalThis.__btRuntime.hostAlive();
        if (hostOk && ready('bt-strict-send-guard-ready') && ready('bt-strict-translator-ready')) {
            document.getElementById('bt-input-lock-status')?.remove();
            return;
        }
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
        const lockText = hostOk ? '发送保护尚未就绪，聊天操作已锁住。请等待加载或刷新此页。' : '与指挥舱的连接断开了，聊天操作已锁住，防止中文误发。请确认指挥舱正在运行；几秒内没恢复就刷新此页。';
        const shown = document.getElementById('bt-input-lock-status');
        if (shown) { if (shown.textContent !== lockText) shown.textContent = lockText; return; }
        if (!document.body) return;
        const note = document.createElement('div');
        note.id = 'bt-input-lock-status';
        note.setAttribute('role','alert');
        note.textContent = lockText;
        note.style.cssText = 'position:fixed;bottom:24px;left:20px;background:#8b1d27;color:white;padding:12px;z-index:2147483647;pointer-events:none';
        document.body.append(note);
    }
    for (const event of ['beforeinput','paste','drop','keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) {
        window.addEventListener(event, protect, {capture:true,passive:false});
    }
})();
