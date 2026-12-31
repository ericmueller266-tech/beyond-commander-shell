    async function inspect(s,requireModel=!!btSite.requireModel,allowClear=false){
        const tag=crypto.randomUUID();
        const el=s.el;
        el.setAttribute('data-bt-read',tag);
        try{
            const decision=await globalThis.__btRuntime.host('verifyDraft',{tag,text:s.text,language:cfg.lang,stage:'inspect',requireModel,allowClear,commitProof:s.commitProof},2200);
            if(el.getAttribute('data-bt-read')!==tag)return false;
            if(s.commitProof)return decision==='committed';
            if(allowClear && decision==='clear-only'){
                s.clearOnly=true;
                return true;
            }
            return decision==='match';
        }finally{if(el.getAttribute('data-bt-read')===tag)el.removeAttribute('data-bt-read');}
    }
    function inspectOldDraft(s,plainOnly){
        const allowClear=!!(plainOnly && s.text && !s.safe.quoted && btSite.canClearDraft?.(s.el));
        return inspect(s,!!btSite.requireModel,allowClear);
    }
    // Focus may move to the native editor for a single edit, never for the
    // asynchronous stability checks. Do not interrupt an active IME candidate.
    let retireAt=0;
    function focusHandoff(el,current){
        const active=()=>ui.root.activeElement===field;
        return {
            active,
            borrow(){
                if(ime || !active() || !current())throw Error();
                borrowing=true;
                el.focus({preventScroll:true});
                if(document.activeElement!==el || !current())throw Error();
                if(flight?.canType && !flight.caption && !ime && !field.value && !active() && ++retireAt>=32){
                    retireAt=0;
                    const parent=field.parentNode, next=field.nextSibling;
                    field.remove();
                    parent.insertBefore(field,next);
                }
            },
            restore(){
                borrowing=false;
                if(editor===el && document.activeElement===el && !host.hidden)field.focus({preventScroll:true});
            }
        };
    }
    function waitForInput(){
        if(!ime)return null;
        return new Promise(resolve=>{
            finishComposition=()=>{finishComposition=null;resolve();};
        });
    }
    async function clearWebDraft(el,s,current,handoff,requireModel){
        if(s.text || s.raw || read(el).occupied){
            if(!await forceSetText(el,'',true,false,handoff) || !current())throw Error();
        }
        const empty=snapshot(el,true);
        if(empty.text || read(el).occupied || !await inspect(empty,s.clearOnly || requireModel) || !current() || read(el).occupied)throw Error();
        return empty;
    }
    // An empty send gesture only clears the hidden chat draft. A translation
    // starts after clearing, so even a rejected result leaves no old body.
    async function clearBeforeReview(el,shortcut){
        if(writing || outgoing || composing || gate.verifying())return say('输入区正忙，请稍后重试。',true);
        const s=captureWebDraft(el),seq=gate.revision(),plainOnly=!btSite.inlineComposer(el).staged;
        const task=cleanup={el,inspection:s,send:{shortcut,value:field.value}};
        const current=()=>cleanup===task && !ime && !composing && seq===gate.revision() &&
            editor===el && s.url===location.href && s.epoch===epoch && s.mark===stamp(el) &&
            s.config===configRev && s.safe(plainOnly) && ready(el);
        stop();preview='';
        field.focus({preventScroll:true});
        let next;
        try{
            if(!current() || !valid(s) || !await inspectOldDraft(s,plainOnly) || !current() || !valid(s) || writing || outgoing)throw Error();
            task.inspection=null;
            writing=true;
            try{
                cancelConfirm();cancelReverse();translated=review=null;
                await clearWebDraft(el,s,current,focusHandoff(el,current));
                observed=value(el);editRev++;
            }finally{writing=false;}
            if(current()){
                say('');
                next=task.send;
            }
        }catch{
            if(cleanup===task && task.send)say('网页旧草稿未清空，未发送。请重试。',true);
        }finally{
            if(cleanup===task)cleanup=null;
            layout();
        }
        if(next?.value.trim() && next.value===field.value)action(next.shortcut);
    }
