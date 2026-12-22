    // After a send the composer empties. If the exact text we just sent comes back on its own
    // within a few seconds (a late paste / editor re-sync), clear it so it is not sent twice.
    // If the composer never empties, the send failed and the text is left alone.
    function watchSentEcho(el, sentText) {
        const chatAtSend=epoch,markAtSend=stamp(el),settingsAtSend=configRev;
        if (!sentText) return;
        let emptied = false, typed = false;
        const started = Date.now();
        const onKey = e => { if (e.key !== 'Enter' && e.key !== 'Shift') typed = true; };
        el.addEventListener('keydown', onKey, true);
        const tick = async () => {
            if (!el.isConnected || typed || el!==editor || epoch!==chatAtSend || configRev!==settingsAtSend || stamp(el)!==markAtSend || Date.now() - started > 4000) return el.removeEventListener('keydown', onKey, true);
            const now = value(el);
            if (!now) emptied = true;
            // R36：输入框里出现了别的内容（右键粘贴、点快捷回复等，不经过键盘）= 你已经在写下一条：不再盯着。
            // 不然紧接着再发一条译文相同的消息（比如连发两次“好的”），会被当成“重复出现的译文”清掉、发不出去。
            else if (now !== sentText) typed = true;
            else if (emptied && now === sentText && !writing && !outgoing) {
                el.removeEventListener('keydown', onKey, true);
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
            if((matched||e.key==='Enter')&&composerAdapter.editorAt(e.target)){
                if(editingGesture(e)||composing)return;
                stop(e);
                if(e.repeat||!e.isTrusted)return;
                const field=sync(e.target);
                if(!field||!(e.target===field||field.contains(e.target)))return;
                if(!matched)return notify('快捷键模式：请按 '+(cfg.translateShortcut||'F8')+' 翻译，核对后点击发送');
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
        if (own(e.target) || gate.accepted.has(e)) return;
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
        const el = sync(e.target);
        if (el?.contains(e.target)) { composing = true; cancelConfirm(); cancelReverse(!value(el)); clearPreview(); outgoing?.cancel(); outgoing = null; }
    }, true);
    document.addEventListener('compositionend', e => {
        const el = sync(e.target);
        if (el?.contains(e.target)) {
            composing = false;
            changed();
            if (e.isTrusted) gate.remember(el);
            scheduleReverse();
            schedulePreview();
        }
    }, true);
    window.addEventListener('popstate', invalidate);
    window.addEventListener('hashchange', invalidate);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) { invalidate(); flushBubbleCache(); }
        else { sync(); scheduleReverse(); scheduleScan(); }
    });
