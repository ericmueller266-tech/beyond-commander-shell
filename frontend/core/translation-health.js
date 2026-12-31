    // ===== 失效自检：网站改版导致输入框或消息没被接管时，明确提示，而不是悄悄失效 =====
    const health = { context: '', field: null, composerMissSince: 0, bubbleMissSince: 0, dismissed: '', box: null };
    function visibleEl(n) { try { return !!n && n.isConnected && n.getClientRects().length > 0 && !n.closest('[data-tr-owned]'); } catch { return false; } }
    // An unrecognised search box or attachment caption is not a failed chat composer.
    function pageComposer() {
        const selector = messageRules.composerSelector;
        for (const el of document.querySelectorAll(selector)) {
            if (!visibleEl(el) || el.closest('#ct-ui,[hidden],[aria-hidden="true"],[role="dialog"],[role="search"],nav,aside,header,#pane-side')) continue;
            const label = [el.getAttribute('aria-label'),el.getAttribute('placeholder'),el.getAttribute('data-placeholder')].filter(Boolean).join(' ');
            if (/search|搜索/i.test(label)) continue;
            if (messageRules.primaryComposer?.(el) || /message|消息|发信|发言/i.test(label)) return el;
        }
        return null;
    }
    function pageLooksLikeThread(composer) {
        // Require authored message text in the active conversation. Generic rows also include
        // dates, encryption banners, contact lists, attachment controls and empty states.
        const pane = messageRules.pane(composer);
        if (!pane) return false;
        const rowSelector = messageRules.rows;
        for (const row of pane.querySelectorAll(rowSelector)) {
            if (!visibleEl(row) || !onScreen(row)) continue;
            const body = row.querySelector('[data-pre-plain-text] .selectable-text,.msg-text,.message-text,.msg-body,[data-testid="selectable-text"],.text,.content,[data-message-text]');
            if (!body || !visibleEl(body) || body.closest('time,button,[role="status"],[role="note"],[data-tr-owned]')) continue;
            const txt = original(body);
            if (txt && txt.length > 1 && /\p{L}/u.test(txt) && !UI_LABEL.test(txt)) return true;
        }
        return false;
    }
    function showHealth(code, text) {
        if (health.dismissed === code) return;
        ensureUI();
        if (!health.box) {
            health.box = make('div', null, ui); health.box.id = 'ct-health'; health.box.className = 'ct-panel'; health.box.setAttribute('role', 'alert');
        }
        if (health.box.dataset.code === code && !health.box.hidden) return;
        health.box.dataset.code = code; health.box.textContent = '';
        make('b', '⚠ 翻译自检', health.box);
        make('div', text, health.box);
        const row = make('div', null, health.box); row.className = 'ct-health-actions';
        button('导出页面结构', row, () => btExportStructure());
        button('复制诊断', row, async () => {
            const info = JSON.stringify({ code, host: location.hostname, path: location.pathname.slice(0, 60), composer: !!pageComposer(), adapter: !!sync(), records: records.size, bubble: cfg.bubble, draft: cfg.draft, ua: navigator.userAgent.slice(0, 120), time: new Date().toISOString() });
            try { await GM_setClipboard(info); notify('诊断信息已复制'); } catch { notify(info); }
        });
        button('本次不再提示', row, () => { health.dismissed = code; health.box.hidden = true; });
        health.box.hidden = false;
        console.warn('[BT-HEALTH]', code, btRedact(text));
    }
    function clearHealth(code) { if (health.box && !health.box.hidden && health.box.dataset.code === code) health.box.hidden = true; }
    function checkHealth() {
        if (document.hidden) return;
        try {
            const now = Date.now(), adopted = sync(), composer = pageComposer();
            const field = adopted || composer, mark = stamp(field);
            if (health.context !== mark || health.field !== field) {
                health.composerMissSince = health.bubbleMissSince = 0;
                if (health.box) health.box.hidden = true;
                health.context = mark; health.field = field;
            }
            // 1) 页面有输入框，但翻译没接管
            if (composer && !adopted && cfg.draft !== 'off') {
                health.composerMissSince ||= now;
                if (now - health.composerMissSince > 15000) showHealth('composer', '当前聊天的输入翻译尚未就绪。可复制诊断信息。');
            } else { health.composerMissSince = 0; clearHealth('composer'); }
            // 2) 聊天里有消息，但一条都没被识别
            if (adopted && cfg.bubble !== 'off' && records.size === 0 && pageLooksLikeThread(adopted)) {
                const none = candidates().size === 0;
                if (none) { health.bubbleMissSince ||= now; if (now - health.bubbleMissSince > 20000) showHealth('bubble', '当前聊天有可见的文字消息，气泡翻译仍未识别。可复制诊断信息。'); }
                else { health.bubbleMissSince = 0; clearHealth('bubble'); }
            } else { health.bubbleMissSince = 0; clearHealth('bubble'); }
        } catch (e) { console.warn('[BT-HEALTH] check failed', btRedact(e)); }
    }
