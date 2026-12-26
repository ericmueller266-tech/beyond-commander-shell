    const buttonFor = (el, clicked) => clicked && composerAdapter.captionButton(el, clicked) ||
        composerAdapter.findSendButton(el) || composerAdapter.captionButton(el);
    function askConfirm() {
        pending = snapshot(); ensureUI();
        confirmation.textContent = '再次按 Enter 或点击发送；改字、Esc、切换聊天取消（5 秒内）';
        confirmation.hidden = false;
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(cancelConfirm, 5000);
    }
    // 发送前检查网络：断网时网站会把消息挂着转圈，恢复后才补发（可能发晚、发重、或发进已经切走的聊天）。
    // 断网就不发，原文 / 译文留在输入框里，等网络恢复再按发送。
    const offline = () => navigator.onLine === false;
    const OFFLINE_MSG = '网络已断开，这条没有发出（内容还在输入框里）。请检查网络或代理，恢复后再发送。';
