    function webLabel(){return __btContextInfo.label||labelFor(cfg.workbench,environmentScope(),__btContextInfo.identified?'当前工作区':'工作区未识别');}
    const sharedLibrary=new TranslationLibraryClient(async payload=>{const result=await chrome.runtime.sendMessage({channel:'__bt_translation_library_v46',request:payload});if(!result?.ok)throw Error(result?.error||'本机统一库未连接');return result.value;},cfg.workbench.sharedRevision);
    async function mergeWebLibrary(deletedId=null){if(typeof deletedId==='string')dropPendingWebShared(deletedId);for(const id of commanderIds(cfg.savedKeys)){
        if(cfg.workbench.pendingShared?.[id])dropPendingWebShared(id);
    }
    await flushPendingProfiles(cfg,sharedLibrary);const result=mergeCommanderProfiles(cfg,sharedLibrary.state);if(!result.changed)return;const old=cfg;cfg=result.next;if(!await saveCfg(result.affectsActive)){cfg=old;throw Error('统一配置已读取，但本页保存失败');}refreshWebSessionControls();}
    function dropPendingWebShared(id){const pending={...cfg.workbench.pendingShared};delete pending[id];cfg={...cfg,workbench:{...cfg.workbench,pendingShared:pending}};}
    async function pullWebLibrary(){try{await sharedLibrary.pull();if(!settings?.isConnected)await mergeWebLibrary();}catch{}}
    function webInstruction(lane,text,to,mode='translate'){return isAIProvider(cfg[lane])?terminologyPrompt(withAddress(tonePrompt(getCustomPrompt(cfg.prompts,mode==='reply'?'reply':lane),cfg.tone),lane),cfg.productivity,text,to):'';}
    function webVariant(lane,text,to,contextMessages=[],mode='translate'){return JSON.stringify([channelSignature(lane),promptSignature(webInstruction(lane,text,to,mode)),...(contextMessages.length?[contextSignature(contextMessages)]:[])]);}
    function webReviewRecord(){const r=currentReview();return r?{scope:webChatKey(),lane:'draft',to:r.language,source:r.original,text:r.translated,variant:r.memoryVariant||webVariant('draft',r.original,r.language,r.contextMessages||[]),context:r.contextMessages||[],configRevision:r.config}:null;}
    function refreshCorrection(record,previous){
        if(record?.lane!=='bubble'||record.scope!==webChatKey())return;
        for(const [el,row] of records){
            if(!row.ready||row.src!==record.source||row.to!==record.to||!el.isConnected||!sameBubble(el,row)||original(el)!==row.src)continue;
            const query={...record,variant:row.memoryVariant};
            const saved=correctionFor(cfg.workbench,query);
            if(saved?.text===correctionFor(previous,query)?.text)continue;
            if(saved){
                row.output=saved.text;
                row.text.textContent=renderedTranslation(row.src,saved.text);
            }else{
                row.row.remove();
                records.delete(el);
            }
        }
    }
    async function saveWebCorrection(record,text){
        if(!webChatKey()||record.scope!==webChatKey())throw Error('聊天已切换，请重新打开修订');
        const exists=record.id&&cfg.workbench.memory.some(r=>r.id===record.id),r=currentReview();
        // 已完成的译文可跨设置版本保留，修订只认打开时的消息行和编辑期间的配置版本。
        if(!exists&&record.lane==='bubble'&&![...records].some(([el,row])=>record.editId&&row.editId===record.editId&&el.isConnected&&row.ready&&row.to===record.to&&row.src===record.source&&original(el)===record.source&&sameBubble(el,row)))throw Error('消息已变化，请重新打开修订');
        if(!exists&&record.configRevision!==configRev)throw Error('翻译设置已变化，请重新打开修订');
        if(!exists&&record.lane==='draft'&&(!r||r.original!==record.source||r.translated!==record.text))throw Error('草稿已变化，未写入旧修订');
        if(record.lane==='draft'){const problem=chineseProblem(text);if(problem&&record.to!=='ja')throw Error(problem.message);if(text.length>12000)throw Error('修订超过草稿长度限制');}
        const old=cfg,applyDraft=record.lane==='draft'&&r&&r.original===record.source&&r.language===record.to&&
            r.memoryVariant===record.variant&&(!exists||r.translated===record.text);
        cfg={...cfg,workbench:rememberCorrection(cfg.workbench,{...record,text})};
        if(!await saveCfg()){cfg=old;throw Error('修订保存失败，原数据保留');}
        if(applyDraft){
            // 写入和存储回显都会更新配置版本，重核当前语言和翻译设置，沿用翻译时的会话、正文和引用。
            const owner={...r,epoch,config:configRev};
            const el=owner.el;
            productivity.close(false);
            if(composing||editorWrites.busy||draftTask.busy||!valid(owner)||owner.chatRevision!==chatRevision||record.scope!==webChatKey()||
                record.to!==cfg.lang||webVariant('draft',record.source,record.to,r.contextMessages)!==record.variant)
                throw Error('修订已记住，输入框、设置或引用已变化，未应用到草稿');
            const writer = editorWrites.begin();
            try{
                if(!await forceSetText(el,text))throw Error('修订已记住，但填入未稳定，请核对输入框');
                if(editor!==el||stamp(el)!==owner.mark)throw Error('聊天已切换，未授权发送');
                observed=value(el);editRev++;translated=snapshot(el);draftHistory.remember(record.source, observed);
                review={...translated,original:record.source,translated:observed,language:record.to,provider:r.provider,memoryVariant:record.variant,contextMessages:r.contextMessages};
                notify('修订已记住并填入草稿，请核对后发送');
            }finally{writer.close();}
            gate.remember(el);
        }
        refreshCorrection(record,old.workbench);
        scheduleScan();
    }
    let correctionEditId=0;
    function openMessageCorrection(el){const r=records.get(el);if(!r||!r.ready||r.src!==original(el)||!sameBubble(el,r))return notify('请等当前译文完成后再修订');r.editId=++correctionEditId;workbenchUI.seedMemory({scope:webChatKey(),lane:'bubble',to:r.to,source:r.src,text:r.output||r.text.textContent,variant:r.memoryVariant,context:r.contextMessages,configRevision:configRev,editId:r.editId});productivity.open('memory');}
    const workbenchUI=createWorkbenchTabs({
        getState:()=>cfg,getChatScope:webChatKey,getLabel:webLabel,
        providers:()=>[['off','关闭'],...compactProviders(PROVIDERS,cfg.profiles,customProviderOptions(cfg.profiles))],
        contextPreview:count=>getRecentContext(editor,count),
        async saveSession(next,{asDefault,label}){if(!webChatKey())throw Error('请先打开聊天');validateToneBudget(cfg.prompts,next.tone);const old=cfg,nextWB=normalizeWorkbench({...cfg.workbench,labels:{...cfg.workbench.labels,[environmentScope()]:label},...(asDefault?{defaultsByScope:{...cfg.workbench.defaultsByScope,[environmentScope()]:next}}:{})});cfg={...cfg,...next,workbench:rememberChat(nextWB,environmentScope(),webChatKey(),next)};if(!await saveCfg()){cfg=old;throw Error('聊天设置保存失败');}try{const response=await chrome.runtime.sendMessage({channel:'__bt_translation_context_v46',label});if(response?.ok)__btContextInfo=response.value;}catch{}refreshWebSessionControls();scheduleScan();},
        async resetSession(){const old=cfg,nextWB={...cfg.workbench,chats:{...cfg.workbench.chats}};delete nextWB.chats[webChatKey()];cfg={...cfg,...chatPreferences(nextWB,environmentScope(),webChatKey()),workbench:nextWB};lastWebPreference=JSON.stringify(normalizeChatPreferences(cfg));if(!await saveCfg()){cfg=old;throw Error('恢复设置失败');}refreshWebSessionControls();scheduleScan();},
        getReviewRecord:webReviewRecord,saveCorrection:saveWebCorrection,
        async forgetCorrection(id){const old=cfg;cfg={...cfg,workbench:{...cfg.workbench,memory:cfg.workbench.memory.filter(r=>r.id!==id)}};if(!await saveCfg()){cfg=old;throw Error('删除修订失败');}refreshCorrection(old.workbench.memory.find(r=>r.id===id),old.workbench);scheduleScan();}
    });
    setInterval(()=>{if(!document.hidden)void pullWebLibrary();},30000);
    window.addEventListener('focus',async()=>{try{const response=await chrome.runtime.sendMessage({channel:'__bt_translation_context_v46'});if(response?.ok){const previous=__btContextInfo.scope;__btContextInfo=response.value;if(previous!==__btContextInfo.scope){invalidate();applyWebSessionPreferences();}paintWebEnvironment();}}catch{}void pullWebLibrary();});
