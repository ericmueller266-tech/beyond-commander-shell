'use strict';

// GIF preview editors live outside #composerInput and have separate send
// callbacks. Bind authorization to the exact preview node and reply.
function protectCaption(caption, buttons) {
    const plain=trackPlain(caption);
    const preview=signalScope(state,caption);
    let version=0, result, composing=false, until=0, translating=false;
    const invalidate=()=>{version++;result=null;};
    const hint=text=>toast(text,true);
    signalEdits(caption,()=>!composing && Date.now()>=until ? result : null,invalidate,s=>{result=s;});
    caption.addEventListener('compositionstart',()=>{invalidate();composing=true;},true);
    caption.addEventListener('compositionend',()=>{composing=false;until=Date.now()+100;},true);
    for (const type of ['keydown','keypress','keyup','beforeinput']) caption.addEventListener(type,async e=>{
        const enter=e.key==='Enter'||e.code==='NumpadEnter'||e.code==='Enter';
        const shortcut=shortcutEnabled() && type==='keydown' && draftChord(e)===shortcutEnabled.chord();
        if (!shortcut && !enter && !(type==='beforeinput' && /^insert(Paragraph|LineBreak)$/.test(e.inputType))) return;
        if (editingGesture(e))return;
        e.stopImmediatePropagation();
        if (composing)return;
        e.preventDefault();
        if (type!=='keydown'||!e.isTrusted)return;
        if (Date.now()<until || e.repeat || translating || plainDraft(caption.value)!==null) return;
        invalidate();
        if (shortcutEnabled()&&!shortcut)return hint('请先按翻译快捷键翻译说明文字');
        if (!caption.value)return;
        if (!state.activeId||cfg.draft==='off'||state.threadLoading)return hint('聊天或翻译通道未就绪');
        const current=version, rev=configRev, safe=signalScope(state,caption);
        translating=true;
        try {
            const captionValid=()=>current===version && configRev===rev && !document.hidden && safe() && signalValueMatches(caption);
            const out=await translateText({id:state.activeId,message:'caption',text:caption.value,to:cfg.lang,lane:'draft',force:true,context:[],captionValid});
            if (!captionValid())return;
            if (!out?.trim()||chineseProblem(out))return hint('说明文字仍含中文或为空，未发送');
            const original=caption.value;
            caption.value=out;
            if (caption.value!==out || !signalValueMatches(caption))return hint('说明文字写入异常，未发送');
            await Promise.resolve();
            if (version===current && configRev===rev && safe(out) && signalValueMatches(caption)) {
                result={rev,original,safe:signalScope(state,caption)};
                toast(entityDifference(original,out)||'说明已翻译，请核对后点击发送');
            }
        } catch {if(version===current)hint('说明翻译失败，未发送');}
        finally {translating=false;}
    },true);
    const blocked=()=>translating||composing||Date.now()<until||document.hidden||!caption.isConnected||state.threadLoading||state.sending;
    for(const b of buttons)bindSignalPress(b,caption,blocked);
    for(const b of buttons)for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','keydown','keypress','keyup']){
        b.addEventListener(type,e=>{
            if(type.startsWith('key')&&!['Enter',' '].includes(e.key))return;
            e.stopImmediatePropagation();
            if(type.startsWith('key'))e.preventDefault();
        },true);
    }
    return e=>{
        if(!e?.isTrusted||e.type!=='click'||e.detail!==1||!buttons.includes(e.currentTarget)||blocked())return false;
        if(state.editing){hint('请先结束消息编辑再发送动图');return false;}
        if(!caption.value && !preview('')){hint('会话或引用已变化，请重新选择动图');return false;}
        if (caption.value && !result) result=plain();
        if(!signalValueMatches(caption) || caption.value && (!result?.safe() || result.rev!==configRev || chineseProblem(caption.value))){
            hint('请先在说明框翻译，核对后点击发送');return false;
        }
        const diff=entityDifference(result?.original,caption.value);
        if(diff && (!window.confirm(diff+'\n确认按当前说明发送？') || !result?.safe() || !signalValueMatches(caption)))return false;
        invalidate();
        plain.clear();
        return true;
    };
}

module.exports = protectCaption;
