    async function deliver(){
        const el=sync();
        if(refresh())return;
        if(!el || busy || ime || !requireReady(el))return;
        const text=clean(outgoingText(field.value)),source=original ?? field.value;
        if(!text || text.length>12000)return say('请分段发送，每段最多 12000 个字符。',true);
        if(pendingChineseTarget(text))return say(pendingLanguageMessage,true);
        const targetHan=leaksChinese(text) && (cfg.lang==='zh-CN' ||
            hanTarget() && original!==null && initialTranslation===field.value && hanOk(text));
        if(leaksChinese(text) && !targetHan)return say('含中文或中文标点，请修改后发送。',true);
        if(original!==null && !targetMatches(text))return say('请核对目标语言，未发送。',true);
        if(editorWrites.busy || draftTask.busy || composing || gate.verifying() || !strictGuardReady() || offline())
            return say('输入框或连接尚未就绪，请稍后重试',true);
        // A web draft is only the replacement target. Never use it as the outgoing body.
        const {caption,editing,staged}=btSite.inlineComposer(el);
        const plainOnly=!caption && !editing && !staged;
        if(editing && (!editSession?.current() || editSession.complete))return say('请关闭后重新编辑。',true);
        const s=snapshot(el,true,watchComposer(el,true)),start=generation,seq=gate.revision();
        if(s.raw==null || s.text==null)return say('无法核对网页输入区，未发送。',true);
        const modelEditor=plainOnly && !s.safe.quoted && composerAdapter.modelMarker(el);
        const fresh=plainOnly && !s.safe.quoted && s.text==='' && s.raw==='';
        const commitProof=fresh && !modelEditor && el.matches('textarea,input,[contenteditable=true]');
        let committed=false,writeChecked=false;
        const current=()=>sync(undefined,s)===el && start===generation && s.url===location.href && s.config===configRev &&
            s.epoch===epoch && s.safe(plainOnly) &&
            !composing && gate.revision()===seq && ready(el) && (!committed || commitProof || el.matches(modelEditor));
        const unchanged=()=>{
            if(!current() || !visible(el))return false;
            const pair=readSendEditor(el,'draftPair');
            return !!pair && pair.text===s.text && pair.raw===s.raw;
        };
        if(!unchanged())return say('输入区或附件有变化，请核对后重试。',true);
        if(cfg.sendMode==='strict' && !window.confirm((editing?'确认保存以下修改？':'确认发送以下内容？')+'\n\n'+text))return;
        busy=true;
        sentFocus=null;
        field.ariaBusy='true';
        stopEchoWatch(el);
        const sentDraft=draft();
        const item=flight={draft:sentDraft,caption,canType:plainOnly || !!(caption && parked && !parked.held)};
        const handoff=focusHandoff(el,current);
        let failure='网页草稿核对失败';
        // Only a fresh, plain message can settle early. A host read of the
        // committed model is extra evidence, never permission to dispatch.
        if(fresh && (modelEditor || commitProof)){
            handoff.confirmCommit=async()=>{
                if(!current() || modelEditor && !el.matches(modelEditor))throw Error();
                if(text.includes('\n') && readSendEditor(el,'visible')!==text)return false;
                committed=await inspect({el,text,commitProof},true);
                if(!current())throw Error();
                // Only a fresh, model-confirmed plain write can use the settling
                // window for the independent host body check. Never carry its
                // result across rewrites or use it as a dispatch permit.
                // Editors that support rollback must first capture ownership
                // after settling, including any flattened multiline paste.
                if(committed && !handoff.replaceLines && (commitProof || !btSite.canClearDraft?.(el))){
                    failure='网页正文核对失败';
                    if(!await gate.verify(el,text,cfg.lang) || !current())throw Error();
                    writeChecked=true;
                }
                return committed;
            };
        }
        pauseTyping();
        if(!editing)showDraft(held);
        held=null;
        field.readOnly=!item.canType;
        field.focus({preventScroll:true});
        let attempted=false,success=false,owned;
        stop();
        say('正在核对草稿…');
        try{
            if(!unchanged() || !await inspectOldDraft(s,plainOnly) || !unchanged() || editorWrites.busy || draftTask.busy || gate.verifying())throw Error();
            const writer = editorWrites.begin();
            cancelConfirm();cancelReverse();translated=review=null;
            try{
                const reuseEmpty=fresh && !ime && s.rev===editRev;
                if(ime)await waitForInput();
                if(!unchanged())throw Error();
                // Some edit dialogs restore the original on empty. Replace the
                // entire selection in one operation and verify the committed body.
                if(!editing){
                    failure='网页旧草稿未清空';
                    // No deletion or intervening edit means the exact empty read
                    // above still describes the replacement target. Never reuse it
                    // across an IME wait, a recovered draft or a changed surface.
                    const empty=reuseEmpty ? s : await clearWebDraft(el,s,current,handoff);
                    if(ime)await waitForInput();
                    if(!current())throw Error();
                    const afterClear=read(el);
                    if(afterClear.occupied || afterClear.raw!==empty.raw || !handoff.active())throw Error();
                }
                failure='写入网页失败';
                if(!await forceSetText(el,text,true,targetHan,handoff) || !current())throw Error();
                if(modelEditor && btSite.canClearDraft?.(el))owned=captureWebDraft(el);
                // Some paste handlers turn newlines into spaces. Only replace
                // that exact projection, after checking the committed model.
                // A failed or ambiguous write never authorizes a send.
                if(owned && btSite.flattenedPaste?.(el,text,owned.text)){
                    if(!current() || !await inspect(owned,true) || !current() || !valid(owned) ||
                        ime || !handoff.active())throw Error();
                    const empty=await clearWebDraft(el,owned,current,handoff,true);
                    if(!current() || !valid(empty) || ime || !handoff.active())throw Error();
                    handoff.replaceLines=true;
                    writeChecked=false;
                    if(!await forceSetText(el,text,true,targetHan,handoff) || !current())throw Error();
                    owned=captureWebDraft(el);
                }
                if(!committed && (handoff.replaceLines || s.clearOnly)){
                    committed=await inspect({el,text},true);
                    if(!committed || !current())throw Error();
                }
                writer.target=text;
                failure='网页正文核对失败';
                if(!writeChecked && !await gate.verify(el,text,cfg.lang))throw Error();
                if(!current())throw Error();
                translated={...captureWritten(el,text,s.safe),verified:true,original:source,approvedBody:text,
                    safeWriteCurrent:current,handoff,targetHan,nativePlain:true,plainOnly,requireModel:committed,
                    commitProof:committed && commitProof,waitForComposition:waitForInput,
                    onDispatch:button=>{
                        item.issued=true;
                        if(plainOnly && button && handoff.active()){
                            item.trackingFocus=true;
                            sentFocus={el,button};
                        }
                    }};
                if(cfg.sendMode==='strict')draftConfirmation.acceptWritten(translated);
            }finally{writer.close();}
            // Let the actual button through only during the verified dispatch.
            if(ime)await waitForInput();
            item.dispatching=true;
            send.hidden=true;
            if(!current())throw Error();
            attempted=true;
            if(!await gate.sendSafe(el,translated))throw Error();
            success=true;
            if(start===generation){
                if(editing){
                    editSession.complete=true;
                    say('');
                }else if(item.caption){
                    keepFollowingText();
                    reset();
                }else say('');
                returnFocus=!item.trackingFocus;
            }
        }catch{
            // Roll back only our own still-bound write. Never clear another
            // draft, an unverified model, or anything after a dispatch attempt.
            if(owned && !attempted && (owned.text===text || btSite.flattenedPaste?.(el,text,owned.text))){
                try{
                    if(flight===item && current() && !ime && handoff.active() && valid(owned) &&
                        await inspect(owned,true) && current() && valid(owned) && !ime && handoff.active()){
                        const writer = editorWrites.begin();
                        try{
                            await clearWebDraft(el,owned,current,handoff,true);
                            observed=value(el);editRev++;
                        }finally{writer.close();}
                    }
                }catch{
                    // The next explicit gesture rechecks any remaining draft.
                }
            }
            if(flight===item && item.caption && ime && !document.hidden)await waitForInput();
            if(flight===item){
                const kept=keepFollowingText();
                if(plainOnly && (field.value || ime))held=sentDraft;
                else{
                    // A staged attachment shares the chat field. During the
                    // read-only check it shows the other draft, not new input.
                    if(staged && !editing && !caption && field.value)held=draft();
                    showDraft(sentDraft);
                }
                const reason=attempted ? (error && notice || (editing?'请先核对修改是否已保存。':'请先核对聊天记录，确认没有发出再重试。')) :
                    failure+(editing?'，未保存。':'，未发送。');
                say(reason+(kept?'下一条已保留在聊天框。':held?'上一条已单独保留。':''),true);
            }
        }finally{
            releaseFocusLocks();
            cancelConfirm();busy=false;field.ariaBusy='false';field.readOnly=false;layout();
            if(editor===el && !host.hidden && document.activeElement===el)field.focus();
            if(flight===item){
                flight=null;
                // A queued gesture belongs only to the unchanged second draft.
                // Never replay it after a failure, settings change or chat switch.
                if(success && item.next && item.next.value===field.value && current())action(item.next.shortcut);
                else if(success && !editing && field.value && !ime){
                    scheduleReverse();
                    if(original===null && previewAllowed())timer=setTimeout(()=>translate(true),450);
                }
            }
        }
    }
