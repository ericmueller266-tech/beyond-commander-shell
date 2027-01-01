    // ===== 智能回复：一次给 3 条中文，点选后填入输入框 =====
    function parseReplies(raw) {
        const s = String(raw || '').trim();
        let list = [];
        try {
            const m = s.match(/\[[\s\S]*\]/);
            if (m) { const arr = JSON.parse(m[0]); if (Array.isArray(arr)) list = arr.map(String); }
        } catch {}
        if (!list.length) list = s.split(/\n+/);
        return list
            .map(x => x.replace(/^\s*(?:\d+\s*[.)、:：]|[-•*]|[①②③])\s*/, '').trim().replace(/^["“「](.*)["”」]$/s, '$1').trim())
            .filter(Boolean)
            .slice(0, 3);
    }

    function currentReplyBubble(el, record) {
        return el.isConnected && record?.incoming && records.get(el) === record &&
            sameBubble(el, record) && original(el) === record.src;
    }

    function renderReplies(list, owner, el) {
        replyList.textContent = '';
        for (const text of list) {
            const choice = button(text, replyList, () => pickReply(text, owner));
            choice.className = 'ct-opt';
            choice.title = '填入这条中文草稿';
        }
        const foot = make('div', null, replyList);
        foot.className = 'ct-reply-foot';
        button('重新生成', foot, () => smartReply(el, owner.record));
        button('关闭', foot, cancelReply);
        replyBox.hidden = false;
    }

    async function pickReply(text, owner) {
        const input = sync();
        const sameChat = () => input && editor === input && input === owner.input && owner.safe() && epoch === owner.epoch &&
            configRev === owner.config && stamp(input) === owner.mark && !document.hidden &&
            currentReplyBubble(owner.bubble, owner.record);
        if (!sameChat()) {
            cancelReply(); return notify('聊天、设置或消息已变化，请重新生成建议');
        }
        if (draftTask.busy || editorWrites.busy || composing) return notify('输入框正忙，请稍候');
        if (value(input) !== owner.draft) return notify('草稿已修改，已保留当前输入');
        if(btSite.requiresInline?.(input)){
            try{
                if(!safeComposer?.insert(input,text))return warnComposer(input);
                replyBox.hidden=true;
            }catch(error){notify(error.message);}
            return;
        }
        const writer = editorWrites.begin();
        cancelConfirm(); cancelReverse(); clearPreview();
        try {
            const ok = await forceSetText(input, text);
            if (!sameChat()) return;
            if (!ok || value(input) !== clean(text)) throw Error('请核对当前草稿');
            observed = value(input); editRev++; translated = null;
            draftHistory.remember(owner.draft, observed);
            review = null; productivity?.invalidate();
            replyBox.hidden = true;
            notify('已填入中文，可继续编辑');
        } catch (error) {
            if (sameChat()) notify('填入未完成：' + error.message);
        } finally {
            writer.close();
        }
    }

    async function smartReply(el, record = records.get(el)) {
        // sync() can select another chat's provider while the old button is
        // still mounted. Bind the source row before sync and check it after.
        const input = sync();
        if (!currentReplyBubble(el, record)) {
            cancelReply();
            return notify('聊天或消息已变化，请重新选择消息');
        }
        if (!isAIProvider(cfg.bubble)) return notify('智能回复请先选择 AI 消息翻译通道');
        if (!input) return notify('未找到输入框');
        if (draftTask.busy || editorWrites.busy) return notify('输入框正忙，请稍候');

        const owner = { input, safe:watchComposer(input), mark: stamp(input), epoch, config: configRev, draft: value(input), bubble: el, record };
        cancelReply();
        ensureUI();
        replyList.textContent = '';
        make('div', '正在生成 3 条回复建议…', replyList);
        replyBox.hidden = false;

        const ctx = getRecentContext(el, cfg.context, true);
        const job = request(record.src, 'zh-CN', 'reply', true, ctx, 'reply', { lastFromMe: !isIncoming(el) });
        replyTask.track(job);
        try {
            const raw = await job.promise;
            if (!replyTask.owns(job)) return;
            if (!currentReplyBubble(el, record)) return cancelReply();
            const list = parseReplies(raw).filter(text => /\p{Script=Han}/u.test(text));
            if (!list.length) throw Error('模型未返回中文建议，请重新生成');
            renderReplies(list, owner, el);
        } catch (e) {
            if (replyTask.owns(job)) { replyBox.hidden = true; notify('智能回复失败：' + e.message); }
        } finally {
            replyTask.finish(job);
        }
    }
