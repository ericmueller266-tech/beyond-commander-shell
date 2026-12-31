    // 判断一条消息是谁发的。顺序：网站明确标记 → "You sent" 类无障碍文字 → 气泡在聊天区里的左右位置。
    // 所有主流聊天界面都是"自己发的靠右、对方的靠左"（阿拉伯语等从右到左界面相反）。
    const SELF_HINT = /^(?:you sent|you replied|you|你发送了|您发送了|你已发送|你|我)$/i;
    function senderBySite(el) {
        const sender = messageRules.sender?.(el);
        if (sender) return sender;
        const box = el.closest('[class~="outgoing"],[class~="message-out"],[class~="mine"],[class~="incoming"],[class~="message-in"],[class~="received"],[data-direction],[data-outgoing]');
        if (box) {
            const dir = (box.getAttribute('data-direction') || '').toLowerCase(), out = box.getAttribute('data-outgoing');
            if (dir === 'outgoing' || out === 'true' || box.matches('[class~="outgoing"],[class~="message-out"],[class~="mine"]')) return '我';
            if (dir === 'incoming' || out === 'false' || box.matches('[class~="incoming"],[class~="message-in"],[class~="received"]')) return '对方';
        }
        if (messageRules.senderHint) {
            const row = el.closest('[role="row"], [role="gridcell"], [data-scope="messages_table"] > div');
            if (row) {
                for (const h of row.querySelectorAll('h4, h5, h6, [data-scope="message_sender"], span[dir="auto"]')) {
                    if (h.contains(el)) continue;
                    const t = clean(h.textContent || '');
                    if (t && t.length <= 20 && SELF_HINT.test(t)) return '我';
                }
            }
        }
        return '';
    }
    function chatPaneRect(el) {
        const pane = (messageRules.list && el.closest(messageRules.list)) || el.closest('#main, [role="main"], main, [data-scope="messages_table"], [aria-label*="Messages" i], [aria-label*="Conversation" i], [aria-label*="消息"], [aria-label*="对话"]');
        let r = pane?.getBoundingClientRect();
        if (!r || r.width < 200) {
            const ed = composerAdapter.editors?.()[0]?.getBoundingClientRect?.();
            if (ed && ed.width) r = { left: ed.left - 60, right: ed.right + 60, width: ed.width + 120 };
        }
        return r && r.width >= 200 ? r : null;
    }
    function senderByPosition(el) {
        const r = el.getBoundingClientRect(), pane = chatPaneRect(el);
        if (!pane || !r.width) return '';
        const gapLeft = r.left - pane.left, gapRight = pane.right - r.right;
        // 两边都贴边（很长的多行消息）时位置不可信，交给其它依据。
        if (Math.abs(gapLeft - gapRight) < Math.max(24, pane.width * 0.06)) return '';
        const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
        const right = gapRight < gapLeft;
        return right !== rtl ? '我' : '对方';
    }
    function getSenderLabel(el) {
        return senderBySite(el) || senderByPosition(el) || '对方';
    }

    function isIncoming(el) {
        return getSenderLabel(el) === '对方';
    }

    // 屏幕内消息列表（按位置排序），短时间内复用，避免每个气泡都重新扫 DOM
    let msgListCache = null, msgListTime = 0;
    function messageList(fresh = false) {
        const now = Date.now();
        if (fresh || !msgListCache || now - msgListTime > 1500) {
            msgListCache = byMessagePosition(candidates());
            msgListTime = now;
        }
        return msgListCache.filter(e => e.isConnected);
    }

    // Both ends of the excerpt participate in the saved translation context.
    function contextExcerpt(text, limit) {
        const s = String(text || '');
        if (s.length <= limit) return s;
        const head = Math.floor((limit - 1) / 2);
        return s.slice(0, head) + '…' + s.slice(-(limit - 1 - head));
    }

    function getRecentContext(currentEl, max, forReply = false) {
        const count = typeof max === 'number' ? max : (cfg.context || 0);
        if (count <= 0) return [];
        const isInput = !!currentEl && (currentEl.matches?.('textarea,input') || currentEl.isContentEditable);
        let all = messageList();
        let idx = all.indexOf(currentEl);
        if (idx < 0 && currentEl && !isInput) {
            all = messageList(true);
            idx = all.indexOf(currentEl);
        }
        // 输入框没有对应的气泡：取最近 N 条；气泡找不到自身时不给上下文，避免把自己当上下文
        const before = idx >= 0 ? all.slice(Math.max(0, idx - count), idx) : (isInput || !currentEl ? all.slice(-count) : []);
        return before.map(el => {
            const txt = original(el);
            if (!txt||el.isConnected===false||el.closest?.('[hidden]')||(el.closest?.('[aria-hidden="true"]')&&!el.matches?.('gv-message-list .subject-content-container.bubble'))) return null;
            // 翻译上下文保持原格式（已保存的“修正并记住”按它匹配）；智能回复用更明确的中文身份标记。
            // 对接：对方的消息带上气泡已经翻好的中文，草稿翻译能沿用这个聊天里的说法
            if (!forReply) { const r = isInput && records.get(el), out = r && r.ready && r.src === txt && sameBubble(el,r) && typeof r.output === 'string' ? r.output.trim() : ''; const zh = out && out !== txt.trim() ? contextExcerpt(out, 300) : ''; return `${isIncoming(el) ? 'Them' : 'Me'}: ${contextExcerpt(txt,Math.min(isInput?600:300,Math.floor((isInput?2400:1200)/count)))}${zh ? '（中文：' + zh + '）' : ''}`; }
            return `${isIncoming(el) ? '【对方】' : '【我】'}${contextExcerpt(txt,Math.min(1200,Math.floor(8000/count)))}`;
        }).filter(Boolean);
    }
