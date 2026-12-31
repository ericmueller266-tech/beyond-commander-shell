    let uiStyle, uiParts, replyClock;
    function ensureUI() {
        if (!document.body) return;
        if (uiParts) {
            if (!uiStyle.isConnected) (document.head || document.documentElement).append(uiStyle);
            if (ui.isConnected && ui.contains(strip) && ui.contains(tab) && ui.contains(rail)) return;
            // 网站可能先拆掉工具栏子节点。保留原组件、监听及草稿，不接管仍在弹窗内的安全框。
            safeComposer?.suspend();
            for (const node of uiParts) if (!node.parentNode) ui.append(node);
            if (!ui.isConnected) document.documentElement.append(ui);
            safeComposer?.layout();
            return;
        }
        if (ui?.isConnected) return;
        const style = uiStyle = make('style', null, document.head || document.documentElement);
        style.id = 'bt-ui5-style';
        style.textContent = `
// #include core/rail-base.css
`;
        ui = make('div', null, document.documentElement);
// #target web desktop
        ui.id = 'ct-ui'; ui.dataset.trOwned = '1'; btDesign.apply();
// #endtarget
// #target compat
        ui.id = 'ct-ui'; ui.dataset.trOwned = '1';
// #endtarget

        buildBar();

        toast = make('div', null, ui); toast.id = 'ct-toast'; toast.className = 'ct-panel'; toast.hidden = true;
        confirmation = make('div', null, ui); confirmation.id = 'ct-confirm'; confirmation.className = 'ct-panel'; confirmation.hidden = true;


        replyBox = make('div', null, ui); replyBox.id = 'ct-reply'; replyBox.className = 'ct-panel'; replyBox.hidden = true;
        const rhead = make('header', null, replyBox);
        make('b', '智能回复 · 点选填入中文', rhead);
        button('✕', rhead, cancelReply);
        replyList = make('div', null, replyBox);

        // 选的通道没翻成时问用户要不要改用别的服务（不悄悄发给第三方）
        consentBox = make('div', null, ui); consentBox.id = 'ct-consent'; consentBox.className = 'ct-panel'; consentBox.hidden = true;
        consentBox.setAttribute('role', 'alertdialog'); consentBox.setAttribute('aria-label', '换翻译通道');
        consentText = make('p', '', consentBox);
        const consentRow = make('div', null, consentBox); consentRow.className = 'ct-consent-actions';
        consentYes = button('改用', consentRow, acceptConsent); consentYes.classList.add('bt-primary');
        button('不用', consentRow, declineConsent);

        recovery = make('div', null, ui); recovery.id = 'ct-recovery'; recovery.className = 'ct-panel'; recovery.hidden = true;
        make('b', '替换失败：可复制译文', recovery);
        recoveryText = make('textarea', null, recovery); recoveryText.readOnly = true;
        button('复制译文', recovery, async () => {
            try { await GM_setClipboard(recoveryText.value); notify('译文已复制'); }
            catch { recoveryText.focus(); recoveryText.select(); notify('请按 Ctrl+C 复制'); }
        });
        button('关闭', recovery, () => recovery.hidden = true);
        function connectReplies({send,read,apply,offlineKey}){
 const pick=({phrases,terms})=>({phrases,terms});
 let revision=0,tail=Promise.resolve(),pending=false,dirty=false;
 const enqueue=work=>{const result=tail.then(work);tail=result.catch(()=>{});return result;};
 function queued(){
   if(!offlineKey)return null;
   try{return JSON.parse(localStorage.getItem(offlineKey)||'null');}catch{return null;}
 }
 async function exchange(edit){
   const current=read(),saved=queued();
   const delta=saved?{before:saved.before,next:edit?.next||saved.next}:edit;
   let result;
   try{
     result=await send({revision,...(!revision?{legacy:delta?.before||pick(current)}:{}),...delta});
   }catch(e){
     if(!edit) return;
     if(!offlineKey)throw e;
     localStorage.setItem(offlineKey,JSON.stringify(delta));
     await apply(delta.next,true);
     return;
   }
   if(result?.error)throw Error(result.error);
   if(!result?.unchanged){
     if(!result?.revision||!Array.isArray(result.phrases)||!Array.isArray(result.terms))throw Error('共享库未就绪');
     await apply(pick(result),!!edit);
     revision=result.revision;
   }
   if(saved)localStorage.removeItem(offlineKey);
 }
 const refresh=()=>{
   if(pending){dirty=true;return;}
   pending=true;
   enqueue(()=>exchange(null)).catch(()=>{}).finally(()=>{pending=false;if(dirty){dirty=false;refresh();}});
 };
 window.addEventListener('focus',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 if(offlineKey)setInterval(()=>{if(!document.hidden&&!pending)refresh();},3000);
 else globalThis.__btRefreshReplies=refresh;
 refresh();
 return next=>{
   const before=pick(read());
   return enqueue(async()=>{
     await exchange({before,next:pick(next)});
     if(read().autoReview!==next.autoReview)await apply({...pick(read()),autoReview:next.autoReview},true);
     return true;
   });
 };
}
const saveSharedReplies=connectReplies({send:request=>globalThis.__btRuntime.sharedReplies(request),read:()=>cfg.productivity,apply:async (lists,local)=>{const old=cfg,changed=JSON.stringify(cfg.productivity.terms)!==JSON.stringify(lists.terms);cfg={...cfg,productivity:normalizeProductivity({...cfg.productivity,...lists})};if(changed){configRev++;invalidate(true);cache.clear();}if(local)await saveCfg(false);if(changed){review=null;productivity.invalidate();}productivity.refreshLibrary();if(dockOpenTab()==='replies')dockPanes.replies?.refreshSharedList?.();}});
productivity=createProductivityTools({parent:ui,getValue:()=>cfg.productivity,getContext:productContext,getDraft:()=>value(sync()),getReview:currentReview,notify,extraTabs:workbenchUI.tabs,onRememberReview:()=>productivity.open('memory'),
            setValue:saveSharedReplies,
insertPhrase:async(text,context)=>{const el=sync();if(!el||productContext()!==context||draftTask.busy||editorWrites.busy)throw Error('聊天已变化或输入框正忙，请重新打开工具');if(safeComposer?.insert(el,text))return;const prev=value(el),next=appendPhrase(prev,text);const writer = editorWrites.begin();try{if(!await forceSetText(el,next))throw Error('填入未稳定，请核对输入框');if(productContext()!==context)throw Error('聊天已切换，请核对草稿');observed=value(el);editRev++;translated=null;review=null;draftHistory.remember(prev, clean(next));cancelConfirm();cancelReverse();}finally{writer.close();}gate.remember(el);},
            onReturn:context=>{if(context===productContext()&&editor)editor.focus();}
        });
        uiParts = [...ui.children];
    }
