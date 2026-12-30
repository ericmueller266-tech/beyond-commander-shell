    // Heartbeats also repair a replaced rail. Compare the live properties so
    // unchanged pages don't trigger site observers, and stale nodes still heal.
    function reflectRail(node,key,value) {
        if (node && node[key] !== value) node[key] = value;
    }

    function paintWebRail(label=webLabel()){
        const id=editor?.isConnected && !btSite.pendingThread?.(context) && (messageRules.hasThread?.() ?? true) ? cfg.lang : null;
        const language=id && (LANGS.find(([value])=>value===id)?.[1] || id);
        const brand=rail?.querySelector('.bt-rail-brand');
        paintRailLanguage(brand,id,LANGS);
        paintRailLanguage(tab?.querySelector('.bt-rail-language'),id,LANGS,true);
        reflectRail(brand,'title',(language?'发送语言 · '+language:'出海指挥舱')+' · '+label.title+' · '+BT_UI_VERSION);
        reflectRail(tab,'title','展开侧边栏 · '+label.title+(language?' · '+language:''));
    }
    function paintWebEnvironment(){
        const label=webLabel();
        paintWebRail(label);
        reflectRail(rail?.dataset,'workspaceColor',label.color);
        if(bar){
            reflectRail(bar.dataset,'workspaceColor',label.color);
            const n=bar.querySelector('.bt-ws-name');
            reflectRail(n,'textContent',label.title);
        }
        reflectRail(tab?.dataset,'color',label.color);
    }

    function paintMetrics() {
        for (const lane of LANES) {
            const node = barRefs[lane]?.st;
            if (!node) continue;
            const provider = cfg[lane], m = metrics.get(lane + ':' + provider);
            const label = provider === 'off' ? '' : !m ? '未测速'
                : m.status === 'running' ? '翻译中 · ' + ((performance.now() - m.start) / 1000).toFixed(1) + '秒'
                : m.status === 'done' ? (m.ms / 1000).toFixed(2) + '秒'
                : m.status === 'memory' ? '人工修订' : m.status === 'cache' ? '缓存'
                : m.status === 'queued' ? '排队中'
                : m.status === 'timeout' ? '超时' : '失败';
            reflectRail(node,'textContent',label);
            const samples=recentChannelSamples.get(lane+':'+provider)||[];
            const summary=samples.length?'本页最近 '+samples.length+' 次 · 所选通道成功率 '+Math.round(100*samples.filter(x=>x.ok).length/samples.length)+'% · 平均 '+(samples.reduce((s,x)=>s+x.ms,0)/samples.length/1000).toFixed(2)+' 秒':'';
            reflectRail(node,'title',provider==='off'?'':[summary,m?.why].filter(Boolean).join('\n'));
            reflectRail(node.dataset,'state',provider === 'off' || !m ? '' : ['running', 'done', 'memory', 'cache', 'queued'].includes(m.status) ? m.status : 'fail');
        }
    }

    // Reset the top inset left by older toolbar layouts.
    function syncToolbarHeight() {
        const root = document.documentElement;
        if (root.style.getPropertyValue('--ct-bar-h') !== '0px') root.style.setProperty('--ct-bar-h', '0px');
    }


    function conversationVisible() { return messageRules.conversationVisible?.() ?? true; }
    function applyBar() {
        const active = composerAdapter.active() && conversationVisible();
        reflectRail(ui,'hidden',!active);
        const on = active && !cfg.barCollapsed;
        const root = document.documentElement;
        if (root.classList.contains('bt-railed') !== on) root.classList.toggle('bt-railed', on);
        if (root.classList.contains('ct-has-bar')) root.classList.remove('ct-has-bar');
        const docScroll = on && (document.scrollingElement?.scrollHeight || 0) > innerHeight + 4;
        if (root.classList.contains('bt-docscroll') !== docScroll) root.classList.toggle('bt-docscroll', docScroll);
        reflectRail(rail,'hidden',!on);
        reflectRail(tab,'hidden',!active || on);
        paintDock();
        syncToolbarHeight();
    }


    function syncBar() {
        settings?.refreshChannelSummary?.();
        paintWebRail();
        if (!bar?.isConnected) return;
        for (const lane of LANES) {
            const refs = barRefs[lane];
            if (!refs) continue;
            const chosen = Array.from(refs.sel.options).some(o=>o.value===cfg[lane]) ? cfg[lane] : 'off';
            reflectRail(refs.sel,'value',chosen);
            if (refs.dest) reflectRail(refs.dest,'textContent',laneDestination(cfg[lane]));
        }
        if (barLang && barLang.value !== cfg.lang) barLang.value = cfg.lang;
        refreshSendMode?.();
        paintMetrics();
    }

    function paintDock() {
        if (!dock) return;
        const on = !!cfg.dockOpen && !cfg.barCollapsed && composerAdapter.active() && conversationVisible();
        if (on && cfg.dockTab === 'translate' && !bar) buildTranslationPane();
        if (dock.hidden === on) dock.hidden = !on;
        const root = document.documentElement;
        if (root.classList.contains('bt-dock-open') !== on) root.classList.toggle('bt-dock-open', on);
        const title = DOCK_TABS[cfg.dockTab] || '';
        if (dockTitle && dockTitle.textContent !== title) dockTitle.textContent = title;
        for (const [id, pane] of Object.entries(dockPanes)) { const hide = id !== cfg.dockTab; if (pane.hidden !== hide) pane.hidden = hide; }
        for (const [id, b] of Object.entries(railBtns)) {
            // 小窗和模拟输入各自管理开关，面板重绘不能清掉它们的状态。
            if (id === 'googleTranslate' || id === 'replyClock') continue;
            const pressed = String(DOCK_TABS[id] ? on && cfg.dockTab === id : id === 'media' ? root.classList.contains('bt-media-open') : id === 'crm' ? crmOpen() : false);
            if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed);
        }
    }
