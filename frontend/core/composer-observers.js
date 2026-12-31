    let scrollOnly=false;
    function layout(){
        // Any non-scroll signal takes precedence over a queued geometry check.
        scrollOnly=false;
        if(!frame)frame=requestAnimationFrame(draw);
    }
    function scrolled({target}){
        if(!(target instanceof Element) || !watching || target.contains(watching) || area?.contains(target))return layout();
        if(frame)return;
        scrollOnly=true;
        frame=requestAnimationFrame(draw);
    }
    const observer=new ResizeObserver(layout);
    let sizing;
    const measure=new ResizeObserver(layout);
    const mountObserver=new MutationObserver(layout);
    // A reused editor can change owner without a single text or child mutation.
    // Watch just the element providing the ID, never every message attribute.
    const threadObserver=new MutationObserver(layout);
    let threadNode;
    mountObserver.observe(parent,{childList:true});
    mountObserver.observe(host,{attributes:true,attributeFilter:['hidden','style','class','inert','aria-hidden']});
    // A modal focus trap will pull focus out of a sibling overlay. Keep the
    // same closed shadow inside the modal for its lifetime, outside the editor.
    let mount=parent;
    const portalObserver=new MutationObserver(()=>{
        if(!mount.isConnected){placeIn(parent);layout();}
    });
    function placeIn(root){
        if(root===mount || host.parentNode!==mount)return;
        portalObserver.disconnect();
        // Appending a connected host blurs its textarea, even between keydown
        // and input. A modal can acquire its role after typing has started.
        if(host.isConnected && root.isConnected && root.moveBefore)root.moveBefore(host,null);
        else{
            const focused=ui.root.activeElement===field;
            root.append(host);
            if(focused && document.activeElement===document.body)field.focus({preventScroll:true});
        }
        mount=root;
        if(root!==parent)portalObserver.observe(document.body,{childList:true,subtree:true});
    }
    const mutations=new MutationObserver(()=>{
        if(picker && !busy && editor===picker.el)adoptEmoji(editor,read(editor));
        layout();
    });
    const listen=(target,type,fn)=>target?.addEventListener(type,fn,{capture:true,signal:events.signal});
    for(const type of ['resize','input','transitionend','focusin','hashchange','popstate'])listen(window,type,layout);
    listen(window,'scroll',scrolled);
    listen(window.navigation,'currententrychange',layout);
    // The site may focus Send, its replacement mic, or nothing after a paint.
    // Follow only this dispatch, once. Let the browser finish the focus change
    // before checking its destination so a search or menu keeps the keyboard.
    listen(field,'blur',e=>{
        const pending=sentFocus;
        if(!pending || borrowing || e.relatedTarget===editor)return;
        const destination=e.relatedTarget;
        queueMicrotask(()=>{
            if(sentFocus!==pending)return;
            sentFocus=null;
            const {el,button}=pending;
            if(!document.hasFocus() || ime || picker || !ready(el) || url!==location.href ||
                stamp(el)!==context || choose()!==el || modalBlocks(el) || messageRules.picking?.(el))return;
            const toolbar=n=>n===button || n===btSite.inlineComposer(el)?.mic;
            if((!destination || toolbar(destination)) &&
                (document.activeElement===document.body || toolbar(document.activeElement)))
                field.focus({preventScroll:true});
        });
    });
    listen(window,'blur',e=>{if(e.target===window)sentFocus=null;});
    // A page may request focus again from the blur microtask. Don't let
    // repeated handoffs starve browser input, rendering or host probes.
    function recoverFocus(target){
        if(!target || borrowing || target.inert || document.activeElement!==target)return;
        if(target===pickerReturn?.trigger && !pickerReturn.popup.isConnected){
            // Consume the modal's return once. Its owner may stay hidden until
            // the next layout. A focus change alone must never issue a send.
            if(!ready(editor))return;
            pickerReturn=null;
            if(!busy && !ime && url===location.href && stamp(editor)===context &&
                choose()===editor && !modalBlocks(editor)){
                field.focus({preventScroll:true});
                if(!job && !preview && !notice && original===null && previewAllowed()){
                    clearTimeout(timer);
                    timer=setTimeout(()=>translate(true),450);
                }
            }
            return;
        }
        if(target!==editor && !(flight?.caption && target===parked?.el))return;
        if(!flight && (busy || editorWrites.busy || composing || picker || cleanup ||
            messageRules.picking?.(target) || modalBlocks(target)))return;
        if(!ready(editor))return;
        focus.claim(target);
        field.focus({preventScroll:true});
    }
    listen(document,'focusin',e=>{
        if(btSite.pickerOrigin && field.value && !pickerReturn?.popup.isConnected)
            pickerReturn=btSite.pickerOrigin(e.target,editor) || pickerReturn;
        recoverFocus(e.target);
    });
    listen(window.visualViewport,'resize',layout);
    listen(window.visualViewport,'scroll',layout);
    listen(window,'pagehide',pauseTyping);
    listen(document,'visibilitychange',()=>{
        if(document.hidden){pickerReturn=null;pauseTyping();stop();generation++;finishComposition?.();preview='';notice='';}
        layout();
    });
