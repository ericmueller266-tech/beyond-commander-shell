    // A visibility change can restart the clock during an asynchronous
    // refresh. Repaint the new panel without losing the existing timer.
    function startTimer() {
        if (collapsed || document.hidden) return;
        clock();
        timeInterval ??= setInterval(clock, 1000);
    }

    function stopTimer() {
        clearInterval(timeInterval);
        timeInterval = null;
    }

    function collapsePanel() {
        collapsed = true;
        panel?.classList.add('collapsed');
        stopTimer();
        flushSession();
        syncCrmState();
    }
    // Beyond 侧边栏：右侧“客户”按钮通过事件打开/收起本面板；面板状态写在 <html data-bt-crm> 上，用于停靠布局。
    function syncCrmState() {
        const root = document.documentElement, v = collapsed ? '' : 'open';
        if ((root.getAttribute('data-bt-crm') || '') === v) return;
        if (v) root.setAttribute('data-bt-crm', v); else root.removeAttribute('data-bt-crm');
        try { document.dispatchEvent(new CustomEvent('bt-crm-state', { detail: v })); } catch {}
    }
    document.addEventListener('bt-crm-command', e => {
        const cmd = e.detail;
        try { ensureUI(); } catch { return; }
        if (!panel) return;
        const open = cmd === 'open' || (cmd === 'toggle' && collapsed);
        if (open === !collapsed) return;
        if (open) { collapsed = false; panel.classList.remove('collapsed'); refresh(); syncCrmState(); }
        else collapsePanel();
    });
