    // ---- 录音转写（右边侧栏「录音」）：录音和转写都在指挥舱主程序里做（Core.W6_Listen.cs），这里只显示和翻译
    const listenResults = [];
    let listenOwner = null;
    let listenBox = null, listenPoll = 0, listenShownRun = -1, listenBusy = false;
    const listenHost = (op, timeout = 15000) => {
        const rt = globalThis.__btRuntime;
        if (!rt?.host) return Promise.reject(Error('这个页面连不上指挥舱，刷新一下网页再试'));
        return rt.host(op, {}, timeout);
    };
    function listenCopy(text) {
        const done = () => notify('已复制');
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => fallback());
        else fallback();
        function fallback() {
            const t = make('textarea', '', ui); t.value = text; t.style.cssText = 'position:fixed;left:-9999px;top:0';
            let copied = false;
            try { t.select(); copied = document.execCommand('copy'); }
            catch { /* 浏览器也可能直接拒绝旧版复制命令。 */ }
            finally { t.remove(); }
            if (copied) done();
            else notify('复制失败，请手动选中复制');
        }
    }
    function listenTranslate(item) {
        if (TC.isChineseText(item.text)) { item.zh = ''; item.zhState = 'same'; renderListenPane(); return; }
        // 按所选通道读取完整配置。直接覆盖 provider 会跳过接口和模型选择。
        const lane = cfg.bubble !== 'off' ? 'bubble' : 'draft';
        if (cfg[lane] === 'off') {
            item.zhState = 'error';
            item.zhError = '请先开启消息或输入翻译通道，再点重新翻译';
            renderListenPane();
            return;
        }
        item.zhState = 'working';
        request(item.text, 'zh-CN', lane, true).promise
            .then(out => { item.zh = out; item.zhState = 'done'; }, e => { item.zh = ''; item.zhState = 'error'; item.zhError = e?.message || '翻译失败'; })
            .finally(() => renderListenPane());
    }
    async function listenAct(op) {
        if (listenBusy) return;
        listenBusy = true;
        renderListenPane();
        try {
            // 宿主共享录音进度。只有拿到本页开始回执的那次录音才可自动使用本页通道。
            let owner = null;
            if (op === 'listenStart') {
                sync();
                listenOwner = null;
                owner = { chat: webChatKey(), revision: chatRevision, config: configRev };
            }
            const result = await listenHost(op);
            if (owner && result?.state === 'recording' && Number.isSafeInteger(result.run))
                listenOwner = { ...owner, run: result.run };
            listenApply(result);
        }
        catch (e) { notify(e?.message || '录音失败'); }
        finally { listenBusy = false; renderListenPane(); }
    }
    let listenLast = null;
    function listenApply(st) {
        if (!st || st.run < listenLast?.run) return;
        listenLast = st;
        if (st.state === 'done' && st.run !== listenShownRun && st.text) {
            listenShownRun = st.run;
            const item = { text: st.text, note: st.note || '', at: new Date(), zh: '', zhState: 'idle' };
            listenResults.unshift(item); if (listenResults.length > 10) listenResults.pop();
            const owner = listenOwner;
            listenOwner = null;
            if (owner?.run === st.run) sync();
            if (TC.isChineseText(item.text) || (owner && owner.run === st.run &&
                owner.chat === webChatKey() && owner.revision === chatRevision && owner.config === configRev)) {
                listenTranslate(item);
            } else {
                item.zhState = 'manual';
            }
        }
    }
    function listenSchedule() {
        clearTimeout(listenPoll);
        const open = dockOpenTab() === 'listen';
        const busy = listenLast && ['recording', 'transcribing'].includes(listenLast.state);
        if (!open && !busy) return;
        listenPoll = setTimeout(async () => {
            const before = listenLast;
            try {
                const next = await listenHost('listenStatus', 8000);
                if (!listenBusy && before === listenLast) {
                    if (JSON.stringify(next) === JSON.stringify(before)) return listenSchedule();
                    listenApply(next);
                }
            } catch { /* 下一轮再问 */ }
            renderListenPane();
        }, busy ? 400 : 1500);
    }
    function renderListenPane() {
        const pane = dockPanes.listen; if (!pane) return;
        if (!listenBox) {
            listenBox = make('div', null, pane); listenBox.className = 'bt-listen';
            listenHost('listenStatus', 8000).then(st => { listenApply(st); renderListenPane(); }, () => {});
        }
        const st = listenLast || { state: 'idle' };
        const box = make('div'); box.className = 'bt-listen';
        const head = make('div', null, box); head.className = 'bt-listen-head';
        const rec = st.state === 'recording', working = st.state === 'transcribing', installing = st.state === 'installing';
        const main = button(rec ? '停止' : working ? '转写中…' : '开始录制', head, () => listenAct(rec ? 'listenStop' : 'listenStart'));
        main.className = 'bt-primary bt-listen-main' + (rec ? ' is-rec' : ''); btIcon(rec ? 'close' : 'mic', main);
        main.disabled = working || installing || listenBusy;
        if (working) { const c = button('取消', head, () => listenAct('listenCancel')); c.className = 'bt-quiet'; }
        const info = make('div', null, box); info.className = 'bt-listen-info';
        if (rec) {
            const meter = make('div', null, info); meter.className = 'bt-listen-meter';
            make('i', null, meter).style.width = Math.min(100, Math.round((st.level || 0) * 220)) + '%';
            make('span', (st.heard ? '正在录：' : '等待声音：') + Math.round(st.elapsed || 0) + ' 秒' + (st.heard ? '（放完 5 秒自动停）' : '（现在去播放语音）'), info);
        } else if (working) make('span', '正在转成文字，' + Math.round(st.seconds || 0) + ' 秒的声音，可能要一会儿…', info);
        else if (installing) make('span', st.note || '正在安装语音运行库…', info);
        else if (st.state === 'error') {
            const err = make('p', st.error || '没有成功', info); err.className = 'bt-listen-error';
            if (/语音运行库|语音组件未就绪/.test(st.error || '')) {
                const ins = button(listenBusy ? '正在连接…' : /正在安装/.test(st.error) ? '查看安装进度' : '安装语音运行库', info, () => listenAct('listenInstall'));
                ins.className = 'bt-quiet';
                ins.disabled = listenBusy;
            }
        } else make('span', (st.state === 'idle' && st.note) || '先点「开始录制」，再在聊天里播放语音。无需麦克风，电脑播放的其他声音也会录进去。', info);
        const list = make('div', null, box); list.className = 'bt-listen-list';
        for (const item of listenResults) {
            const card = make('div', null, list); card.className = 'bt-listen-card';
            const time = item.at.toTimeString().slice(0, 5);
            make('div', time + (item.note ? ' · ' + item.note : ''), card).className = 'bt-listen-meta';
            const orig = make('p', item.text, card); orig.className = 'bt-listen-text';
            const zh = make('p', item.zhState === 'manual' ? '录音来自其他页面，或聊天、设置已变化，未自动翻译' :
                item.zhState === 'working' ? '翻译中…' : item.zhState === 'error' ? '翻译失败：' + (item.zhError || '') :
                item.zhState === 'same' ? '（原文就是中文）' : item.zh, card);
            zh.className = 'bt-listen-zh';
            const acts = make('div', null, card); acts.className = 'bt-listen-acts';
            button('复制原文', acts, () => listenCopy(item.text)).className = 'bt-quiet';
            if (item.zh) button('复制中文', acts, () => listenCopy(item.zh)).className = 'bt-quiet';
            if (item.zhState === 'error' || item.zhState === 'manual') button('重新翻译', acts, () => listenTranslate(item)).className = 'bt-quiet';
        }
        listenBox.replaceWith(box); listenBox = box;
        listenSchedule();
    }
