// Standalone at document_start so a failed translator or guard cannot enable the page.
(() => {
    'use strict';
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
        if (!chatPage(target) || waContactControl(target)) return;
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
