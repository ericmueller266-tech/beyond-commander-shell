    // 重复文字也可能是新草稿。无按键的输入、快捷回复和新译文都应终止旧回填观察。
    const echoWatches = new WeakMap();
    function stopEchoWatch(el) {
        echoWatches.get(el)?.abort();
        echoWatches.delete(el);
    }
    function watchSentEcho(el, sentText) {
        stopEchoWatch(el);
        const chatAtSend=epoch,markAtSend=stamp(el),settingsAtSend=configRev;
        if (!sentText) return;
        const controller = new AbortController();
        echoWatches.set(el, controller);
        const options = {capture:true, signal:controller.signal};
        let emptied = false;
        const started = Date.now();
        el.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== 'Shift') stopEchoWatch(el);
        }, options);
        for (const type of ['beforeinput','paste','compositionstart'])
            el.addEventListener(type, e => { if (e.isTrusted) stopEchoWatch(el); }, options);
        const tick = async () => {
            if (controller.signal.aborted) return;
            if (!el.isConnected || el!==editor || epoch!==chatAtSend || configRev!==settingsAtSend || stamp(el)!==markAtSend || Date.now() - started > 4000) return stopEchoWatch(el);
            const now = value(el);
            if (!now) emptied = true;
            else if (now !== sentText) return stopEchoWatch(el);
            else if (emptied && now === sentText && !writing && !outgoing) {
                stopEchoWatch(el);
                writing = true;
                try { if (await forceSetText(el, '')) { observed = ''; editRev++; translated = null; notify('已发送；输入框里重复出现的译文已清除'); } }
                finally { writing = false; }
                return;
            }
            setTimeout(tick, 150);
        };
        setTimeout(tick, 150);
    }


    function protectWithoutMain(e) {
        if (contactControl(e.target) || nonChat(e.target) || editingField(e)) return;
        if (own(e.target)) return;
        if (e.type.startsWith('key') && e.key !== 'Enter') return;
        if (btSite.approved?.(e) || strictGuardReady() || !composerAdapter.active()) return;
        if (btSite.nativeInput?.(e)) return;
        const selector = 'textarea,input:not([type]),input[type="text"],[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
        const el = asElement(e.composedPath?.()[0] || e.target)?.closest(selector);
        if (el && (isSearch(el) || el.closest('nav') || /recipient|收件人/i.test(el.getAttribute('placeholder') || ''))) return;
        const isForm = e.type === 'submit' && editors().some(field => e.target.contains(field));
        if (!el && !isForm && !composerAdapter.route(e.target)) return;
        stop(e);
        notify(guardUnavailable);
    }
    for (const event of ['beforeinput', 'paste', 'drop', 'keydown', 'keypress', 'keyup', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'submit']) {
        window.addEventListener(event, protectWithoutMain, true);
    }
    function possibleComposer(target) { return !!composerAdapter.editorAt(target); }

    window.addEventListener('keydown', e => {
        if (gate.accepted.has(e)) return;
        if(cfg.sendMode==='shortcut'&&!own(e.target)&&!contactControl(e.target)){
            const matched=draftChord(e)===(cfg.translateShortcut||'F8');
            if(matched&&composerAdapter.editorAt(e.target)){
                if(editingGesture(e)||composing)return;
                stop(e);
                if(e.repeat||!e.isTrusted)return;
                const field=sync(e.target);
                if(!field||!(e.target===field||field.contains(e.target)))return;
                if(cfg.draft==='off')return notify('请先选择输入翻译通道');
                if(!strictGuardReady())return notify(guardUnavailable);
                return void translateDraft(field,false);
            }
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
            const el = sync(e.target);
            if (el && (e.target === el || el.contains(e.target)) && lastTranslated && value(el) === lastTranslated) {
                stop(e);
                undoTranslation();
                return;
            }
        }

        if (e.key === 'Escape') {
            cancelConfirm(); cancelReply();
            if (settings) { settings.remove(); settings = null; }
            if (appearance) { appearance.remove(); appearance = null; }
            if (dock && !dock.hidden && dock.contains(asElement(e.target))) { closeDock(); sync()?.focus(); }
            return;
        }
        if (btSite.approved?.(e) || e.key !== 'Enter' || own(e.target) || contactControl(e.target)) return;

        if (gate.accepted.delete(e)) return;
        if (composerAdapter.editorAt(e.target) && !editingGesture(e)) stop(e);
    },true);
    window.addEventListener('click',e=>{
        if (own(e.target) || gate.accepted.has(e) || buttonOnlyDialog(e.target)) return;
        const node=asElement(e.target);
        if (btSite.approved?.(e)) return;
        const route = composerAdapter.route(node);
        if (route?.editors.some(el=>value(el))) return stop(e);
        // Unknown buttons and non-text media sends are not text-send intents.
        if (node?.closest('#conversationList,#pane-side,[data-testid="chat-list"]')) invalidate();
        if (appearance && !appearance.contains(e.target) && !rail?.contains(e.target)) { appearance.remove(); appearance = null; }
        if (settings && !settings.contains(e.target) && !bar?.contains(e.target) && !rail?.contains(e.target) && !tab?.contains(e.target)) {
            settings.remove();
            settings = null;
        }
    }, true);


    window.addEventListener('submit',e=>{
        if (!gate.accepted.has(e) && editors().some(el=>e.target.contains(el)&&value(el))) stop(e);
    },true);
    document.addEventListener('focusin', e => { if (!own(e.target)) sync(e.target); }, true);
    document.addEventListener('focusout', e => { if (composing && !own(e.target)) composing = false; }, true);
    document.addEventListener('input', e => {
        if (e.__btTypingOnly || own(e.target) || writing) return;
        // 同一个聊天、同一个输入框里继续打字：不用整页重新找输入框
        const el = editor?.isConnected && editor.contains(e.target) && stamp(editor) === context ? editor : sync(e.target);
        if (el?.contains(e.target)) changed();
    }, true);
    document.addEventListener('compositionstart', e => {
        if (own(e.target)) return;
        const el = sync(e.target);
        if (el?.contains(e.target)) { composing = true; cancelConfirm(); cancelReverse(!value(el)); clearPreview(); outgoing?.cancel(); outgoing = null; }
    }, true);
    document.addEventListener('compositionend', e => {
        if (own(e.target)) return;
        const el = sync(e.target);
        if (el?.contains(e.target)) {
            composing = false;
            changed();
            if (e.isTrusted) gate.remember(el);
            scheduleReverse();
            schedulePreview();
        }
    }, true);
    const routeChange=()=>{if(!gate.verifying())invalidate();};
    window.addEventListener('popstate', routeChange);
    window.addEventListener('hashchange', routeChange);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) { gate.suspend(); flushBubbleCache(); }
        else { sync(); scheduleReverse(); scheduleScan(); }
    });
