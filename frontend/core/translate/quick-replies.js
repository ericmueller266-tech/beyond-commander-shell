    // ---- quick replies pane ----
    function replyRows() { return (cfg.productivity?.phrases || []).slice().sort((a, b) => Number(b.pinned) - Number(a.pinned)); }
    async function insertReply(body, andSend) {
        const el = sync() || editors()[0];
        if (!el) return notify('请先打开一个聊天');
        if (draftTask.busy || editorWrites.busy) return notify('输入框正忙，请稍候');
        try { if(safeComposer?.insert(el,body,andSend))return; }
        catch(e){return notify(e.message);}
        const prev = value(el);
        let next;
        try { next = appendPhrase(prev, body); } catch (e) { return notify(e.message); }
        const writer = editorWrites.begin();
        try {
            el.focus();
            if (!await forceSetText(el, next)) throw Error('填入未稳定，请核对输入框');
            observed = value(el); editRev++; translated = null; review = null;
            draftHistory.remember(prev, clean(next));
            cancelConfirm(); cancelReverse();
        } catch (e) { notify(e.message); return; }
        finally { writer.close(); }
        gate.remember(el);
        if (andSend) { if (needsTranslation(value(el))) void translateDraft(el, true); else act(el); return; }
        notify('已填入输入框' + (needsTranslation(value(el)) ? '，按 Enter 翻译' : '，按 Enter 发送') + '；Ctrl+Z 撤销');
        scheduleReverse(); schedulePreview();
    }
