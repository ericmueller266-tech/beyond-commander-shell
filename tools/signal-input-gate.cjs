'use strict';

function signalInputGate() {
    const plain=trackPlain(input);
    let permit=null, suspended=null, restored=null;
    function restoredDraft(id) {
        invalidate();
        plain.clear();
        // The bridge restores .value without an input event, before the
        // conversation preferences load. Keep the original scope, not a permit.
        restored=id===state.activeId && input.value ? {text:input.value,safe:signalScope(state,input)} : null;
    }
    input.addEventListener('input',e=>{if(e.isTrusted||applyingDraft)restored=null;},true);
    function invalidate() {
        suspended=confirmed=permit=null;
        draftRequest++;
        busy=false;
    }
    function verified(draft=confirmed) {
        return !!draft?.safe && signalValueMatches(input) && draft.safe() && draft.rev===configRev && isSameDraft(draft,snap());
    }
    // Bind only the file reader's own append. At send time neither equal
    // text nor an equal file count can authorize a replacement attachment.
    function watchAttachments(event) {
        if(!event?.isTrusted || !['change','paste','drop'].includes(event.type))return;
        let current=signalScope(state,input);
        const rev=configRev;
        return file=>{
            permit=null;
            if(!current || !current() || configRev!==rev || state.composerId!==state.activeId ||
                blocked() || !signalValueMatches(input)){
                current=null;
                state.pendingAttachments.push(file);
                return;
            }
            const reviewed=verified()?confirmed:null;
            const refresh=!confirmed && !suspended && plain.afterAppend();
            state.pendingAttachments.push(file);
            current=signalScope(state,input);
            if(reviewed)confirmed={...reviewed,safe:current};
            if(refresh)refresh();
        };
    }
    function blocked() {
        return !input.isConnected || state.threadLoading || !state.activeId || state.sending || document.hidden ||
            productivity.isOpen() || composing || Date.now()<imeUntil || busy;
    }
    function beforeSend(){
        const once=permit;
        permit=null;
        if(!once || blocked() || once.until<Date.now() || !once.safe() || !signalValueMatches(input)) return true;
        if(!input.value) return false;
        if(!verified(once.result) || (!once.recovered && confirmed!==once.result) || chineseProblem(input.value))return true;
        // Edits stay in the same input on failure. Retain only the exact
        // comparison snapshot for a fresh gesture. The permit was consumed.
        if(!state.editing)confirmed=null;
        restored=null;
        plain.clear();
        return false;
    }
    function authorize(event) {
        if(!event.isTrusted || event.repeat || !['keydown','click'].includes(event.type) ||
            event.type==='click' && event.detail!==1 || blocked() || reviewGuard())return false;
        if(input.value && !verified() && !needsReview()) {
            const prior=confirmed || suspended;
            const fresh=!!state.activeId && state.composerId===state.activeId && !state.editing &&
                !state.pendingAttachments?.length && signalValueMatches(input);
            if(prior && fresh && prior.safe?.(undefined,true) && isSameDraft(prior,snap()) &&
                plainDraft(input.value)===input.value && !chineseProblem(input.value)){
                confirmed={...prior,rev:configRev,safe:signalScope(state,input)};
                suspended=null;
            } else {
                const checked=plain(fresh);
                if (checked) confirmed={...snap(),...checked};
                else if (plain.reason()==='no-typed' && !confirmed && !suspended &&
                    fresh && (!state.replyTo || restored) &&
                    (!restored || restored.safe(undefined,true) || emojiOnlyEdit(restored.text,input.value) && restored.safe(input.value,true)) &&
                    state.composerId===state.activeId &&
                    plainDraft(input.value)===input.value && !chineseProblem(input.value)) {
                    const draft={...snap(),rev:configRev,safe:signalScope(state,input)};
                    if(!verified(draft))return false;
                    permit={result:draft,recovered:true,until:Date.now()+300,
                        safe:()=>state.composerId===draft.id && draft.safe()};
                    return true;
                }
            }
        }
        if(input.value && !verified()){
            if (plainDraft(input.value)!==null) {
                console.warn('[bt-signal-web] plain-rejected:', plain.reason());
                draftStatus.textContent=!signalValueMatches(input)?'输入框与实际草稿不一致，未发送':
                    state.composerId!==state.activeId?'聊天正在切换，请等加载完成后再发送':
                    state.pendingAttachments?.length?'附件或说明已变化，请重新核对':
                    state.editing?'编辑状态已变化，请核对正在修改的消息':
                    needsReview()?'请先核对译文':
                    '草稿已变化，无法确认当前正文，请重新编辑后发送';
                return false;
            }
            draftStatus.textContent='请先'+(shortcutEnabled()?'按翻译快捷键':'按回车')+'翻译，再核对发送';
            return false;
        }
        if(chineseProblem(input.value)){draftStatus.textContent='请核对发送语言，中文原文仅在目标为中文时可发';return false;}
        const diff=entityDifference(confirmed?.original,input.value);
        if(diff && (!window.confirm(diff+'\n确认按当前内容发送？') || !verified() || blocked()))return false;
        permit={result:confirmed,safe:signalScope(state,input),until:Date.now()+300};
        return true;
    }
    signalEdits(input,()=>!permit && !blocked() && confirmed?.safe && confirmed.id===state.activeId &&
        confirmed.epoch===snap().epoch ? confirmed : null,invalidate,s=>{confirmed=s;});
    input.addEventListener('compositionstart',invalidate,true);
    document.addEventListener('visibilitychange',()=>{
        if(!document.hidden)return;
        // A translated write clears the trusted typing record. Keep only the
        // comparison data across a hide, never a live permit or auto-send.
        const previous=confirmed || suspended;
        invalidate();
        suspended=previous;
    });
    input.addEventListener('keydown',e=>{
        if(e.key!=='Enter' && e.code!=='NumpadEnter' && e.code!=='Enter')return;
        if(editingGesture(e))return;
        e.stopImmediatePropagation();
        if(composing)return;
        e.preventDefault();
        if(!e.isTrusted||e.altKey||e.metaKey||e.ctrlKey)return;
        if(e.repeat||busy||state.sending)return;
        if(!signalValueMatches(input)){
            invalidate();draftStatus.textContent='输入框与实际草稿不一致，未发送';return;
        }
        if(Date.now()<imeUntil){
            const safe=signalScope(state,input), ticket=++draftRequest;
            setTimeout(()=>{
                if(ticket===draftRequest && safe() && !blocked() && !shortcutEnabled() && cfg.draft!=='off' && plainDraft(input.value)===null)
                    void translateDraft();
            },imeUntil-Date.now()+1);
            return;
        }
        if(blocked())return;
        if(verified()||plainDraft(input.value)!==null)return sendPressed(e);
        if(shortcutEnabled())draftStatus.textContent='请先按 '+shortcutEnabled.chord()+' 翻译，再按回车发送';
        else if(cfg.draft==='off')draftStatus.textContent='请开启输入翻译通道，未发送';
        else void translateDraft();
    },true);
    for(const type of ['keypress','keyup','beforeinput'])input.addEventListener(type,e=>{
        if(type==='beforeinput'?!/^insert(Paragraph|LineBreak)$/.test(e.inputType):
            e.key!=='Enter'&&e.code!=='NumpadEnter'&&e.code!=='Enter')return;
        if(editingGesture(e))return;
        e.stopImmediatePropagation();
        e.preventDefault();
    },true);
    const button=document.querySelector('#sendBtn');
    if(button)bindSignalPress(button,input,blocked);
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','keydown','keypress','keyup']){
        button?.addEventListener(type,e=>{
            if(type.startsWith('key')&&!['Enter',' '].includes(e.key))return;
            e.stopImmediatePropagation();
            if(type.startsWith('key'))e.preventDefault();
        },true);
    }
    input.closest('form')?.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);
    return {beforeSend,authorize,verified,restoredDraft,watchAttachments,manualReady:()=>!blocked()};
}

module.exports = signalInputGate;
