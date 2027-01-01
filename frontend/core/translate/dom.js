    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const asElement = n => n instanceof Element ? n : n?.parentElement;
    // 同时忽略「WhatsApp 客户跟进」脚本的面板和弹层，避免把客户备注当聊天草稿翻译/回翻
    const ownedSelector = '[data-tr-owned], #wa-crm-panel, #wa-crm-toggle, [data-crm-overlay]';
    const own = n => !!asElement(n)?.closest(ownedSelector);
    const clean = t => String(t || '').replace(/[\u200b\ufeff]/g, '').trim();
    const value = el => clean(readSendEditor(el,'visible') ?? el?.value ?? el?.innerText ?? '');
    // 这里只判断网页是否结束回填。空白归一化会丢失换行差异，发送前仍须逐字核对正文。
    const normText = t => String(t || '').normalize('NFC').replace(/[\u200b-\u200d\u2060\ufeff\ufe0e\ufe0f]/g, '').replace(/[\u00a0\u202f\u3000]/g, ' ').replace(/\s+/g, ' ').trim();
    const richText = el => {
        if (!el) return '';
        if ('value' in el) return el.value;
        let out = '';
        const walk = n => {
            if (n.nodeType === 3) { out += n.data; return; }
            if (n.nodeType !== 1) return;
            const t = n.tagName;
            if (t === 'IMG') { out += n.getAttribute('alt') || ''; return; }
            if (t === 'BR') { out += '\n'; return; }
            for (const c of n.childNodes) walk(c);
            if (/^(P|DIV|LI)$/.test(t)) out += '\n';
        };
        walk(el); return out;
    };
    const same = (el, target) => { const b = normText(target); return normText(value(el)) === b || normText(richText(el)) === b; };
    // This helper checks for a layout box only. CSS opacity and visibility
    // belong to the stricter candidate and send checks.
    const visible = el => !!el?.isConnected && !el.closest('[hidden],[aria-hidden="true"]') &&
        ((typeof HTMLElement==='function' && el instanceof HTMLElement && Element.prototype.checkVisibility?.call(el)) ||
            el.getClientRects().length > 0);
    const onScreen = el => {
        if (!visible(el)) return false;
        const r = el.getBoundingClientRect();
        return r.bottom > -200 && r.top < innerHeight + 200 && r.right > 0 && r.left < innerWidth;
    };
    const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    const make = (tag, text, parent) => {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        parent?.append(el);
        return el;
    };
    const button = (text, parent, fn) => {
        const b = make('button', text, parent);
        b.type = 'button';
        b.addEventListener('click', fn);
        return b;
    };
