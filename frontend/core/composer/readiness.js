    function read(el){
        const {raw,text}=readSendEditor(el,'draftPair') ?? {raw:null,text:null};
        const known=raw!=null && text!=null;
        return {known,text,raw,occupied:!known || !!(clean(raw) || clean(text))};
    }
    function accepts(el){
        return !!el && el===editor && !!btSite.inlineComposer(el);
    }
    function connected(){
        return strictGuardReady() && globalThis.__btRuntime?.hostAlive?.()!==false;
    }
    let recovery;
    function retryLayout(){
        if(!recovery)recovery=setTimeout(()=>{recovery=0;if(!events.signal.aborted)layout();},500);
    }
    // These three controls belong to the closed composer. checkVisibility
    // tests for a layout box as well as opacity and inherited visibility.
    // Engines without it still need the explicit box check.
    const appearance={checkOpacity:true,checkVisibilityCSS:true};
    const shown=n=>n.checkVisibility?.(appearance) ?? n.getClientRects().length>0;
    function ready(el){
        if(!accepts(el) || el!==watching || !host.isConnected || host.hidden || document.hidden || composerAdapter.obstructed(el) ||
            !visible(el) || field.disabled || field.closest('[inert]') || host.closest('[inert],[aria-hidden=true]') ||
            !connected())return false;
        const r=el.getBoundingClientRect();
        return r.width>=130 && r.height>=12 && shown(host) && shown(ui.shield) && shown(field) &&
            field.clientWidth>0 && getComputedStyle(field).pointerEvents!=='none';
    }
    function requireReady(el){
        if(ready(el))return true;
        if(btSite.requiresInline(el))warnComposer(el);
        return false;
    }
    function pause(el){
        sentFocus=null;
        if(el && !host.hidden){
            // A later recovery must never complete an old automatic send.
            stop();generation++;finishComposition?.();preview='';notice='';
        }
        warnComposer(el);
        pauseTyping();host.hidden=true;restoreHeight();
    }
