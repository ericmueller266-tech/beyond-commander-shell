    function startEdge(t) {
        const fallback = why => { if (t.done) return; if (typeof why === 'string') { failStep(t, '微软免费', why); t.edgeWhy = why; } clearTimeout(t.timer); t.transport = null; startRequest(t); };
        const skipped = !t.manual && stepSkip('edge'); if (skipped) return fallback(skipped);
        t.transport = GM.xmlHttpRequest({
            method: 'POST',
            // 原文明确是中文时告诉微软；其余交给微软自动识别
            url: TC.EDGE_URL + '?' + TC.edgeQuery(t.to, TC.sourceHint(t.text)),
            headers: { 'Content-Type': 'application/json' },
            data: TC.edgeBody(t.text),
            timeout: 10000,
            onload(res) {
                if (t.done) return;
                const r = TC.edgeParse(res.status, res.responseText || '');
                if (!r.ok) { if (r.status >= 400) stepFail('edge', 30000, '微软翻译刚才' + r.error); return fallback(r.error); }
                stepOk('edge'); noteChannel(t, 'edge'); finish(t, null, r.text);
            },
            onerror: () => { stepFail('edge', 60000, '微软翻译刚才连不上'); fallback('连不上（这个浏览器环境的网络到不了微软翻译）'); },
            ontimeout: () => { stepFail('edge', 60000, '微软翻译刚才超时没回应'); fallback('超时没回应'); },
            onabort: () => finish(t, Error('已取消'))
        });
    }
