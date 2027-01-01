    function boot() {
        if (!document.body) return;
        // R48：别的浏览器（经指挥舱同步）或别的标签页改了正在看的这个客户：没在编辑就当场换成最新的，不用重新打开
        let extTimer=0;
        refreshActiveContact=()=>{
            clearTimeout(extTimer);extTimer=setTimeout(()=>{
                const s=session;if(!s||collapsed||document.hidden)return;
                if(crmSessionBusy(s.key))return;
                if(JSON.stringify(normalizeContact(loadAll()[s.key]))===JSON.stringify(s.base))return;
                sessions.delete(s.key);session=null;refresh();
            },300);
        };
        ensureUI();
        updateToggleVisibility();
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

        new MutationObserver(changes=>{
            if(waKeyMemo && changes.some(m=>m.attributeName==='data-id' && waRoot?.contains(m.target)))waKeyMemo=null;
            // A hidden page still invalidates the contact key. Visibility restoration
            // will refresh the panel, including any sidebar changes.
            if(document.hidden || changes.every(m=>m.target.closest?.('[data-tr-owned],#wa-crm-panel,[data-crm-overlay]')))return;
            onDomChange();
        }).observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-id','href','title','datetime','data-timestamp','data-time']});
        // Typing in the composer and chat-list reshuffles cannot switch the open chat: skip them.
        new MutationObserver(changes=>{
            const hasId=n=>n.nodeType===1 && (n.hasAttribute('data-id') || n.querySelector('[data-id]'));
            if(waKeyMemo && changes.some(m=>waRoot?.contains(m.target) &&
                ([...m.addedNodes].some(hasId)||[...m.removedNodes].some(hasId))))waKeyMemo=null;
            if(document.hidden)return;
            if(changes.some(m=>!m.target.closest?.('[data-tr-owned],#wa-crm-panel,[data-crm-overlay],[contenteditable]:not([contenteditable="false"]),footer,#pane-side,#side,[role="navigation"]')))onDomChange();
        }).observe(document.body, { subtree: true, childList: true });
        window.addEventListener('pagehide', () => { flushSession(); });
        window.addEventListener('beforeunload', e => {
            flushSession();
            if (drafts.size || [...sessions.keys()].some(crmSessionBusy)) { e.preventDefault(); e.returnValue = ''; }
        });

        document.addEventListener('visibilitychange',()=>{
            if(document.hidden){stopTimer();flushSession();}
            else{onDomChange();startTimer();}
        });
        setInterval(() => {
            if(!globalThis.document || document.hidden)return;
            ensureUI();
            updateToggleVisibility();
            onDomChange();
        }, 2000);
    }
