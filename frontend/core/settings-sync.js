    let savedCfg=structuredClone(stored), settingsTail=Promise.resolve();
    function save() {
        rememberWebPreferences();
        const snapshot=structuredClone(cfg),savingChat=webChatKey();
        const work=settingsTail.then(async()=>{
            try {
                await __btWrite({op:'settings',base:savedCfg,next:snapshot});
                savedCfg=snapshot;
                if(savingChat===webChatKey())lastWebPreference=JSON.stringify(normalizeChatPreferences(snapshot));
                return true;
            }
            catch(e){notify('设置未保存：'+e.message);return false;}
        });settingsTail=work.then(()=>{});return work;
    }
    // BT_LIVE_GLOBAL_TRANSLATION_V1
    const LIVE_FIELDS=['draft','bubble','reverse','lang','tone','translationContext','context','sendMode','livePreview','previewPaid','fontSize','groupTranslate','prompts'];
    const liveSig=o=>{try{const w=o?.workbench||{};return JSON.stringify([LIVE_FIELDS.map(f=>o?.[f]),w.defaults,w.defaultsByScope,w.chats]);}catch{return '';}};
    const CHAT_FIELDS=['draft','bubble','reverse','lang','tone','translationContext'];
    function adoptLive(base,next,normalize,applied){
        const out={...base};
        for(const f of LIVE_FIELDS)if(f in next)out[f]=structuredClone(next[f]);
        if(applied?.sendMode)out.defaultSendMode=applied.sendMode;
        const wb=next.workbench,old=base.workbench;
        if(wb&&typeof wb==='object'&&old&&typeof old==='object'){
            const merged={...old,defaults:wb.defaults??old.defaults,defaultsByScope:wb.defaultsByScope??old.defaultsByScope,chats:wb.chats??old.chats};
            out.workbench=normalize?normalizeWorkbench(structuredClone(merged)):structuredClone(merged);
        }
        if(normalize&&old){
            const patch={};
            for(const f of CHAT_FIELDS){
                if(applied&&Object.hasOwn(applied,f))patch[f]=applied[f];
                else if(!applied&&!wb&&Object.hasOwn(next,f)&&next[f]!==savedCfg[f])patch[f]=next[f];
            }
            if(Object.keys(patch).length){
                const live=structuredClone(out.workbench);
                for(const row of [live.defaults,...Object.values(live.defaultsByScope||{})])if(row)Object.assign(row,patch);
                out.workbench=normalizeWorkbench(live);
            }
        }
        return out;
    }
    let liveIncomplete=false;
    listenStorage(chrome.storage.onChanged,['commander:apply',__k(KEY)],(changes,area)=>{
        if(area!=='local')return;
        const applied=changes['commander:apply']?.newValue;
        const next=changes[__k(KEY)]?.newValue??applied;
        if(!next||typeof next!=='object'||(!applied&&!liveIncomplete&&liveSig(next)===liveSig(savedCfg)))return;
        try{
            liveIncomplete=true;const updated=adoptLive(savedCfg,next,false);cfg=adoptLive(cfg,next,true,applied);
            applyWebSessionPreferences();
            configRev++;invalidate(true);cache.clear();
            refreshWebSessionControls();
            applyAppearanceAll();savedCfg=updated;liveIncomplete=false;
        }catch(e){console.warn?.('[bt] live translation settings',e);throw e;}
    });
    async function saveCfg(invalidateAll=true) {
        if(invalidateAll){configRev++;invalidate(true);cache.clear();}
        return await save();
    }
