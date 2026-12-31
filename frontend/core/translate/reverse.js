    const {runReverse, cancelReverse, scheduleReverse} = createReversePreview();
    function createReversePreview() {
        let reverseTimer, reverseJob = null, reverseToken = 0, reverseKey = '';
        function cancelReverse(hide = true) {
            clearTimeout(reverseTimer); reverseToken++; reverseKey = '';
            reverseJob?.cancel(); reverseJob = null;
            if (hide && reverseBox && !reverseBox.hidden) reverseBox.hidden = true;
        }
        function scheduleReverse() {
            clearTimeout(reverseTimer);
            // Disabled previews need no delayed editor lookup or layout. If a
            // preference changed while a request was live, retire it now.
            if (cfg.reverse === 'off') {
                const shown = reverseBox && !reverseBox.hidden;
                if (shown || reverseJob || reverseKey) cancelReverse();
                if (shown) anchorStrip();
                return;
            }
            if (!composing) reverseTimer = setTimeout(() => runReverse(), 750);
        }
        function runReverse(force = false) {
            const el = sync();
            const text = safeComposer?.reverseSource(el) ?? value(el);
            if (cfg.reverse === 'off' || !el || !text || composing || draftTask.busy || document.hidden ||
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
        return {runReverse, cancelReverse, scheduleReverse};
    }
