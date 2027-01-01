    let bubbleSaveTimer, cacheWrite=null;
    const bubbleKey=__k(BUBBLE_CACHE_KEY);
    const cacheEpochKey='bt:cache:epoch:'+location.origin;
    let cacheEpoch=Number(__initial[cacheEpochKey])||0;
    let bubbleCache=cfg.persistCache===false ? {} : __initial[bubbleKey];
    if(!bubbleCache || typeof bubbleCache!=='object' || Array.isArray(bubbleCache))bubbleCache={};
    __initial=null;

    const dirtyCache=new Map();
    let cacheGeneration=0;
    function advanceCache(epoch){
        if(epoch===cacheEpoch)return;
        cacheGeneration++;
        cacheEpoch=epoch;
        cache.clear();
        historyCache.clear();
        clearTimeout(bubbleSaveTimer);
        bubbleSaveTimer=null;
        dirtyCache.clear();
        bubbleCache={};
    }
    function mergeCacheSnapshot(value){
        bubbleCache={...value,...Object.fromEntries(dirtyCache)};
    }
    listenStorage(chrome.storage.onChanged,[cacheEpochKey,bubbleKey],(changes,area)=>{
        if(area!=='local')return;
        if(changes[cacheEpochKey]){
            const next=Number(changes[cacheEpochKey].newValue)||0;
            // A storage reset can remove the key entirely and restart at zero.
            advanceCache(next);
        }
        if(changes[bubbleKey])mergeCacheSnapshot(changes[bubbleKey].newValue);
    });

    async function writeBubbleBatch(){
        const entries=Object.fromEntries(dirtyCache), epoch=cacheEpoch, generation=cacheGeneration;
        try{
            const r=await __btWrite({op:'cache-merge',epoch,entries});
            if(generation!==cacheGeneration)return true;
            advanceCache(r.epoch);
            // A newer translation under the same key may already be pending.
            for(const [k,v] of Object.entries(entries)){
                if(dirtyCache.get(k)===v)dirtyCache.delete(k);
            }
            mergeCacheSnapshot(r.value);
            return true;
        }catch{
            notify('翻译缓存未保存，译文仍保留在当前页面，可重试或导出缓存');
            return false;
        }
    }
    async function flushBubbleCache(){
        // Visibility changes, pagehide and import can all wait for the same
        // write. Recheck ownership on every wakeup before starting another.
        while(cacheWrite)if(!await cacheWrite)return false;
        if(cfg.persistCache===false || !dirtyCache.size)return true;
        cacheWrite=writeBubbleBatch();
        let ok=false;
        try{ok=await cacheWrite;return ok;}
        finally{
            cacheWrite=null;
            if(ok && dirtyCache.size)saveBubbleCache();
        }
    }

    function saveBubbleCache(){
        // Continuous translation must not postpone the first pending write indefinitely.
        if(bubbleSaveTimer!=null)return;
        bubbleSaveTimer=setTimeout(()=>{bubbleSaveTimer=null;void flushBubbleCache();},1000);
    }
