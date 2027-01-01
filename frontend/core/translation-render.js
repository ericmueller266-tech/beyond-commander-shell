    function clearBubbles(keepReady=false) {
        for (const [el,r] of records) {
            if(keepReady && r.to===bubbleTarget(r.src) && r.ready===true && el.isConnected && r.row.isConnected)continue;
            r.job?.cancel();
            r.row.remove();
            records.delete(el);
        }
        for (const e of pendingBubbles.values()) e.job.cancel();
        pendingBubbles.clear(); orphanJobs.clear();
    }

    // 文字元素本身就是气泡（有底色或边框、圆角，外层横向排列）时，译文要放进气泡里、原文下方；
    // 否则放在文字元素后面就跑到气泡旁边去了（POF：粉色 / 白色气泡就是装正文的那个 div）。
    // WhatsApp 等网站的文字元素在气泡里面，不是这种情况，仍然放在文字元素后面。
    function bubbleItself(el) {
        try {
            const pcs = el.parentElement ? getComputedStyle(el.parentElement) : null;
            const sideBySide = !!pcs && /flex/.test(pcs.display) && !/column/.test(pcs.flexDirection);
            return sideBySide && paintedBubble(el);
        } catch { return false; }
    }
    const historyCache=translationCache();
    function noteLostContext(text){
        const note = make('small', ' · 本次译文未使用上下文', text);
        note.title = '本次只翻译了当前消息。可点刷新重新尝试带上下文翻译。';
    }
    function bubbleAnchor(el) {
        const scope=webChatKey(),owner=el.closest('[data-message-id],[data-mid],[data-id]');
        const mid=owner?.getAttribute('data-message-id')||owner?.getAttribute('data-mid')||owner?.getAttribute('data-id')||'';
        // Display labels can change every minute. Only accept machine timestamps.
        const envelope=el.closest('[data-pre-plain-text],[role="row"],[role="listitem"],li,.csms-chat-message-item');
        const stamp=envelope?.querySelector?.('time[datetime]')?.getAttribute('datetime')||'';
        const time=/^(?:[0-9]{10}|[0-9]{13}|[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:[.][0-9]+)?)?(?:Z|[+-][0-9]{2}:[0-9]{2})?)$/i.test(stamp)?stamp:'';
        return {scope,mid,time};
    }
    function sameBubble(el,r,a=bubbleAnchor(el)){
        if(!r||!r.row.isConnected||a.scope!==r.scope||a.mid!==r.mid||(!a.mid&&a.time&&r.time&&a.time!==r.time))return false;
        return r.inside ? r.row.parentElement===el : r.row.previousElementSibling===el;
    }
    function bubbleTarget(src) { return TC.isChineseText(src) && !TC.isCantoneseText(src) ? cfg.lang : 'zh-CN'; }
    function warnOutgoingHan(src) {
        return /\p{Script=Han}/u.test(src) && !hanOk(src);
    }
    // A virtualized row may leave and re-enter the viewport many times.
    // Keep queued work by identity, never the detached DOM or duplicate keys.
    function keepOrphan(entry) {
        if(entry.watchers.size || entry.job.started || entry.job.cancelled)return;
        orphanJobs.add(entry);
        if(orphanJobs.size<=40)return;
        const old=orphanJobs.values().next().value;
        orphanJobs.delete(old);
        if(!old.watchers.size && !old.job.started)old.job.cancel();
    }
    function watchBubble(record, entry, pk, render, fail) {
        orphanJobs.delete(entry);
        const promote = () => entry.job.promote();
        const release = (detached=false) => {
            if (record.release !== release) return;
            record.row.removeEventListener('pointerenter', promote);
            record.release = record.job = record.pk = null;
            entry.watchers.delete(done);
            if(detached)keepOrphan(entry);
        };
        function done(out,error) {
            try {
                if(error)fail(error);
                else render(out);
            } catch(e) { fail(e); }
            finally { release(); }
        }
        entry.watchers.add(done);
        record.pk = pk;
        record.release = release;
        record.job = { cancel() { release(); if (!entry.watchers.size) entry.job.cancel(); } };
        record.row.addEventListener('pointerenter', promote, {once:true});
    }
    const unchangedEnglish = (src,to,value) => value && to==='zh-CN' && value.trim()===src.trim() &&
            !/[\u3400-\u9fff]/.test(src) && (src.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+|\b\S+\.\w{2,}\b/gi,'').match(/\b[a-zA-Z]{2,}\b/g)||[]).length>=2;
    // The request can outlive every visible subscriber. Its scope contains only data.
    function startBubbleJob({pk,src,to,incoming,scope,sig,epochAtStart,force,persist,archiveKey,historyKey,
        memoryVariant,contextMessages,cached,interactive}) {
        const generation=cacheGeneration;
        const current=()=>generation===cacheGeneration&&epochAtStart===cacheEpoch;
        let activeJob,cancelled=false,removedContext=false;
        const job={
            get cancelled(){return cancelled;},
            promote(){interactive=true;activeJob?.promote?.();},get started(){return activeJob?.started;},get lostContext(){return removedContext||activeJob?.lostContext;},
            cancel(){if(cancelled)return;cancelled=true;activeJob?.cancel();}
        };
        job.promise=(async()=>{
            if(!force && persist){
                let saved={};try{saved=await __btWrite({op:'bubble-read',key:archiveKey,epoch:epochAtStart});}catch{/* Existing storage may be offline. Still translate the message. */}
                if(cancelled||!current())throw Error('已取消');
                if(saved.text&&!unchangedEnglish(src,to,saved.text)&&!TC.dialogueEcho(saved.text,src))return saved.text;
                if(cached){
                    try{await __btWrite({op:'bubble-seed',key:archiveKey,epoch:epochAtStart,text:cached});}catch{/* the readable translation remains available */}
                    return cached;
                }
            }
            if(cancelled||!current()||sig!==configRev||scope!==webChatKey())throw Error('已取消');
            activeJob=request(src,to,'bubble',force,contextMessages,null,{interactive,author:incoming?'them':'me'});
            let out=await activeJob.promise;
            if(current() && unchangedEnglish(src,to,out) && cfg.bubble==='hymt' && !cancelled && sig===configRev && scope===webChatKey()){
                removedContext=contextMessages.length>0;
                activeJob=request(src,to,'bubble',true,[],null,{author:incoming?'them':'me',strict:true});
                out=await activeJob.promise;
            }
            if(unchangedEnglish(src,to,out))throw Error('通道返回了原文，可能包含专名或缩写，请刷新或修正译文');
            // 持久层只存正文，无法还原降级提示。此类译文仅带标记留在页面缓存中。
            if(out && !job.lostContext && !cancelled && sig===configRev && current() && persist){void __btWrite({op:'bubble-save',key:archiveKey,epoch:epochAtStart,text:out}).catch(()=>notify('本条译文未能存入历史记录，请检查浏览器存储空间'));}
            return out;
        })();
        const entry={job,watchers:new Set()};
        function settle(out,error){
            if(pendingBubbles.get(pk)===entry)pendingBubbles.delete(pk);
            orphanJobs.delete(entry);
            for(const finish of entry.watchers)finish(out,error);
        }
        pendingBubbles.set(pk,entry);
        job.promise.then(out=>{
            if(scope&&out&&!cancelled&&sig===configRev&&current())historyCache.set(historyKey,JSON.stringify({text:out,lostContext:job.lostContext}));
            if (persist && current() && !cancelled && !job.lostContext && sig === configRev && scope===webChatKey() && !correctionFor(cfg.workbench,{scope,lane:'bubble',source:src,to,variant:memoryVariant})) setCachedBubble(src, to, out, contextMessages,incoming);
            return out;
        }).then(out=>settle(out),error=>settle(null,error||Error('翻译失败')));
        return entry;
    }
    function bubbleActions(el,row,incoming) {
        const actions = make('div');
        actions.className = 'ct-actions';
        actions.dataset.trOwned = '1';
        button('刷新', actions, e => { e.stopPropagation(); translateBubble(el, true); });
        button('修正并记住',actions,e=>{e.stopPropagation();openMessageCorrection(el);});
        if (incoming) button('智能回复', actions, e => { e.stopPropagation(); smartReply(el); });
        row.append(actions);
// #target web desktop
        decorateBubble(el,row,actions,incoming);
// #endtarget
        return actions;
    }
    function translateBubble(el, force = false, warningsOnly = false) {
        const src = original(el);
        if (!src) return;
        const possibleLeak=warnOutgoingHan(src);
        if(warningsOnly&&!possibleLeak&&!records.has(el))return;
        const sig = configRev;
        const identity=bubbleAnchor(el);
        const {scope,mid,time}=identity;
        let existing=records.get(el);
        if(existing&&(existing.src!==src||!sameBubble(el,existing,identity))){
            existing.job?.cancel();existing.row.remove();records.delete(el);existing=null;
        }
        // 同一条消息沿用着色前识别的方向，避免把自定义渐变背景误认成自己发送。
        const incoming = existing?.incoming ?? isIncoming(el);
        const warning = !incoming && possibleLeak;
        if(existing&&existing.warning!==warning){
            existing.job?.cancel();existing.row.remove();records.delete(el);existing=null;
        }
        if(warningsOnly&&!warning)return;
        if (!existing && warning && typeof checkLeak === 'function') checkLeak(el, src);
        // Neighbour changes must not restart a pending request or a completed row.
        if(existing && (warning || !force && existing.to===bubbleTarget(src) && (existing.ready===true || existing.sig===sig)))return;

        let row, text, actions;

        if (existing?.row.isConnected) {
            existing.job?.cancel();
            row = existing.row;
            text = existing.text;
            actions = existing.actions;
        } else {
            existing?.job?.cancel();
            existing?.row.remove();

            row = make('div');
            row.className = 'ct-row';
            row.dataset.trOwned = '1';
            // Signal 桌面的整条复制只把直属 span 当作译文，警示不可混入复制内容。
            text = make(warning?'strong':'span', '', row);
            messageRules.prepareRow?.(row,text);
            if (messageRules.appendInside?.(el) || bubbleItself(el)) {
                row.classList.add('ct-row-in'); el.append(row);
            } else el.after(row);
            // 气泡外面包着网站自己的按钮（POF）：点我们的“刷新”“修正并记住”不能顺带点到网站的按钮（弹菜单、水波纹）
            if (el.closest('button,[role="button"]')) for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'keydown', 'keyup']) row.addEventListener(type, e => e.stopPropagation());

        }
        // 警示不属于译文，不参与修订、历史缓存和翻译上下文。
        if(warning){
            if(!existing){
                row.dataset.btHanWarning='1';
                row.style.cssText='min-width:0;padding:0;border:0;opacity:1';
                text.setAttribute('role','status');
                text.textContent='⚠ 这条消息的原文含中文，请核对，必要时尽快撤回';
                text.style.cssText='display:block;padding:4px 7px;border-radius:6px;color:#b42318!important;background:#fff1f0!important;white-space:normal';
            }
            records.set(el,{scope,mid,time,inside:row.parentElement===el,src,sig,row,text,incoming,warning});
            return;
        }
        if(!actions)actions=bubbleActions(el,row,incoming);
        const contextMessages=usesContext(cfg.bubble)?getRecentContext(el,cfg.translationContext):[];
        // 对方的消息是不是中文：看汉字是不是主体（夹一个中文名字、地址的外语消息仍翻成中文）；是中文才翻成对方语言
        const to = bubbleTarget(src);   // 粤语消息翻成普通话
        const memoryVariant=webVariant('bubble',src,to,contextMessages);
        // 只有消息 ID 可以跨上下文固定译文。同秒、同文的两条消息也可能含义不同。
        const archiveKey=scope&&mid?JSON.stringify(['message-v2',scope,mid,src,incoming,...(to==='zh-CN'?[]:[to])])
            :JSON.stringify(['context-message-v1',scope,time,src,incoming,to,memoryVariant]);
        const historyKey=JSON.stringify([cacheEpoch,archiveKey]);
        const persist=cfg.persistCache!==false&&!globalThis.__sdGate?.temporary(el);
        const epochAtStart=cacheEpoch;
        const history=!force&&scope&&historyCache.get(historyKey);
        const pinned=history&&JSON.parse(history);
        const manual=!force&&correctionFor(cfg.workbench,{scope,lane:'bubble',to,source:src,variant:memoryVariant});
        const candidate = !force && (manual?.text||pinned?.text||(persist&&getCachedBubble(src, to,contextMessages,incoming)));
        const cached = unchangedEnglish(src,to,candidate) && !manual ? null : candidate;

        text.textContent = cached ? (renderedTranslation(src, cached)) : '翻译中…';
        styleText(text);

        const record = { scope,mid,time,inside:row.parentElement===el, src, sig, row, text, job: null, actions,to,contextMessages,memoryVariant,incoming,warning,ready:!!cached,output:cached||'' };
        records.set(el, record);

        if(cached){
            if(!manual&&pinned?.lostContext)noteLostContext(text);
            if(manual||pinned||!persist){metric('bubble',cfg.bubble,'cache');return;}
        }
        if (src.length > 12000) { text.textContent = '消息过长，请分段翻译'; return; }

        const fresh = () => el.isConnected && records.get(el) === record && original(el) === src && sig === configRev && sameBubble(el,record);
        const pk = JSON.stringify([sig,cacheGeneration,epochAtStart,archiveKey]);
        let entry = !force && pendingBubbles.get(pk);
        if (!entry || entry.job.cancelled) {
            entry=startBubbleJob({pk,src,to,incoming,scope,sig,epochAtStart,force,persist,archiveKey,historyKey,
                memoryVariant,contextMessages,cached,interactive:row.matches(':hover')});
        }
        watchBubble(record,entry,pk,out=>{
            if (!fresh()) return;
            text.textContent = renderedTranslation(src, out);
            if (entry.job.lostContext) noteLostContext(text);
            record.ready=true;record.output=out;
        },e=>{
            if (!fresh()) return;
            if (e.message === '已取消') { record.sig = -1; setTimeout(() => { if (records.get(el) === record) translateBubble(el); }, 0); return; }
            text.textContent = '翻译失败：' + e.message;
            record.failed = true;
        });
    }

    function inGroupChat() { return !!messageRules.inGroupChat?.(); }
    // A detached subtree can return intact. Remove the old translation row
    // along with its record so reattaching cannot render it twice.
    function discardRecord(el,r) {
        r.release?.(true);
        r.row.remove();
        records.delete(el);
    }
    let scanRound = 0;
    function scan() {
        if (document.hidden) return;
        const warningsOnly = cfg.bubble === 'off' || (cfg.groupTranslate === false && inGroupChat());
        const found = candidates(warningsOnly && !records.size);
        // R53：已经翻好的消息，文字没变就不用每次都把整套“是不是消息”的判断再跑一遍（每 10 次全量复核一次）
        const full = ++scanRound % 10 === 0;
        for (const [el, r] of records) {
            if (!messageRules.alwaysCheck && io && ioTargets.has(el) && el.isConnected && !ioNear.has(el) && r.row.isConnected && (r.ready || r.sig === configRev)) continue;   // 不在屏幕附近：不读文字
            const src = el.isConnected ? original(el) : null;
            const ok = src != null && (!full && r.keepOk === src && src === r.src ? true : isMessageText(el, true));
            r.keepOk = ok ? src : null;
            if (!ok) {
                discardRecord(el,r);
            } else if (!r.row.isConnected || src !== r.src || (!r.ready && r.sig !== configRev) || !sameBubble(el,r)) {
                found.add(el);
            }
        }
        if (!warningsOnly && cfg.translationContext > 0 && usesContext(cfg.bubble)) {
            msgListCache = byMessagePosition(found);
            msgListTime = Date.now();
        }
        for (const el of found) translateBubble(el,false,warningsOnly);
    }

    // Mutations here never add or change message bubbles (typing in the composer, chat list, header).
    const CHURN = '[contenteditable]:not([contenteditable="false"]),textarea,input,footer,header,#pane-side,#side,[role="navigation"],[aria-label="Chat list"],[aria-label="聊天列表"]';
    function churnOnly(target) { const el = target?.nodeType === 1 ? target : target?.parentElement; return !!el?.closest?.(CHURN); }
    function scheduleScan() {
        if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = null; scan(); }, 350);
    }
