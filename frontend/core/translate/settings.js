    function closeDock() {
        if (!cfg.dockOpen) return;
        cfg.dockOpen = false; save(); paintDock();
    }
    // The CRM panel (wbx-crm.js) shares the dock slot: opening one closes the other.
    document.addEventListener('bt-crm-state', e => {
        if(e.detail==='open')globalThis.closeBeyondMediaDraft?.();
        if (e.detail === 'open' && cfg.dockOpen) { cfg.dockOpen = false; save(); }
        paintDock(); anchorStrip();
    });

    function setLang(v) {
        sync();
        if (!LANGS.some(([c]) => c === v) || v === cfg.lang) return;
        cfg.lang = v; saveCfg(); scheduleReverse(); scheduleScan(); schedulePreview(); syncBar(); paintWebEnvironment();
    }
    function setSendMode(v, say = false) {
        if (!SEND_MODES.some(([id]) => id === v)) return;
        const key=webChatKey();
        if(key && stamp(editor)===context && context!=='wa:pending'){
            cfg.defaultSendMode??=cfg.sendMode;
            (cfg.chatSendModes??={})[key]=v;
        }else cfg.defaultSendMode=v;
        if(cfg.sendMode!==v)invalidate();cfg.sendMode = v; save(); cancelConfirm(); syncBar();
        if (say) notify('回车发送方式：' + SEND_MODES.find(([id]) => id === v)[1]);
    }
