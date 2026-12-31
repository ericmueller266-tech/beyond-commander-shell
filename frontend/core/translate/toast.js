    // 提示条不盖住输入框上方的回翻 / 预览栏：那一栏露着时放到它上方
    function placeToast() {
        if (!toast) return;
        const r = strip && !strip.hidden ? strip.getBoundingClientRect() : null;
        const v = r && r.height ? Math.max(132, Math.round(innerHeight - r.top + 8)) + 'px' : '';
        if (toast.style.bottom !== v) toast.style.bottom = v;
    }
    function notify(text) {
        // 断网时的失败提示补一句原因（不然只看到“翻译失败 / 接口未返回”，不知道是网断了）
        if (navigator.onLine === false && /失败|错误|超时|不可用|未返回|无法/.test(String(text)) && !/网络已断开/.test(String(text))) text = String(text) + '（当前网络已断开，请检查网络或代理）';
        if (/失败|错误|无法|未成功|未稳定|超时|异常|已阻止|已拦截|没有|不存在|请先|忙|不像正常/.test(String(text))) btLog('提示', text);
        ensureUI();
        if (!toast) return;
        toast.textContent = text;
        toast.hidden = false; placeToast();
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.hidden = true, 6000);
    }
