    function isSearch(el) {
        return !!el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]') ||
            /search|搜索|搜尋/i.test([el.getAttribute('aria-label'), el.getAttribute('data-placeholder')].join(' '));
    }

    function editors() { return composerAdapter.editors(); }

    function choose(target) { return composerAdapter.findComposer(target, editor); }
    function stamp(el) { return composerAdapter.getContactKey(el); }

    function sync(target, expected) {
        const next = choose(target);
        const mark = stamp(next);
        // Some sites reuse the same editable for a new message and for editing an old one.
        const surface = btSite.editDialog?.(next) || null;
        // Native sends recheck the recipient independently. Defer unrelated URL
        // and preference updates, but switch a safe field before its next input.
        if (next && next === editor && surface === editSurface && (mark !== context || editorUrl !== location.href) &&
            gate.verifying() && !safeComposer?.accepts(next)) return expected ? null : editor;
        if (next !== editor || mark !== context || surface !== editSurface || editorUrl !== location.href) {
            const restoreDraft=safeComposer?.switchChat(next,mark,editor,context,editSurface);
            editSurface=surface;
            editorUrl=location.href;
            if (next) chatRevision++;
            invalidate();
            editor = next; context = mark; observed = value(next); editRev++;applyWebSessionPreferences();
            paintWebRail();
            restoreDraft?.();
            scheduleReverse(); schedulePreview(); anchorStrip();
            if(expected)return null;
        }
        // A write may only use the recipient observed during this very check.
        // Never reuse the previous mark across a deferred or completed switch.
        if(expected && expected.mark!==mark)return null;
        return editor;
    }
