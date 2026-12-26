    // BT_CANTONESE_V1：发送语言是粤语时，刚翻好、写进输入框后一个字没改的粤语译文可以发（别的带汉字的照样拦）
    // BT_JAPANESE_SEND_V1
    const hanTarget = () => cfg.lang === 'yue' || cfg.lang === 'ja';
    const hanOk = text => cfg.lang === 'zh-CN' || cfg.lang === 'yue' || (cfg.lang === 'ja' && /[\u3040-\u30ff]/.test(String(text || '')));
    function echoedHan(source,text) { return hanTarget() && leaksChinese(text) && clean(source)===clean(text); }
    function yueDraftOk(text) { return hanTarget() && !echoedHan(lastOriginal,text) && !!translated?.verified && valid(translated) && !!lastTranslated && clean(text) === lastTranslated; }
    const leakBlocked = text => leaksChinese(text) && !yueDraftOk(text);
    document.addEventListener('bt-verify-translated-han', e => { const el = composerAdapter.editorAt(e.target); if (el && yueDraftOk(value(el))) e.preventDefault(); }, true);
    // A previous installation's per-site override must never authorize a send.
    const allowChineseOriginal = () => cfg.lang === 'zh-CN';
    let manualDraft = null;

    function manualMatches(button) {
        return manualDraft && manualDraft.button===button && strictGuardReady() &&
            valid(manualDraft.snapshot) && buttonFor(manualDraft.snapshot.el)===button;
    }
    document.addEventListener('bt-verify-manual-intent', e => {
        if (manualMatches(e.target)) e.preventDefault();
    },true);
    function strictGuardReady() {
        return !document.dispatchEvent(new Event('bt-strict-send-guard-ready', { cancelable: true }));
    }
    const guardUnavailable = '发送保护尚未就绪，已锁住发送。请重新加载补丁和聊天页。';
    function needsReview() {
        const r=currentReview();
        return !!r && !r.checked && (r.warnings || (r.warnings=translationChecks(r.original,r.translated,r.language))).length>0;
    }
