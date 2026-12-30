    const original = el => {
        const body = messageRules.readText?.(el);
        if (body !== undefined) return body;
        if (!el.querySelector('[data-tr-owned]')) return clean(el.innerText || el.textContent);
        const copy = el.cloneNode(true);
        copy.querySelectorAll('[data-tr-owned]').forEach(n => n.remove());
        copy.querySelectorAll('br').forEach(n => n.replaceWith('\n'));
        return clean(copy.textContent);
    };


    function paintedBubble(el) {
        try {
            const cs = getComputedStyle(el);
            const radius = Math.max(parseFloat(cs.borderTopLeftRadius) || 0, parseFloat(cs.borderTopRightRadius) || 0, parseFloat(cs.borderBottomLeftRadius) || 0, parseFloat(cs.borderBottomRightRadius) || 0);
            const bg = cs.backgroundColor || '', fill = (!!bg && bg !== 'transparent' && !/,\s*0(?:\.0+)?\s*\)$/.test(bg)) || /gradient/.test(cs.backgroundImage || '');
            const line = (parseFloat(cs.borderTopWidth) || 0) > 0 && cs.borderTopStyle !== 'none' && (parseFloat(cs.borderBottomWidth) || 0) > 0;
            return radius >= 6 && (fill || line);
        } catch { return false; }
    }

    // 通用：输入框正上方那块能滚动的区域就是消息列表（不依赖网站的类名 / 标记；网站专用规则一条都没找到时才用）。
    let genericListEl = null, genericListAt = 0;
    function scrollableAt(x, y) {
        for (const n of document.elementsFromPoint(x, y)) {
            if (own(n) || n === document.body || n === document.documentElement) continue;
            const cs = getComputedStyle(n);
            if (/(auto|scroll)/.test(cs.overflowY) && (n.scrollHeight > n.clientHeight + 4 || n.childElementCount >= 3)) return n;
        }
        return null;
    }
    function genericList() {
        const now = Date.now();
        if (now - genericListAt < 1500 && genericListEl?.isConnected && genericListEl.ownerDocument===document) return genericListEl;
        genericListAt = now; genericListEl = null;
        const ed = composerAdapter.editors()[0]; if (!ed) return null;
        const er = ed.getBoundingClientRect(), x = er.left + Math.min(er.width / 2, 160);
        for (const dy of [48, 120, 220]) {
            const y = er.top - dy; if (y < 40) break;
            const el = scrollableAt(x, y);
            if (!el || el.closest('#side,#pane-side,nav,[role="navigation"],aside')) continue;
            const r = el.getBoundingClientRect();
            if (r.height < 100 || r.width < 160 || r.bottom > er.top + 12) continue;
            genericListEl = el; break;
        }
        if (!genericListEl) {
            // 整页一起滚动的网站（没有单独的滚动区域）：取输入框上方最近的列表元素
            let best = null, gap = Infinity;
            for (const el of document.querySelectorAll('ul,ol,[role="list"],[role="log"],[role="feed"]')) {
                if (own(el) || el.closest('nav,[role="navigation"],aside,header,footer,#side,#pane-side') || !visible(el)) continue;
                const r = el.getBoundingClientRect();
                if (!el.childElementCount || r.width < 160 || r.bottom > er.top + 12 || r.right < er.left || r.left > er.right) continue;
                const g = er.top - r.bottom;
                if (g < gap && g < 400) { best = el; gap = g; }
            }
            genericListEl = best;
        }
        return genericListEl;
    }
    const UI_LABEL = /^(?:you sent|you replied|you unsent a message|seen|sent|delivered|read|edited|today|yesterday|active now|typing…?|已发送|已读|已送达|已编辑|今天|昨天|对方正在输入…?)$/i;
    // 文字节点可能先于外层容器被发现。全部收集后再沿祖先链去重，保留首次出现顺序。
    function outermostMessages(nodes, root = null) {
        for (const el of nodes) {
            if (el === root) continue;
            for (let p = el.parentElement; p; p = p.parentElement) {
                if (nodes.has(p)) {
                    nodes.delete(el);
                    break;
                }
                // 限定在同一棵子树收集的结果才有边界。列表本身也可能含直属文本。
                if (p === root) break;
            }
        }
        return nodes;
    }
    // Only direct text rows are independent of computed inline styles. Never
    // retain their text, position, visibility or message classification.
    const flatLists = new WeakMap();
    function genericTexts(list, allowButtons = false, warningsOnly = false) {
        const seen = new Set(), inlineParents = new Map();
        // Only inline children can reach this check, so the result is the
        // same for every fragment in this parent during one synchronous scan.
        function inlineOnly(parent) {
            if (!inlineParents.has(parent)) {
                inlineParents.set(parent, Array.prototype.every.call(parent.children, c =>
                    own(c) || getComputedStyle(c).display.startsWith('inline') || !clean(c.textContent)));
            }
            return inlineParents.get(parent);
        }
        const skip = ownedSelector + ',' + (allowButtons ? '' : 'button,[role="button"],') + 'time,svg,script,style,h1,h2,h3,header,footer,[aria-hidden="true"],[contenteditable],textarea,input';
        // 直属消息共享列表以上的所有祖先，长列表无需逐行重复向上遍历。
        if (list.closest(skip)) return [];
        const cached = flatLists.get(list);
        if (cached && cached.allowButtons === allowButtons && !cached.observer.takeRecords().length)
            return warningsOnly && cached.noHan ? [] : cached.rows;
        if (cached) {
            cached.observer.disconnect();
            flatLists.delete(list);
        }
        let flat = list.childElementCount >= 100 && typeof MutationObserver === 'function';
        const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = clean(n.nodeValue);
            if (text.length < 2 && !/\p{Script=Han}/u.test(text)) continue;
            let el = n.parentElement;
            if (el?.parentElement !== list) flat = false;
            if (!el || (el.parentElement === list ? el.matches(skip) : el.closest(skip))) continue;
            // 往上穿过行内的包装（span / b / a …），停在块级元素或带 dir 的文字容器上。
            // 只有外层里全是行内内容（同一段文字被拆成几段）才往上走；外层里还有段落等块级内容时，
            // 这个行内元素是独立的一项（比如气泡里正文后面的时间），停在它本身 —— 否则会把整个气泡（正文 + 时间）当成一条消息。
            // 我们自己放进去的译文不算（不然译文一放进去，下次就停在里面那段文字上，同一条又出一份译文）
            while (el.parentElement && el.parentElement !== list && !el.hasAttribute('dir') && getComputedStyle(el).display.startsWith('inline') && inlineOnly(el.parentElement)) el = el.parentElement;
            seen.add(el);
        }
        const rows = [...outermostMessages(seen, list)];
        if (flat) {
            // Virtual lists reuse nodes. A synchronous read above must drain
            // changes even before the observer callback has run.
            const observer = new MutationObserver(() => {
                observer.disconnect();
                flatLists.delete(list);
            });
            observer.observe(list,{subtree:true,childList:true,characterData:true,attributes:true});
            // Only text from ordinary rows can use this negative result. The
            // observer above invalidates it even on a synchronous row reuse.
            const noHan = !/\p{Script=Han}/u.test(list.textContent);
            flatLists.set(list,{rows,allowButtons,observer,noHan});
            if (warningsOnly && noHan) return [];
        }
        return rows;
    }


    // R53：以前每次扫描都对聊天里的每一条消息量一次位置（getClientRects / getBoundingClientRect），消息一多、页面一忙，
    // 每 0.35 秒就要量几百上千次。现在交给浏览器的 IntersectionObserver 记着哪些消息在屏幕附近，扫描时只量这几十条。
    // 第一次见到的消息仍当场量一次（不多等一帧）；消息滚进屏幕时浏览器会通知，马上补扫。
    const ioTargets = new Set(), ioNear = new WeakSet();
    let ioCleanup;
    const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
        let any = false;
        for (const e of entries) { if (e.isIntersecting) { if (!ioNear.has(e.target)) any = true; ioNear.add(e.target); } else ioNear.delete(e.target); }
        if (any) scheduleScan();
    }, { rootMargin: '200px 0px 200px 0px' }) : null;
    const nearScreen = el => {
        if (!io) return onScreen(el);
        if (!ioTargets.has(el)) { ioTargets.add(el); io.observe(el); return onScreen(el); }
        return ioNear.has(el) && visible(el);
    };
    // A conversation can disappear without another scroll or scan. Release
    // detached rows even when hidden, but keep rows moved within the same page.
    function scheduleHistoryCleanup(changes) {
        if (ioCleanup || !(genericListEl || ioTargets.size || records.size || msgListCache?.length)) return;
        if (!changes.some(change=>change.type==='childList' &&
            Array.prototype.some.call(change.removedNodes,n=>n.nodeType===1))) return;
        ioCleanup=setTimeout(()=>{
            ioCleanup=null;
            const retained = el => el.isConnected && el.ownerDocument===document;
            if (genericListEl && !retained(genericListEl)) genericListEl=null;
            // The TTL is checked on read. A background conversation may not
            // request context again until long after its DOM has been replaced.
            if (msgListCache?.some(el=>!retained(el))) msgListCache=null;
            for (const el of ioTargets) if (!retained(el)) {
                io.unobserve(el);
                ioTargets.delete(el);
                ioNear.delete(el);
            }
            if (document.hidden) for (const [el,r] of records) {
                // A sibling translation can outlive its source. Its buttons
                // retain the detached message until the pair is discarded.
                if (retained(el) && retained(r.row)) continue;
                discardRecord(el,r);
            }
        },350);
    }
    function byMessagePosition(nodes) {
        return Array.from(nodes, el => ({el, top: el.getBoundingClientRect().top}))
            .sort((a, b) => a.top - b.top).map(row => row.el);
    }
    function candidates(warningsOnly = false) {
        if (!composerAdapter.active()) return new Set();
        return composerAdapter.readMessages(warningsOnly);
    }
