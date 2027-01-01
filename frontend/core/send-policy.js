    // BT_CANTONESE_V1：发送语言是粤语时，刚翻好、写进输入框后一个字没改的粤语译文可以发（别的带汉字的照样拦）
    // BT_JAPANESE_SEND_V1
    const hanTarget = () => cfg.lang === 'yue' || cfg.lang === 'ja';
    const hanOk = text => cfg.lang === 'zh-CN' || cfg.lang === 'yue' || (cfg.lang === 'ja' && /[\u3040-\u30ff]/.test(String(text || '')));
    function echoedHan(source,text) { return hanTarget() && leaksChinese(text) && clean(source)===clean(text); }
    function yueDraftOk(text) { return hanTarget() && !echoedHan(draftHistory.original,text) && !!translated?.verified && valid(translated) && !!draftHistory.result && clean(text) === draftHistory.result; }
    const leakBlocked = text => leaksChinese(text) && !yueDraftOk(text);
    // A previous installation's per-site override must never authorize a send.
    const allowChineseOriginal = () => cfg.lang === 'zh-CN';
    let manualDraft = null;
    // A pending recipient hides the previous chat's language in the rail,
    // but its preference is still in memory until the new session resolves.
    const pendingChineseTarget = text => allowChineseOriginal() && btSite.pendingThread?.(context) && leaksChinese(text);
    const pendingLanguageMessage = '会话尚未确认，不能沿用之前的中文发送设置。请核对会话和发送语言后重试。';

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
