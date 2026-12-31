    // ---- live preview: translate while typing so Enter is instant ----
    function previewAllowed() {
        if (cfg.livePreview === false || cfg.draft === 'off') return false;
        return FREE_LANES.includes(cfg.draft) || cfg.previewPaid === true;
    }
    function clearPreview() {
        previewTask.clear();
        if (previewLine && !previewLine.hidden) previewLine.hidden = true;
    }
    function schedulePreview() {
        clearPreview();
        if (composing || !previewAllowed()) return;
        previewTask.schedule(runPreview);
    }
    function showPreview(text, state) {
        if (!previewLine) return;
        previewText.textContent = text;
        previewLine.dataset.state = state;
        previewLabel.textContent = state === 'ok' ? (cfg.sendMode==='shortcut'?'译文预览 · '+(cfg.translateShortcut||'F8')+' 使用':cfg.sendMode === 'direct' ? '译文预览 · Enter 发送' : '译文预览 · Enter 使用') : '译文预览';
        previewLine.hidden = false;
        anchorStrip();
    }
    function runPreview() {
        const el = sync(), text = value(el);
        if (!el || btSite.requiresInline?.(el) || !text || composing || draftTask.busy || editorWrites.busy || document.hidden || text.length > 3000 || !previewAllowed() || !needsTranslation(text)) return;
        const s = snapshot(el), contextMessages = usesContext(cfg.draft) ? getRecentContext(el, cfg.translationContext) : [];
        const job = request(text, cfg.lang, 'draft', false, contextMessages);
        // On inline sites only native edits reach this preview path.
        if (btSite.nativeEdit) {
            const to = cfg.lang, variant = webVariant('draft',text,to,contextMessages);
            job.matchesEdit = key => key === variant && cfg.lang === to && valid(s);
        }
        let reusable = false;
        previewTask.attach(job); ensureUI();
        showPreview('翻译中…', 'wait');
        job.promise.then(out => {
            if (!previewTask.owns(job) || !valid(s)) return;
            const bad = typeof out !== 'string' || !out.trim() || (!hanOk(out) && leaksChinese(out)) || isRefusal(out, text) || (isAIProvider(cfg.draft) && looksLikeAnswer(out, text));
            reusable = !bad && !!job.matchesEdit;
            showPreview(bad ? '这次预览不像正常译文，请按翻译键重试' : out, bad ? 'bad' : 'ok');
        }).catch(e => {
            if (previewTask.owns(job) && valid(s) && !/已取消/.test(e?.message || '')) showPreview('预览失败：' + (e?.message || '未知错误') + '（可按翻译键重试）', 'bad');
        }).finally(() => { if (!reusable) previewTask.release(job); });
    }
