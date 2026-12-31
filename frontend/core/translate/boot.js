    function boot() {
// #target desktop
   globalThis.__sdSending=()=>!!draftTask.busy;
   globalThis.__sdPending=()=>!!(draftTask.busy||editorWrites.busy||composing);
   globalThis.__sdNotice=notify;
   messageRules.observeConversation();
// #endtarget
        messageRules.refreshLayout?.();
        ensureUI(); sync(); applyBar();void pullWebLibrary();
        document.addEventListener('visibilitychange', () => {
            health.composerMissSince = health.bubbleMissSince = 0;
            if (health.box) health.box.hidden = true;
        });
        setInterval(checkHealth, 5000);
        setInterval(() => { if (!document.hidden && dockOpenTab() === 'translate') paintMetrics(); }, 1000);
        scheduleScan();
        messageRules.setupSidebarResize?.();

        setInterval(() => {
            if (document.hidden) return;
            ensureUI(); sync(); changed(); applyBar(); syncBar(); anchorStrip(); messageRules.fit?.();
            draftConfirmation.invalidateChanged();
            messageRules.setupSidebarResize?.();
        }, 2000);

        let pickerFrame;
        const observer = new MutationObserver(mutations => {
            scheduleHistoryCleanup(mutations);
            if(!document.hidden && messageRules.coverChanged?.(mutations))safeComposer?.layout();
            if(messageRules.picking && strip && (!previewLine?.hidden || !reverseBox?.hidden) && !pickerFrame && mutations.some(m=>!own(m.target)&&m.type==='childList')){
                pickerFrame=requestAnimationFrame(()=>{pickerFrame=0;anchorStrip();});
            }
            if (document.hidden) return;
            const relevant = mutations.some(m => {
                if (own(m.target) || churnOnly(m.target)) return false;
                if (editor && editor.contains(m.target)) return false;   // 输入框里打字不是新消息，不用扫气泡
                if (m.type === 'characterData') return true;
                return [...m.addedNodes, ...m.removedNodes].some(node =>
                    !(node instanceof Element && node.hasAttribute('data-tr-owned')) &&
                    !(node.nodeType === Node.TEXT_NODE && !clean(node.textContent))
                );
            });
            if (relevant) scheduleScan();
        });

        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        document.addEventListener('scroll', scheduleScan, { capture: true, passive: true });
        messageRules.observe?.();
        new MutationObserver(() => {
            if (!cfg.barCollapsed && conversationVisible() && composerAdapter.active() && !document.documentElement.classList.contains('bt-railed')) applyBar();
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

// #target web compat
        document.addEventListener('bt-strict-translator-ready', e => e.preventDefault(), true);
// #endtarget
// #target desktop
        document.addEventListener('bt-strict-translator-ready', e => e.preventDefault(), true);globalThis.__sdBoot=true;
// #endtarget
        window.addEventListener('pagehide', flushBubbleCache);
        window.addEventListener('resize', () => {
            syncToolbarHeight();
            anchorStrip();
            scheduleScan();
        });
    }
