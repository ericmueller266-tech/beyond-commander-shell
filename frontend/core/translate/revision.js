    // A native write changes the body. Keep the original recipient, quote and
    // attachment checks bound to the same gesture until final dispatch.
    function snapshot(el = editor, exactText = false, safe = el && watchComposer(el)) {
        const state={ el, safe, epoch, chatRevision, rev: editRev, mark: stamp(el), url: location.href, exactText };
        if (exactText) {
            const pair=readSendEditor(el,'draftPair');
            state.raw=pair?.raw ?? null;
            state.text=pair?.text ?? null;
        } else {
            state.raw=el && readSendEditor(el,'raw');
            state.text=value(el);
        }
        state.config=configRev;
        return state;
    }
    // Bind the checked text and raw body to one synchronous read. The host
    // verification and the fresh final dispatch checks are separate boundaries.
    function captureWritten(el, expected, safe) {
        const state=snapshot(el,true,safe);
        if (state.text!==expected || state.raw==null) throw Error();
        observed=clean(state.text);
        state.rev=++editRev;
        return state;
    }
    function valid(s) {
        sync();
        if (!s || s.el !== editor || !visible(s.el) || !s.safe() || s.epoch !== epoch || s.rev !== editRev ||
            s.mark !== stamp(s.el) || s.config !== configRev || s.url !== location.href) return false;
        if (!s.exactText) return s.text === value(s.el) && s.raw === readSendEditor(s.el,'raw');
        const pair=readSendEditor(s.el,'draftPair');
        return !!pair && s.text === pair.text && s.raw === pair.raw;
    }
    function changed() {
        if (writing) return;
        const text = value(editor);
        if (text === observed) return;
        editRev++; observed = text; translated = null;review=null;productivity?.invalidate();
        cancelConfirm(); cancelReverse(!text);
        if (text && reverseText && reverseBox && !reverseBox.hidden) reverseText.textContent = '等待输入完成…';
        outgoing?.cancel(); outgoing = null;
        if (recovery) recovery.hidden = true;
        scheduleReverse(); schedulePreview();
    }
    function scheduleReverse() { clearTimeout(reverseTimer); if (!composing) reverseTimer = setTimeout(() => runReverse(), 750); }
    function needsTranslation(text) {
        return cfg.draft !== 'off' && plainDraft(text) === null && !(translated && valid(translated));
    }
