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

const publicErrors=['代理连接失败，请检查该通道的代理设置。','翻译请求超时，请稍后重试。','翻译服务地址解析失败，请检查网络。','安全连接失败，请检查网络和系统时间。'];
function safeWorkerErrors(source){
    const token="error: 'request rejected or failed'";
    if(source.split(token).length!==2)throw Error('worker error handler changed');
    return source.replace(token,"error: (e?.fromHost && "+JSON.stringify(publicErrors)+".includes(e.message)) ? e.message : 'request rejected or failed'");
}
function applyStability(source) {
    function swap(from, to) {
        if (source.split(from).length !== 2) throw Error('Translation stability anchor changed: '+from);
        source = source.replace(from, () => to);
    }
    swap('const records = new Map(), cache = new Map(), tasks = new Map();',
        translationCache.toString()+'\n    const records = new Map(), cache = translationCache(), tasks = new Map();');
    swap('if (cache.size > 500) cache.delete(cache.keys().next().value);','');
    swap('key: taskKey, cacheKey, text, to, laneName, which, provider,',
        'key: taskKey, cacheKey, version: configRev, text, to, laneName, which, provider,');
    // A response already in flight may return after a channel or conversation switch.
    swap('function finish(task, error, out) {', 'function finish(task, error, out) {\n        if(task.version!==configRev)error=Error("已取消");');
    swap("if (error.message === '已取消') metrics.delete(task.which + ':' + task.provider);",
        "if (error.message === '已取消') { if(task.version===configRev)metrics.delete(task.which + ':' + task.provider); }");
    swap('if (!task.lostContext&&!task.trail?.length&&typeof out===',
        'if (task.version===configRev&&!task.lostContext&&!task.trail?.length&&typeof out===');
    // If credentials or preferences change, do not launch a queued request with stale options.
    swap('function startRequest(t) {', `function startRequest(t) {
        if (t.done) return;
        if (t.version !== configRev) return queueMicrotask(() => finish(t, Error('已取消')));`);
    swap('hyRun(t, release => {', "hyRun(t, release => {\n            if (t.version !== configRev) { release(); return queueMicrotask(() => finish(t, Error('已取消'))); }");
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
