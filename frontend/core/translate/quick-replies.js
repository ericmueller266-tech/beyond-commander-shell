    // ---- quick replies pane ----
    function replyRows() { return (cfg.productivity?.phrases || []).slice().sort((a, b) => Number(b.pinned) - Number(a.pinned)); }
    function replyTarget(el=sync()) {
        return el && JSON.stringify([epoch,configRev,stamp(el),messageRules.sendRecipient(el)]);
    }
    async function insertReply(body, andSend, target) {
        const el = sync() || editors()[0];
        if (!el) return notify('请先打开一个聊天');
        if (andSend && target!==replyTarget(el)) return notify('聊天已切换或设置已变化，请重新选择回复');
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
            if (andSend && target!==replyTarget()) throw Error('聊天已切换或设置已变化，请重新选择回复');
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
