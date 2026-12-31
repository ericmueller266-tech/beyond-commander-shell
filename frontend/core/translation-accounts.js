    const commanderIds=rows=>(rows||[]).filter(r=>r?.id?.startsWith('commander-')).map(r=>r.provider);
    const managedProviders=new Set(commanderIds(cfg.savedKeys));
    function mergeCommanderProfiles(current,library){
        // The host already resolved local overrides and the selected homepage key.
        // Do not let an older Signal snapshot replace it or turn its lane off.
        if(!managedProviders.size)return applyLibraryState(current,library);
        const keep=id=>!managedProviders.has(id);
        const workbench={...current.workbench,sharedIds:current.workbench.sharedIds.filter(keep)};
        return applyLibraryState({...current,workbench},{...library,items:library.items.filter(row=>keep(row.id))});
    }
    async function reloadCommanderKeys(){
        const revision=++commanderRevision;
        try{
            const k=__k(KEY), fresh=(await chrome.storage.local.get([k]))[k]||{};
            if(revision!==commanderRevision)return;
            const profiles=fresh.profiles||{};
            const affected=new Set([...commanderIds(cfg.savedKeys),...commanderIds(fresh.savedKeys)]);
            for(const id of affected)managedProviders.add(id);
            const active=LANES.some(l=>affected.has(cfg[l]));
            for(const id of affected){
                if(profiles[id])cfg.profiles[id]=structuredClone(profiles[id]);
                else delete cfg.profiles[id];
            }
            cfg.savedKeys=migrateSavedKeys(fresh.savedKeys,cfg.profiles);
            if(active){configRev++;invalidate(true);cache.clear();}
            refreshWebSessionControls();

        }catch{notify('通道刷新失败，请重新打开网页');}
    }
