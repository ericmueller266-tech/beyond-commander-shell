    // A native write changes the body. Keep the original recipient, quote and
    // attachment checks bound to the same gesture until final dispatch.
    function snapshot(el = editor, exactText = false, safe = el && watchComposer(el)) {
        return { el, safe, epoch, chatRevision, rev: editRev, mark: stamp(el), url: location.href,
            raw: el && readSendEditor(el,"raw"), exactText,
            text: exactText ? readSendEditor(el,'visible') : value(el), config: configRev };
    }
    function valid(s) {
        sync();
        return !!s && s.el === editor && visible(s.el) && s.safe() && s.epoch === epoch && s.rev === editRev &&
            s.mark === stamp(s.el) && s.config === configRev && s.url === location.href && s.text === (s.exactText ? readSendEditor(s.el,'visible') : value(s.el)) && s.raw === readSendEditor(s.el,"raw");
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
