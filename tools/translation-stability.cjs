'use strict';

// Bound retained text (including context in keys) per page as well as entry count.
function translationCache(limit = 2 * 1024 * 1024) {
    const entries = new Map();
    let used = 0;
    function remove(key) {
        const row = entries.get(key);
        if (!row) return false;
        used -= row.size;
        return entries.delete(key);
    }
    return {
        clear() { entries.clear(); used = 0; },
        delete: remove,
        has(key) { return entries.has(key); },
        get(key) {
            const row = entries.get(key);
            if (!row) return;
            entries.delete(key);
            entries.set(key,row);
            return row.text;
        },
        set(key,text) {
            remove(key);
            const size = 2 * (key.length + text.length);
            if (size > limit) return;
            while (entries.size >= 500 || used + size > limit) remove(entries.keys().next().value);
            entries.set(key,{size,text});
            used += size;
        }
    };
}

const publicErrors=['网络连接中断，请稍后重试。','代理连接失败，请检查该通道的代理设置。','翻译请求超时，请稍后重试。','翻译服务地址解析失败，请检查网络。','安全连接失败，请检查网络和系统时间。'];
function safeWorkerErrors(source){
    const token="error: 'request rejected or failed'";
    if(source.split(token).length!==2)throw Error('worker error handler changed');
    source=source.replace("statusText: r.statusText, text: responseText","statusText: r.statusText, retryAfter:r.headers?.get?.('retry-after'), date:r.headers?.get?.('date'), resetRequests:r.headers?.get?.('x-ratelimit-reset-requests'), resetTokens:r.headers?.get?.('x-ratelimit-reset-tokens'), text: responseText");
    return source.replace(token,"error: (e?.fromHost && "+JSON.stringify(publicErrors)+".includes(e.message)) ? e.message : 'request rejected or failed'");
}
function applyStability(source) {
    function swap(from, to) {
        if (source.split(from).length !== 2) throw Error('Translation stability anchor changed: '+from);
        source = source.replace(from, () => to);
    }
    // Only settings changes rescan unfinished bubbles. Cache clearing remains unconditional.
    swap('cancelled=true;activeJob?.cancel();','if(cancelled)return;cancelled=true;activeJob?.cancel();');
    swap('if(invalidateAll){configRev++;invalidate();cache.clear();}',
        'if(invalidateAll){configRev++;invalidate(true);cache.clear();}');
    swap('    function invalidate() {',`    function invalidate(settingsChanged=false) {
        if(settingsChanged){
            clearBubbles(cfg.bubble!=='off');
            if(cfg.bubble!=='off')scheduleScan();
        }`);
    swap(`    function clearBubbles() {
        for (const r of records.values()) { r.job?.cancel(); r.row.remove(); }
        records.clear();`,`    function clearBubbles(keepReady=false) {
        for (const [el,r] of records) {
            if(keepReady && r.to===bubbleTarget(r.src) && r.ready===true && el.isConnected && r.row.isConnected)continue;
            r.job?.cancel();
            r.row.remove();
            records.delete(el);
        }`);
    swap('const records = new Map(), cache = new Map(), tasks = new Map();',
        translationCache.toString()+'\n    const records = new Map(), cache = translationCache(), tasks = new Map();');
    swap('if (cache.size > 500) cache.delete(cache.keys().next().value);','');
    swap("const taskKey = (force?'refresh:':'normal:')", "const taskKey = (opts.manual?'manual:':force?'refresh:':'normal:')");
    swap('key: taskKey, cacheKey, text, to, laneName, which, provider,',
        "key: taskKey, cacheKey, version: configRev, manual: opts.manual===true || (force && laneName==='bubble'), text, to, laneName, which, provider,");
    // A response already in flight may return after a channel or conversation switch.
    swap('function finish(task, error, out) {', 'function finish(task, error, out) {\n        if(task.version!==configRev)error=Error("已取消");');
    swap("if (error.message === '已取消') metrics.delete(task.which + ':' + task.provider);",
        "if (error.message === '已取消') { if(task.version===configRev)metrics.delete(task.which + ':' + task.provider); }");
    swap('if (!task.lostContext&&!task.trail?.length&&typeof out===',
        "if (task.version===configRev&&!task.lostContext&&!task.trail?.length&&!(task.which==='bubble'&&task.to==='zh-CN'&&out===task.text)&&typeof out===");
    // If credentials or preferences change, do not launch a queued request with stale options.
    swap('function startRequest(t) {', `function startRequest(t) {
        if (t.done) return;
        if (t.version !== configRev) return queueMicrotask(() => finish(t, Error('已取消')));`);
    swap('responseText: m.text, finalUrl: m.url', "responseText: m.text, headers:{'retry-after':m.retryAfter,date:m.date,'x-ratelimit-reset-requests':m.resetRequests,'x-ratelimit-reset-tokens':m.resetTokens}, finalUrl: m.url");
    swap("notify('译文没有填进输入框：' + String(e.message", "if(String(e.message).includes('HTTP 429'))notify('翻译失败，原文保留：'+e.message);else notify('译文没有填进输入框：' + String(e.message");
    const {limitMessage,requestLimits}=require('./translation-limits.cjs');
    swap('    const stepDown = new Map();',limitMessage+'\n'+requestLimits+'\n    const checkLimit=requestLimits();\n    const stepDown = new Map();');
    swap('        const p = t.options;',`        const p = t.options;
        // Chat revisions cancel work, but the same upstream route still has to wait.
        const service=p?.custom?'custom:':p?.provider||'google';
        const route={provider:p?.custom?t.provider:service,url:p?.url,model:p?.model,key:p?.key};
        const manual=t.manual;
        t.manual=false; // Only the first attempt may bypass a hold.
        const limited=checkLimit(route,null,manual);
        if(limited)return queueMicrotask(()=>finish(t,Error('本次未发送，仍在等待重试。'+limitMessage(service,limited.kind,(limited.until-Date.now())/1000))));`);
    swap('if (retryDeepL(t, res, startRequest)) return;',`const state=checkLimit(route,res,manual);
                    if (res.status===429) {
                        if(t.version!==configRev)return finish(t,Error('已取消'));
                        return finish(t,Error(limitMessage(service,state.kind,(state.until-Date.now())/1000)));
                    }
                    if (retryDeepL(t, res, startRequest)) return;`);
    swap("const skipped = stepSkip('edge');", "const skipped = !t.manual && stepSkip('edge');");
    swap('hyRun(t, release => {', "hyRun(t, release => {\n            if (t.version !== configRev) { release(); return queueMicrotask(() => finish(t, Error('已取消'))); }");
    // A virtual list can reuse the same element for a different message with identical text.
    const anchorStart=source.indexOf("        const scope=webChatKey(),owner=el.closest(");
    const anchorEnd=source.indexOf("        const threadRoute=",anchorStart);
    if(anchorStart<0||anchorEnd<anchorStart)throw Error('bubble anchor changed');
    swap(source.slice(anchorStart,anchorEnd),'');
    swap('function watchSentEcho(el, sentText) {',`function watchSentEcho(el, sentText) {
        const chatAtSend=epoch,markAtSend=stamp(el),settingsAtSend=configRev;`);
    swap('if (!el.isConnected || typed || Date.now() - started > 4000)', 'if (!el.isConnected || typed || el!==editor || epoch!==chatAtSend || configRev!==settingsAtSend || stamp(el)!==markAtSend || Date.now() - started > 4000)');
    swap('const cached = !force && getCachedBubble(src, to,contextMessages);', String.raw`const unchangedEnglish = value => value && to==='zh-CN' && value.trim()===src.trim() &&
            !/[\u3400-\u9fff]/.test(src) && (src.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+|\b\S+\.\w{2,}\b/gi,'').match(/\b[a-zA-Z]{2,}\b/g)||[]).length>=2;
        const candidate = !force && getCachedBubble(src, to,contextMessages);
        const cached = unchangedEnglish(candidate) && !correctionFor(cfg.workbench,{scope,lane:'bubble',to,source:src,variant:memoryVariant}) ? null : candidate;`);
    swap('if(saved.text&&!TC.dialogueEcho(saved.text,src))','if(saved.text&&!unchangedEnglish(saved.text)&&!TC.dialogueEcho(saved.text,src))');
    swap('const out=await activeJob.promise;',`let out=await activeJob.promise;
                if(unchangedEnglish(out) && cfg.bubble==='hymt' && !cancelled && sig===configRev && scope===webChatKey()){
                    activeJob=request(src,to,'bubble',true,[],null,{author:incoming?'them':'me',strict:true});
                    out=await activeJob.promise;
                }
                if(unchangedEnglish(out))throw Error('通道返回了原文，可能包含专名或缩写，请刷新或修正译文');`);
    swap('function translateBubble(el, force = false) {',`function bubbleAnchor(el) {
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
    function translateBubble(el, force = false) {`);
    swap("const to = TC.isChineseText(src) && !TC.isCantoneseText(src) ? cfg.lang : 'zh-CN';","const to = bubbleTarget(src);");
    const checkStart=source.indexOf('        const supportsHistory = usesContext(cfg.bubble);');
    const checkEnd=source.indexOf('        let row, text, actions;',checkStart);
    if(checkStart<0||checkEnd<0)throw Error('Bubble reuse check changed');
    swap(source.slice(checkStart,checkEnd),`        const identity=bubbleAnchor(el);
        const {scope,mid,time}=identity;
        let existing=records.get(el);
        if(existing&&!sameBubble(el,existing,identity)){
            existing.job?.cancel();existing.row.remove();records.delete(el);existing=null;
        }
        // Neighbour changes must not restart a pending request or a completed row.
        if(!force && existing && existing.src===src && existing.to===bubbleTarget(src) && (existing.ready===true || existing.sig===sig))return;
        const contextMessages=usesContext(cfg.bubble)?getRecentContext(el,cfg.translationContext):[];

`);
    swap('const record = { stableMessage:anchored, src, sig, historyKey,','const record = { scope,mid,time,inside:row.parentElement===el, src, sig,');
    swap('records.get(el) === record && original(el) === src && sig === configRev;', 'records.get(el) === record && original(el) === src && sig === configRev && sameBubble(el,record);');
    swap('if (!job.lostContext && sig === configRev && !correctionFor(cfg.workbench,{scope:webChatKey(),', 'if (!job.lostContext && sig === configRev && scope===webChatKey() && !correctionFor(cfg.workbench,{scope,');
    swap('r.src!==original(el)||r.sig!==configRev','r.src!==original(el)||!sameBubble(el,r)');
    swap('r && r.ready && r.src === txt && typeof r.output', 'r && r.ready && r.src === txt && sameBubble(el,r) && typeof r.output');
    swap('!r.row.isConnected || src !== r.src || r.sig !== configRev','!r.row.isConnected || src !== r.src || (!r.ready && r.sig !== configRev) || !sameBubble(el,r)');
    swap('if (same(el, target)) return true;\n        }\n', 'if (same(el, target)) return verifyWritten(el,target,check);\n        }\n');
    swap('check(); return same(el, target);','check(); return same(el,target) && verifyWritten(el,target,check);');
    swap('let ownsFocus = false;', `let ownsFocus = false;
        const initialDraft = value(el);
        const checkRetry = () => {
            check();
            if (composing || (value(el) !== initialDraft && !same(el,target))) {
                throw Object.assign(Error('草稿已变化，已停止写入'),{contextChanged:true});
            }
        };`);
    swap('        ownsFocus = true;','        ownsFocus = true; checkRetry();');
    swap('const selectEditor = () => {\n            check(); el.focus();',
        'const selectEditor = () => {\n            checkRetry(); el.focus(); checkRetry();');
    const fallback=source.lastIndexOf('const r = await trustedReplace(el, target, check);');
    if (source.split('const r = await trustedReplace(el, target, check);').length !== 3) throw Error('Missing draft fallback');
    source=source.slice(0,fallback)+'checkRetry();\n                '+source.slice(fallback);
    swap('else if (autoSend && !fallbackNote && !job.lostContext',
        'else if (autoSend && !fallbackNote && !writeError && ok && !job.lostContext');
    swap("const on = !hanConfirm;", "chip.setAttribute('aria-busy',String(hanPending));const on = !hanConfirm;");
    const start=source.indexOf('    let hanConfirm = false;'),end=source.indexOf('    let manualDraft = null;',start);
    if(start<0||end<0||!source.slice(start,end).includes('function toggleHan(event)'))throw Error('Chinese guard changed');
    source=source.slice(0,start)+`
    let hanConfirm=false, hanPending=false, hanRevision=0;
    function applyHan(value){
        hanConfirm=!!value?.[location.host];
        paintHanChip?.();
    }
    chrome.storage.onChanged.addListener((c,area)=>{
        if(area!=='local'||!c[HAN_KEY])return;
        hanRevision++;
        if(!hanPending)applyHan(c[HAN_KEY].newValue);
    });
    const initialHanRevision=hanRevision;
    chrome.storage.local.get(HAN_KEY,r=>{
        if(initialHanRevision===hanRevision&&!hanPending)applyHan(r?.[HAN_KEY]);
    });
    async function toggleHan(event){
        if(!event.isTrusted||hanPending)return;
        const requested=!hanConfirm;
        hanPending=true;hanRevision++;
        try{
            hanConfirm=false;paintHanChip?.();
            const values=await chrome.storage.local.get(HAN_KEY);
            const all={...(values[HAN_KEY]||{})};
            if(requested)all[location.host]=true;else delete all[location.host];
            await chrome.storage.local.set({[HAN_KEY]:all});
            const revision=hanRevision;
            const saved=(await chrome.storage.local.get(HAN_KEY))[HAN_KEY];
            if(revision!==hanRevision||!!saved?.[location.host]!==requested)throw Error('changed');
            applyHan(saved);
            notify(hanConfirm?'已切换为“放中文”：含中文的消息发送前会单独确认，确认后直接发原文。':'已恢复“拦中文”：含中文的消息发不出去，回车会先翻译。');
        }catch{
            hanConfirm=false;paintHanChip?.();
            notify('未能确认切换结果，本页继续拦截中文。请重新检查设置。');
        }finally{hanPending=false;paintHanChip?.();}
    }
`+source.slice(end);
    swap("onerror: () => finish(t, Error(p?.provider==='deepl'?", "onerror: failure => finish(t, Error(("+JSON.stringify(publicErrors)+".includes(failure?.error)?failure.error:null) || (p?.provider==='deepl'?");
    swap("再点 ↻ 重试':'连不上翻译服务（请检查网络或代理）')),","再点 ↻ 重试':'连不上翻译服务（请检查网络或代理）'))),");
    return require('./translation-opener.cjs').guard(source,false);
}
function runtimeStability(source){
    const start=source.indexOf('  const result = await (signal ? Promise.race([call,');
    const end=source.indexOf(': call);',start);
    if(start<0||end<0||!source.includes("if (type === 'storage') fire(data || {}, 'local');"))throw Error('runtime changed');
    const updated=source.slice(0,start)+`  let abort,result;
  try {
    result = await (signal ? Promise.race([call,new Promise((_,reject)=>{
      abort=()=>reject(signal.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted.', 'AbortError'));
      if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
    })]) : call);
  } finally { if(abort)signal.removeEventListener('abort',abort); }`+source.slice(end+8);
    const write="host('storage.set', { items: clone(items) || {} })";
    if(updated.split(write).length!==2)throw Error('runtime storage adapter changed');
    return updated.replace(write,"host('storage.set', { items: clone(items) || {}, hanHost:globalThis.location?.host ?? '' })")
        .replace("if (type === 'storage') fire(data || {}, 'local');","if (type === 'storage') return fire(data || {}, 'local');")
        .replace('function fire(changes, area) {','function fire(changes, area) { let ok=true;')
        .replace("console.error('[bt] storage listener', e); } }","ok=false;console.error('[bt] storage listener', e); } } return ok;");
}
module.exports = {translationCache,applyStability,runtimeStability,safeWorkerErrors};
