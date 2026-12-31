    function dockOpenTab() { return dock && !dock.hidden ? cfg.dockTab : ''; }
    function crmOpen() { return document.documentElement.getAttribute('data-bt-crm') === 'open'; }
    function crmCommand(cmd) { try { document.dispatchEvent(new CustomEvent('bt-crm-command', { detail: cmd })); } catch {} }
    function openDock(tabId, opts = {}) {
        globalThis.closeBeyondMediaDraft?.();
        if (!DOCK_TABS[tabId]) tabId = 'translate';
        if (cfg.barCollapsed) setBarCollapsed(false);
        if (!opts.keep && cfg.dockOpen && cfg.dockTab === tabId && dockOpenTab()) { closeDock(); return; }
        const changed = !cfg.dockOpen || cfg.dockTab !== tabId;
        cfg.dockOpen = true; cfg.dockTab = tabId;
        if (changed) save();
        if (crmOpen()) crmCommand('close');
        paintDock();
        if (tabId === 'replies') { if (changed) { replyState.replyQuery = ''; replyState.replySel = 0; } renderRepliesPane(opts.focus); }
        else if (tabId === 'listen') renderListenPane();
        else { paintMetrics(); if (opts.focus) setTimeout(() => barRefs.draft?.sel.focus(), 0); }
    }
