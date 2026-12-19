const fs = require('node:fs');
const path = require('node:path');

// 同一个聊天里，输入框（草稿）翻译和气泡翻译对接：共用一份对话上下文，里面带着气泡已经翻好的中文，
// 模型能看到这个聊天里“哪个外文说法对应哪个中文”，回复时沿用对方的用词、名字和语气。
// 1. 翻译上下文默认 4 条（以前默认 0 条＝不带）；升级时把存着的 0 条统一改成 4 条，只改一次
// 2. 上下文里对方的消息写成「Them: 原文（中文：气泡译文）」
// 3. 「修正并记住」：先按完全一样匹配；匹配不到时，同一个聊天里同一句原文也用人改过的译法（以前上下文一变就对不上）
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/translation-dialogue.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function translationDialogue(patch) {
  edit(path.join(patch, 'contentscript', 'wbx-translate.js'), [
    ["v === 'off' ? t : shortProvider(t)", "v === 'off' || isCustomProvider(v) ? t : shortProvider(t)"],
    ["make('option', shortProvider(tx), sel)", "make('option', isCustomProvider(v)?tx:shortProvider(tx), sel)"],
    ["make('option',shortProvider(t),sel)", "make('option',isCustomProvider(v)?t:shortProvider(t),sel)"],
    ["// The latest choice also becomes this account's default, so chats opened later start with it.", "// 仅在用户主动设为新聊天默认时修改工作区默认值。"],
    ["const next={...workbench,defaultsByScope:{...workbench.defaultsByScope,[scope]:normalizeChatPreferences(prefs)},chats:", "const next={...workbench,chats:"],
    ["cfg={...cfg,...next,workbench:nextWB};if(!await saveCfg())", "cfg={...cfg,...next,workbench:rememberChat(nextWB,environmentScope(),webChatKey(),next)};if(!await saveCfg())"],
    ["const snapshot=structuredClone(cfg);", "const snapshot=structuredClone(cfg),savingChat=webChatKey();"],
    ["savedCfg=structuredClone(snapshot);lastWebPreference=", "savedCfg=structuredClone(snapshot);if(savingChat===webChatKey())lastWebPreference="],
    ["return JSON.stringify([location.href, clean(title)]);",`// 单页聊天可能复用同一个 URL。只认输入框所在会话的稳定标识，不读取消息正文。
        const thread=el?.closest('[data-conversation-id],[data-thread-id],[data-chat-id]');
        const id=thread?.getAttribute('data-conversation-id')||thread?.getAttribute('data-thread-id')||thread?.getAttribute('data-chat-id');
        if(id&&!WA)return JSON.stringify([location.origin,'thread',id]);
        return JSON.stringify([location.href, clean(title)]);`],
    ["if(changes[cacheEpochKey]){", "if(changes['commander:keys'])void reloadCommanderKeys();\n        if(changes[cacheEpochKey]){"],
    ["await flushPendingProfiles(cfg,sharedLibrary);",`for(const id of commanderIds(cfg.savedKeys)){
        if(cfg.workbench.pendingShared?.[id])dropPendingWebShared(id);
    }
    await flushPendingProfiles(cfg,sharedLibrary);`],
    ["const result=applyLibraryState(cfg,sharedLibrary.state);",`const result=mergeCommanderProfiles(cfg,sharedLibrary.state);`],
    ["function refreshWebSessionControls(){",`let commanderRevision=0;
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
            if(active){configRev++;invalidate();cache.clear();}
            refreshWebSessionControls();
            settings?.refreshCommanderOptions?.(affected);
        }catch{notify('通道刷新失败，请重新打开网页');}
    }
    function refreshWebSessionControls(){`],
    ["find(isCustomProvider)||PROVIDERS.find", "find(isCustomProvider)||customProviderOptions(cfg.profiles)[0]?.[0]||PROVIDERS.find"],
    ["const draft = structuredClone(cfg.profiles);",`const draft = structuredClone(cfg.profiles);
        settings.refreshCommanderOptions=ids=>{
            for(const id of ids){
                if(!isCustomProvider(id))continue;
                const p=cfg.profiles[id];
                let opt=Array.from(providerSelect.options).find(o=>o.value===id);
                if(!p){if(id!==prov){opt?.remove();delete draft[id];}continue;}
                if(!opt){opt=document.createElement('option');opt.value=id;providerSelect.insertBefore(opt,providerSelect.lastElementChild);}
                opt.textContent=p.name;
                if(id!==prov)draft[id]=structuredClone(p);
            }
        };`],
    // 两个外部气泡请求可以并行。额外保留输入框优先通道，混元仍由 hyRun 串行执行。
    ['const sched = { limit: 2, backgroundLimit: 1,', 'const sched = { limit: 3, backgroundLimit: 2,'],
    ['// 与 Signal 面板的调度一致：同时最多 2 个请求；输入翻译优先，消息翻译/回翻在后台排队（同时 1 个）',
     '// 预留一个前台名额，混元的本地推理队列仍然串行。'],
    ["try{await __btWrite({op:'bubble-save',key:archiveKey,epoch:epochAtStart,text:out});}catch{notify('本条译文未能存入历史记录，请检查浏览器存储空间');}",
     "void __btWrite({op:'bubble-save',key:archiveKey,epoch:epochAtStart,text:out}).catch(()=>notify('本条译文未能存入历史记录，请检查浏览器存储空间'));"],

    ["const supportsHistory = usesContext(cfg.bubble);",`const previous = records.get(el);
        if (!force && previous?.ready && previous.stableMessage && previous.src === src && previous.sig === sig && previous.row.isConnected) return;
        const supportsHistory = usesContext(cfg.bubble);`],
    ["context: hasContext ? t.contextMessages : [], author:", "context: hasContext && !t.strict ? t.contextMessages : [], author:"],
    ["    // AI channel answered / refused instead of translating: retry once strictly, then use machine translation.", "    // 草稿严格重试时不再附带可能诱发回答的背景对话。"],
    ["out.translationContext=Math.max(0,Math.min(12,Number.isInteger(source.translationContext)?source.translationContext:0));",
     "out.translationContext=Math.max(0,Math.min(12,Number.isInteger(source.translationContext)?source.translationContext:4));"],
    [" if(new TextEncoder().encode(JSON.stringify(out)).length>2*1024*1024)throw Error('聊天设置和修订超过 2 MB，请清理旧条目');",
     " // 对接草稿和气泡：以前默认不带上下文（0 条）。升级时把存着的 0 条统一改成 4 条，只改这一次（之后改回 0 就是 0）\n" +
     " if(value.contextV2!==true){const bump=p=>{if(p&&p.translationContext===0)p.translationContext=4;};bump(out.defaults);Object.values(out.defaultsByScope).forEach(bump);Object.values(out.chats).forEach(bump);}\n" +
     " out.contextV2=true;\n" +
     " if(new TextEncoder().encode(JSON.stringify(out)).length>2*1024*1024)throw Error('聊天设置和修订超过 2 MB，请清理旧条目');"],
    ["function correctionFor(workbench,{scope,lane,to,source,variant}){return workbench.memory.find(row=>row.scope===scope&&row.lane===lane&&row.to===to&&row.source===source&&row.variant===variant)||null;}",
     "function correctionFor(workbench,{scope,lane,to,source,variant}){const same=workbench.memory.filter(row=>row.scope===scope&&row.lane===lane&&row.to===to&&row.source===source);return same.find(row=>row.variant===variant)||same.sort((a,b)=>(b.updated||0)-(a.updated||0))[0]||null;}"],
    ["            if (!forReply) return `${isIncoming(el) ? 'Them' : 'Me'}: ${contextExcerpt(txt,Math.min(1200,Math.floor(8000/count)))}`;",
     "            // 对接：对方的消息带上气泡已经翻好的中文，草稿翻译能沿用这个聊天里的说法\n" +
     "            if (!forReply) { const r = isInput && records.get(el), out = r && r.ready && r.src === txt && typeof r.output === 'string' ? r.output.trim() : ''; const zh = out && out !== txt.trim() ? contextExcerpt(out, 300) : ''; return `${isIncoming(el) ? 'Them' : 'Me'}: ${contextExcerpt(txt,Math.min(isInput?600:300,Math.floor((isInput?2400:1200)/count)))}${zh ? '（中文：' + zh + '）' : ''}`; }"],
  ]);
};
