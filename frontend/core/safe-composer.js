function attachmentPaste(files){
    const data=new DataTransfer();
    for(const file of files)data.items.add(file);
    return new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});
}
// #include core/composer-drafts.js
// #include core/composer-focus.js
// #include core/composer-placement.js

function createSafeComposer(parent) {
    const ui=buildSafeComposer(parent);
    const {host,field,status,send,tray}=ui;
    const statusText=document.createTextNode('');
    status.append(statusText);
    const events=new AbortController();
    let watching,area,frame;
    const placement=createComposerPlacement(ui);
    const glyphs=composerGlyphCheck(field,layout);
    // Only the overlay paints the user's draft. Avoid rasterizing duplicate
    // color emoji in the native editor underneath it. Keep native text,
    // hit testing and selection intact, and yield to any site override.
    let underlay;
    function nativeGlyphs(el,style){
        if(underlay===el)return;
        const key='font-variant-emoji';
        if(underlay?.style.getPropertyValue(key)==='text' && !underlay.style.getPropertyPriority(key))
            underlay.style.removeProperty(key);
        underlay=undefined;
        if(el && !el.style.getPropertyValue(key) && style.getPropertyValue(key)==='normal'){
            el.style.setProperty(key,'text');
            underlay=el;
        }
    }
    const restoreHeight=()=>{nativeGlyphs();placement.restoreHeight(watching);};
    let generation=0,busy=false,ime=false,until=0,url=location.href,settings=configRev;
    let returnFocus=false,borrowing=false,finishComposition,sentFocus;
    const focus=createComposerFocus();
    const {releaseFocusLocks}=focus;
    // The active field owns only the editable draft. Keep the confirmed
    // message separate until dispatch, or alongside it on failure.
    let flight,held,recoveredEdit,editSession;
// #include core/composer/draft-ui.js
// #include core/composer/switch-chat.js
// #include core/composer/readiness.js
// #include core/composer/insert.js
// #include core/composer-observers.js
// #include core/composer/buttons.js
    function draw(){
        frame=0;
        focus.beginFrame();
        // Only drain our own writes. The read-only scroll path must not
        // discard a host mutation queued while checking guard readiness.
        let painted=false;
        try{
            if(scrollOnly && scrollAligned())return;
            painted=true;
            paint();
        }catch{painted=true;pause(editor);}
        finally{if(painted)mountObserver.takeRecords();}
    }
// #include core/composer/paint.js
// #include core/composer-review.js
// #include core/composer-input.js
// #include core/composer-picker.js
// #include core/composer-handoff.js
// #include core/composer-delivery.js
    function dispose(){
        glyphs.cancel();
        threadObserver.disconnect();
        portalObserver.disconnect();
        drafts.clear();parked=null;
        reset();events.abort();measure.disconnect();observer.disconnect();mutations.disconnect();mountObserver.disconnect();warnComposer(null);
        clearTimeout(recovery);
        restoreHeight();cancelAnimationFrame(frame);host.remove();
    }
    layout();
    return {layout,switchChat,dispose,insert,accepts,beginPress,consumePress,
        suspend(){
            cleanup=null;
            pause(editor);
        },
        hasUnsavedDraft(){
            return !!(field.value || original || busy || held || ime || drafts.size ||
                parked?.draft.value || parked?.held?.value);
        },
        samePendingDraft(el){
            const s=cleanup?.inspection;
            return s?.el===el && valid(s);
        },
        hasDraft(el){return accepts(el) && !!(field.value || busy || held || ime);},
        reverseSource(el){
            if(!accepts(el))return null;
            return busy || ime || error || needsTranslation(field.value)?'':field.value.trim();
        },
        gateNotice(el,reason){
            if(!busy)return false;
            if(!flight)return true; // A cancelled check still belongs to the previous chat.
            if(!accepts(el) || host.hidden)return false;
            say(reason,true);return true;
        },
        hasCaption(el){
            const parts=accepts(el) && btSite.inlineComposer(el);
            return !!(parts?.caption || parts?.staged) && !!(busy || field.value.trim());
        },
        handleGesture(el,button){
            // An unidentified control is never permission to discard a draft.
            if(button && !field.value.trim() && composerAdapter.buttonFor(el)!==button)return;
            if(ime || Date.now()<until || !requireReady(el))return;
            field.focus({preventScroll:true});
            action();
        }
    };
}
