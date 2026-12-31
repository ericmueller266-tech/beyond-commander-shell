    function googleOptions(t) {
        const base = 'https://translate.googleapis.com/translate_a/single';
        // 原文明确是中文时告诉谷歌（很短的中文自动识别偶尔会错）；其余交给谷歌自动识别
        const params = TC.googleQuery(t.text, t.to, TC.sourceHint(t.text));
        // 短文本走 GET；长文本改 POST，避免 URL 过长
        if (params.length < 1800) return { method: 'GET', url: `${base}?${params}` };
        return { method: 'POST', url: base, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data: params };
    }

    // ===== 换渠道要用户同意 =====
    // 选的渠道没翻成时，不再自动把消息发给别的服务商：先告诉用户原因，并问要不要改用微软 / 谷歌。
    // 用户在这个网页里点了“改用××”，这个网页之后都可以用它兜底；同意只记在内存里，刷新网页后恢复原来的选择。
    // 点了“不用”：这个网页里不再自动弹出同一个问题（不然每条消息没翻成都会再弹一次）；要用可以在右侧“翻译”里直接选，或刷新网页后再选。
    const CHANNEL_LABEL = { hymt: '腾讯混元', edge: '微软翻译', google: '谷歌翻译', ai: 'AI 通道' };
    const VENDOR = { edge: '微软', google: '谷歌' };
    const consent = { edge: false, google: false }, declined = { edge: false, google: false };
    let consentAsk = null, consentDraft = null;
    const lastChannel = new Map();
    function noteChannel(task, used) {
        const key = task.which + ':' + task.provider;
        if (lastChannel.get(key) === used) return;
        lastChannel.set(key, used);
        btLog('翻译通道', '[' + task.which + '] 选的=' + task.provider + ' 实际用=' + used);
    }
    function needConsent(t, from, to, why) {
        if (t.done) return;
        clearTimeout(t.timer); t.transport = null;
        const e = Error((CHANNEL_LABEL[from] || from) + '没翻成：' + String(why || '原因不明').replace(/[。.]+$/, ''));
        e.consent = { from, to, why };
        finish(t, e);
        askConsent(e.consent);
    }
    function askConsent(c) {
        if (!c || consent[c.to] || declined[c.to] || consentAsk?.to === c.to) return;
        consentAsk = c;
        ensureUI();
        if (!consentBox) return;
        consentText.textContent = (CHANNEL_LABEL[c.from] || '所选通道') + '这次没翻成（' + String(c.why || '原因不明').replace(/[。.]+$/, '') + '）。\n' +
            '要改用' + CHANNEL_LABEL[c.to] + '吗？改用后，这个网页里要翻译的内容会发给' + VENDOR[c.to] + '（第三方服务）；刷新网页后恢复原来的选择。' +
            (c.from === 'hymt' ? '\n只想在本机翻译：在指挥舱首页下载并启动“腾讯混元”。' : '');
        btLog('翻译通道', CHANNEL_LABEL[c.from] + '不可用，询问是否改用' + VENDOR[c.to]);
        consentYes.textContent = '改用' + CHANNEL_LABEL[c.to];
        consentBox.hidden = false;
    }
    function acceptConsent() {
        const c = consentAsk; consentAsk = null;
        if (consentBox) consentBox.hidden = true;
        if (!c) return;
        consent[c.to] = true;
        btLog('翻译通道', '用户同意改用' + VENDOR[c.to]);
        notify('这个网页先改用' + CHANNEL_LABEL[c.to] + '，刷新网页后恢复原来的选择');
        // 刚才没翻成的消息重新翻；没翻成的输入框内容重新翻（只翻、不发送）
        for (const r of records.values()) if (r.failed) r.sig = -1;
        scheduleScan();
        const draft = consentDraft; consentDraft = null;
        if (draft && valid(draft)) translateDraft(draft.el, false);
    }
    function declineConsent() {
        const c = consentAsk; consentAsk = null; consentDraft = null;
        if (consentBox) consentBox.hidden = true;
        if (!c) return;
        declined[c.to] = true;
        btLog('翻译通道', '用户选择不改用' + VENDOR[c.to]);
        notify('这个网页不再问；要用' + CHANNEL_LABEL[c.to] + '可以在右侧“翻译”里直接选');
    }
    // 通道选择处说明内容会发到哪里（本机 / 哪家第三方）
    function laneDestination(provider) {
        if (!provider || provider === 'off') return '';
        if (provider === 'hymt') return '在这台电脑上翻译，不上传';
        if (provider === 'edge' || provider === 'google') return '要翻译的内容会发给' + VENDOR[provider] + '（第三方服务）';
        if (isCustomProvider(provider)) {
            let host = '';
            try { host = new URL(cfg.profiles?.[provider]?.baseUrl || '').host; } catch {}
            return '要翻译的内容会发给你填的接口' + (host ? '（' + host + '）' : '') + '（第三方服务）';
        }
        return '要翻译的内容会发给 ' + ((PROVIDERS.find(([id]) => id === provider) || [])[1] || provider) + '（第三方服务）';
    }
