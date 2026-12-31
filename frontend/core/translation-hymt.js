    const HY_WAIT_MAX = 25000;
    // GM.xmlHttpRequest 包成公共代码要的 post(url, body, ms)：超时、连不上、取消时抛出带 name 的错误
    function gmPost(t, url, body, timeout) {
        return new Promise((resolve, reject) => {
            if (t.done) return reject(Object.assign(Error('已取消'), { name: 'AbortError' }));
            t.transport = GM.xmlHttpRequest({
                method: 'POST', url, headers: { 'Content-Type': 'application/json' }, timeout, data: JSON.stringify(body),
                onload: res => resolve({ status: res.status, text: res.responseText || '' }),
                onerror: () => reject(Object.assign(Error('连不上'), { name: 'NetworkError' })),
                ontimeout: () => reject(Object.assign(Error('超时'), { name: 'TimeoutError' })),
                onabort: () => reject(Object.assign(Error('已取消'), { name: 'AbortError' }))
            });
        });
    }
    function startHymt(t) {
        const context = t.contextMessages || [];
        const fallback = why => { if (t.done) return; t.lostContext = context.length > 0; failStep(t, '腾讯混元', why); t.hymtWhy = why; clearTimeout(t.timer); t.transport = null; startRequest(t); };
        const skipped = stepSkip('hymt'); if (skipped) return fallback(skipped);
        const queuedAt = Date.now();
        hyRun(t, release => {
            if (t.version !== configRev) { release(); return queueMicrotask(() => finish(t, Error('已取消'))); }
            if (t.done) return release();
            // 排队太久（别的消息还在算）：用户在这个网页里同意过改用微软，这条就先用微软；没同意就接着等混元（不算没翻成，也不弹提示）
            if (t.laneName !== 'draft' && Date.now() - queuedAt > HY_WAIT_MAX && consent.edge) { release(); return fallback('混元正忙（前面还有消息在翻）'); }
            const timeout = TC.hymtTimeout(t.text);
            TC.hymtTranslate({ text: t.text, to: t.to, context, terms: (() => { try { return matchedTerms(cfg.productivity, t.text, t.to).map(r => [r.source, r.target || r.source]); } catch { return []; } })(), post: (url, body, ms) => gmPost(t, url, body, ms), timeoutMs: timeout }).then(r => {
                release();
                if (t.done) return;
                if (r.ok) { t.lostContext = r.lostContext === true; stepOk('hymt'); noteChannel(t, 'hymt'); finish(t, null, r.text); return; }
                if (r.status === 503) { stepFail('hymt', 8000, '混元模型刚才还在加载'); return fallback('模型还在加载：指挥舱刚启动时要等几秒到几十秒'); }
                if (r.status) stepFail('hymt', 10000, '混元模型服务刚才报错（' + r.status + '）');
                fallback(r.error);
            }, e => {
                release();
                if (t.done) return;
                if (e?.name === 'AbortError') return finish(t, Error('已取消'));
                if (e?.name === 'TimeoutError') { stepFail('hymt', 20000, '混元模型刚才 ' + Math.round(timeout / 1000) + ' 秒没翻完'); return fallback(Math.round(timeout / 1000) + ' 秒没翻完：这台电脑跑它太慢，或者正忙'); }
                stepFail('hymt', 15000, '混元模型刚才连不上');
                fallback('连不上（127.0.0.1:8991）：模型还没下载或没启动。在指挥舱首页点“腾讯混元”');
            });
        });
    }
