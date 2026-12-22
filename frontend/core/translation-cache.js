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
    const records = new Map(), cache = translationCache(), tasks = new Map();
    const pendingBubbles = new Map(), orphanJobs = []; // 5.12.5：滑出屏幕的翻译继续完成并写缓存
    function keepOrphan(pk){if(!pk)return;const e=pendingBubbles.get(pk);if(!e)return;orphanJobs.push(pk);while(orphanJobs.length>40){const old=orphanJobs.shift(),o=pendingBubbles.get(old);if(o&&!o.watchers&&!o.started()){o.job.cancel();}}}
    const metrics = new Map(), recentChannelSamples=new Map();
    function recordDelivery(task,error){
        if(!task.started||error?.message==='已取消')return;
        const k=task.which+':'+task.provider;
        const a=recentChannelSamples.get(k)||[];
        a.push({ok:!error&&!task.trail?.length,ms:Math.max(0,performance.now()-(task.t0||performance.now()))});
        if(a.length>30)a.shift();
        recentChannelSamples.set(k,a);
        if(recentChannelSamples.size>100)recentChannelSamples.delete(recentChannelSamples.keys().next().value);
    }
