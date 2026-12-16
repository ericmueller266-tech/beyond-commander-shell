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
    return require('./translation-opener.cjs').guard(source,false);
}
module.exports = {translationCache,applyStability};
