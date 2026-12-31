    function runReverse(force = false) {
        const el = sync();
        const text = safeComposer?.reverseSource(el) ?? value(el);
        if (cfg.reverse === 'off' || !el || !text || composing || outgoing || document.hidden ||
            !(/(?!\p{Script=Han})\p{L}/u.test(text) || yueDraftOk(text))) {cancelReverse();anchorStrip();return;}
        const key = JSON.stringify([epoch, editRev, configRev, text]);
        if (!force && key === reverseKey) return;
        cancelReverse(false); reverseKey = key;
        const token = reverseToken;
        const s = snapshot(el);
        ensureUI(); reverseBox.hidden = false; anchorStrip();
        if (text.length > 12000) { reverseText.textContent = '文字过长，请分段回翻'; return; }
        reverseText.textContent = '回翻中…';
        const contextMessages = [];
        const job = request(text, 'zh-CN', 'reverse', force, contextMessages);
        reverseJob = job;
        job.promise
            .then(out => {if(token===reverseToken&&valid(s)){reverseText.textContent=out;if(currentReview()){review.back=out;productivity?.refreshReview();}}})
            .catch(e => { if (token === reverseToken && valid(s)) reverseText.textContent = '回翻失败：' + e.message; })
            .finally(() => { if (reverseJob === job) reverseJob = null; });
    }
