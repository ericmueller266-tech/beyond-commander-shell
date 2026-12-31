    function needsProviderSetup(id){if(isCustomProvider(id)){try{normalizeCustomProfile(id,cfg.profiles?.[id]);return false;}catch{return true;}}return id!=='off'&&id!=='google'&&id!=='edge'&&id!=='local'&&id!=='hymt'&&!cfg.profiles[id]?.key;}
    function refreshCustomLanes(){for(const which of LANES){const sel=barRefs[which]?.sel;if(!sel)continue;sel.replaceChildren();for(const [v,t] of [['off','关闭'],...compactProviders(PROVIDERS,cfg.profiles,customProviderOptions(cfg.profiles))]){const o=make('option',isCustomProvider(v)?t:shortProvider(t),sel);o.value=v;o.title=t;}sel.value=Array.from(sel.options).some(o=>o.value===cfg[which])?cfg[which]:'off';}}
    function shortProvider(t){const s=String(t).replace(/（[^）]*）|\([^)]*\)/g,'').trim();return s||String(t);}
    function openSettings(initial) {
        if (settings?.isConnected) {
            const wasToggle = initial === undefined;
            settings.remove(); settings = null;
            if (wasToggle) return;
        }
        settings = make('div', null, ui);
        settings.id = 'ct-settings'; settings.className = 'ct-panel';

        const heading = make('div', null, settings);
        heading.className = 'settings-heading';
        make('strong', '翻译偏好', heading);
        button('关闭', heading, () => {  settings.remove(); settings = null; }).className = 'bt-quiet';

        make('p','通道和密钥请在指挥舱首页「AI 密钥」管理。',settings);
        function channelSummary(cfg){
    return [['draft','草稿'],['bubble','气泡'],['reverse','回译']].map(([lane,label])=>{
        const profile=cfg.profiles?.[cfg[lane]];
        if(!profile||cfg[lane]==='off')return '';
        const key=String(profile.key||'').trim();
        const model=String(profile.model||'').trim();
        const mask=key?'••••'+(key.length>4?' '+key.slice(-4):''):'';
        const detail=[key&&model.includes(key)?'':model,mask].filter(Boolean).join(' · ');
        return detail?label+'：'+detail:'';
    }).filter(Boolean).join('　');
}
        const summary=make('p','',settings);
        settings.refreshChannelSummary=()=>{summary.textContent=channelSummary(cfg);summary.hidden=!summary.textContent;};
        settings.refreshChannelSummary();
        async function saveCurrent(close=false){
            try{
                const prompts=Object.fromEntries(Object.entries(promptFields).map(([lane,node])=>{
                    const value=validatePrompt(node.value);tonePrompt(value,cfg.tone);return [lane,value];
                }));
                const old=cfg;
                cfg={...cfg,prompts,context:Math.max(0,Math.min(8,Number(ctx.value)||0))};
                if(!await saveCfg()){cfg=old;return false;}
                if(close){settings.remove();settings=null;}syncBar();scheduleReverse();scheduleScan();
                return true;
            }catch(e){notify(e.message);return false;}
        }
        const ctxLabel = make('label', '智能回复上下文条数（0–8）', settings), ctx = make('input', null, ctxLabel);
        ctx.type = 'number'; ctx.min = 0; ctx.max = 8; ctx.value = cfg.context;

        const promptBox = make('details', null, settings); promptBox.className = 'translation-prompts';
        make('summary', '自定义提示词 · AI 通道', promptBox);
        make('p', '按用途设置，当前网站的所有 AI 通道共用；Google、DeepL 不支持。留空使用默认规则，填写内容补充语气、术语和风格；{target_language} 会替换为目标语言。', promptBox);
        const promptFields = {};
        for (const [lane,label] of PROMPT_LANES) {
            const field = make('label', label + '提示词', promptBox), area = make('textarea', null, field);
            area.rows = 4; area.maxLength = MAX_PROMPT_LENGTH; area.style.cssText = 'box-sizing:border-box;display:block;width:100%;resize:vertical;min-height:72px'; area.setAttribute('aria-label', label + '提示词'); area.dataset.promptLane = lane;
            area.placeholder = '留空使用默认规则'; area.value = getCustomPrompt(cfg.prompts, lane); promptFields[lane] = area;
            button('恢复默认 · ' + label, promptBox, () => {area.value = '';});
        }
        make('small', '修改后点击保存生效；不会发送测试请求。提示词也会发送给所选服务商。', promptBox);
        const footer = make('div', null, settings);
        footer.className = 'settings-actions';
        button('保存设置并关闭', footer, () => saveCurrent(true)).className = 'bt-primary';
        make('p', '翻译文字会发送给所选服务商；智能回复还会附带所选条数的上下文。服务商密钥不会包含在翻译缓存备份中。', settings);


        const cacheTools = make('details', null, settings);
        cacheTools.className = 'cache-tools';
        make('summary', '翻译缓存 · 备份与清理', cacheTools);
        button('导出翻译缓存', cacheTools, () => {
            try {
                const data = { format: 'chat-translation-cache', version: 1, origin: location.origin, createdAt: Date.now(), entries: Object.entries(bubbleCache) };
                const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
                const a = make('a');
                a.href = url; a.download = '翻译缓存-' + location.hostname + '.json'; a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                notify('已导出 ' + data.entries.length + ' 条缓存；备份包含原文与译文，请妥善保存');
            } catch (e) { notify(e.message); }
        });
        button('导入翻译缓存', cacheTools, () => {
            const file = make('input');
            file.type = 'file'; file.accept = '.json';
            file.onchange = async () => {
                try {
                    const f = file.files[0];
                    if (!f) return;
                    if (f.size > 50 * 1024 * 1024) throw Error('缓存备份超过 50 MiB，请使用较小的备份');
                    const data = JSON.parse(await f.text());
                    if (!data || data.format !== 'chat-translation-cache' || data.version !== 1 || data.origin !== location.origin || !Array.isArray(data.entries) || data.entries.length > 100000) throw Error('缓存文件格式错误或不属于当前网站');
                    for (const e of data.entries) {
                        if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== 'string' || e[0].length > 100000 || !e[1] || typeof e[1].text !== 'string' || e[1].text.length > 200000) throw Error('缓存条目内容无效');
                    }
                    if(!await flushBubbleCache())return;
                    const entries={};
                    for(const [k,v] of data.entries){
                        if(['__proto__','prototype','constructor'].includes(k))continue;
                        entries[k]={text:v.text,t:Number(v.t)||Date.now()};
                    }
                    const generation=cacheGeneration;
                    const result=await __btWrite({op:'cache-merge',epoch:cacheEpoch,entries,preferExisting:true});
                    if(result.stale || generation!==cacheGeneration || result.epoch!==cacheEpoch)throw Error('缓存刚被其他页面清理，请重新导入');
                    mergeCacheSnapshot(result.value);clearBubbles();scheduleScan();
                    notify('缓存导入完成，已有译文优先保留（最多保留 800 条）');
                } catch (e) { notify('导入失败：' + e.message); }
            };
            file.click();
        });
        make('p', '缓存备份包含聊天原文和译文，不包含密钥。仅能导入同一网站的备份。导入会合并，不清空已有缓存。', settings);
        button('清理翻译缓存', cacheTools, async () => {
            if (!confirm('清理后再次翻译会重新使用额度。确定清理当前网站的翻译缓存？')) return;
            clearTimeout(bubbleSaveTimer);
            try{
                const generation=cacheGeneration;
                const r=await __btWrite({op:'cache-clear'});
                if(generation===cacheGeneration)advanceCache(r.epoch);
                cache.clear();
            }
            catch(e){notify('缓存未清理：'+e.message);return;}
            clearBubbles(); scheduleScan();
            notify('缓存已清理');
        });
        button('关闭', cacheTools, () => {  settings.remove(); settings = null; });
        settings.append(footer);
    }
