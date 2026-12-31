    // R35：翻译失败记录。每一步（腾讯混元 → 微软免费 → 谷歌免费 / 所选通道）为什么没成都记下来，只记原因和字数，不记聊天内容。
    const btFailKey = 'bt:fail:' + location.host;
    let btFailBuf = [], btFailTimer = 0;
    function failStep(t, step, why) { (t.trail ||= []).push(step + '：' + String(why).replace(/\s+/g, ' ').slice(0, 160)); }
    function failRecord(task, outcome) {
        // R46：靠后备通道翻出来、而且这次只是“刚失败过、先跳过”的：不再每条记一笔（第一次真正失败时已经记过了）。
        // 默认用腾讯混元后，没下载混元的话每条消息都会走这一步，不拦会把 300 条记录很快挤满。
        if (/后备通道成功/.test(outcome) && (task.trail || []).length && (task.trail || []).every(s => /这次先跳过/.test(s))) return;
        btFailBuf.push({ t: Date.now(), v: BT_UI_VERSION, lane: task.which, provider: task.provider, to: task.to, han: /[\u4e00-\u9fff]/.test(task.text || ''), len: (task.text || '').length, outcome, trail: (task.trail || []).slice(0, 8) });
        if (btFailBuf.length > 100) btFailBuf.splice(0, btFailBuf.length - 100);
        if (!btFailTimer) btFailTimer = setTimeout(failFlush, 2000);
    }
    async function failFlush() {
        clearTimeout(btFailTimer); btFailTimer = 0;
        const add = btFailBuf; btFailBuf = [];
        if (!add.length) return;
        try { const cur = (await chrome.storage.local.get(btFailKey))[btFailKey]; await chrome.storage.local.set({ [btFailKey]: (Array.isArray(cur) ? cur : []).concat(add).slice(-300).map(btPrivacy.failure) }); } catch {}
    }
    let lastSendGestureAt = 0;
    const leakSeen = new Set();
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && e.target?.closest?.('[contenteditable]:not([contenteditable="false"]),textarea,input')) lastSendGestureAt = Date.now(); }, true);
    const SEND_HINT = /send|发送|submit|enviar|senden|envoyer/i;
    document.addEventListener('click', e => {
        const b = e.target?.closest?.('button,[role="button"]'); if (!b) return;
        if (b.type === 'submit' || SEND_HINT.test([b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-testid'), b.querySelector?.('[data-icon]')?.getAttribute('data-icon'), b.textContent].join(' ').slice(0, 300))) lastSendGestureAt = Date.now();
    }, true);
    function checkLeak(el, src) {
        try {
            const now = Date.now();
            if (now - lastSendGestureAt > 15000 || !leaksChinese(src) || leakSeen.has(src)) return;
            if (getSenderLabel(el) !== '我') return;
            leakSeen.add(src); if (leakSeen.size > 200) leakSeen.clear();
            btLog('中文外发', '检测到一条含中文的自己发出的消息（' + src.length + ' 字）');
        } catch {}
    }
    async function btExportFailures() {
        try {
            await failFlush();
            const all = await chrome.storage.local.get(null), pad = n => String(n).padStart(2, '0'), d = new Date();
            const LANE = { draft: '输入', bubble: '消息', reverse: '回翻' };
            const lines = ['出海指挥舱 翻译失败记录（不含聊天内容）', '版本：UI ' + BT_UI_VERSION, '导出时间：' + d.toLocaleString('zh-CN'), '导出页面：' + location.host,
                '本站设置：输入=' + btPrivacy.provider(cfg.draft) + ' 消息=' + btPrivacy.provider(cfg.bubble) + ' 回翻=' + btPrivacy.provider(cfg.reverse) + ' 发送语言=' + btPrivacy.language(cfg.lang),
                '说明：每条 = 时间、哪一类、选的通道、翻成什么语言、原文是否含中文和字数、结果；下面缩进的是每一步没成的原因。', ''];
            let n = 0;
            for (const [k, v] of Object.entries(all).sort()) {
                if (!k.startsWith('bt:fail:') || !Array.isArray(v) || !v.length) continue;
                lines.push('==== ' + (k.endsWith('·客户')?'客户':k.endsWith('后台')?'后台':'翻译') + '（' + v.length + ' 条）');
                for (const e of v.map(btPrivacy.failure)) {
                    lines.push(new Date(e.t).toLocaleString('zh-CN') + ' v' + e.v + ' ' + (LANE[e.lane] || e.lane) + ' 通道=' + e.provider + ' →' + e.to + ' 原文' + (e.han ? '含中文' : '不含中文') + ' ' + e.len + ' 字  ' + e.outcome);
                    for (const s of e.trail || []) lines.push('    ' + btRedact(s));
                }
                lines.push(''); n += v.length;
            }
            if (!n) lines.push('（暂无失败记录）');
            const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }));
            const a = make('a', null, ui); a.href = url; a.download = '出海指挥舱-翻译失败记录-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.txt';
            a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
            notify('翻译失败记录已导出（' + n + ' 条），在浏览器的下载文件夹里');
        } catch (e) { notify('导出失败记录失败：' + e.message); }
    }
