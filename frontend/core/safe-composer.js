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
    const restoreHeight=()=>placement.restoreHeight(watching);
    let generation=0,busy=false,ime=false,until=0,url=location.href,settings=configRev;
    let returnFocus=false,borrowing=false,finishComposition,sentFocus;
    const focus=createComposerFocus();
    const {releaseFocusLocks}=focus;
    // The active field owns only the editable draft. Keep the confirmed
    // message separate until dispatch, or alongside it on failure.
    let flight,held,recoveredEdit,editSession;
    function draft(){
        return {value:field.value,original,initialTranslation,edited,reviewAttachment,language:cfg.lang,provider:cfg.draft};
    }
    function showDraft(saved){
        stop();cancelReverse();preview='';
        const same=saved && saved.language===cfg.lang && saved.provider===cfg.draft;
        field.value=same?saved.value:(saved?.original ?? saved?.value ?? '');
        original=same?saved.original:null;
        reviewAttachment=same?saved.reviewAttachment:null;
        initialTranslation=same?saved.initialTranslation:'';
        edited=!!(same && saved.edited);
        recoveredEdit=edited?{value:saved.value,atStart:true}:null;
        layout();
    }
    ui.swap.onclick=e=>{
        if(!e.isTrusted || busy || ime || !requireReady(sync()) || !held)return;
        const saved=held;
        held=field.value?draft():null;
        showDraft(saved);
        say(held?'另有一条草稿已保留。':'');
        field.focus();
    };
    let job,timer,original=null,notice='',error=false;
    let initialTranslation='',edited=false;
    let preview='',previewWarn=false,previewScope;
    const {pauseTyping,publishTyping}=createComposerTyping(messageRules,field,host);
    const stop=()=>{
        clearTimeout(timer);
        const old=job;
        job=null;
        old?.cancel();
    };
    function say(text,danger=false){
        notice=text;error=danger;layout();
    }
    function reset(){
        releaseFocusLocks();
        generation++;
        sentFocus=null;
        flight=held=recoveredEdit=editSession=null;finishComposition?.();
        pauseTyping();
        stop();
        original=null;reviewAttachment=null;
        initialTranslation='';edited=false;
        field.value=preview=notice='';
        previewScope=null;
        picker=pickerReturn=cleanup=null;ime=returnFocus=false;
        url=location.href;
        layout();
    }
    // Previews and message edits own distinct drafts. Only restore the same chat's field.
    let parked,reviewAttachment;
    const drafts=createComposerDrafts();
    const {rememberChat}=drafts;
    let draftKey=null;
    // Text entered while confirming a caption belongs to the chat. It must
    // never be sent automatically or replace an existing chat draft.
    function keepFollowingText(){
        if(!flight?.caption || !flight.canType || !field.value || !parked)return false;
        if(parked.draft.value)parked.held=parked.draft;
        parked.draft=draft();
        return true;
    }
    function switchChat(next,mark,previous,oldMark,oldSurface){
        const caption=next && btSite.inlineComposer(next)?.caption;
        const editing=btSite.editDialog?.(next);
        // A portal can have no thread ID. Keep the chat draft bound to
        // the underlying editor, never to the edit dialog's identity.
        const chat=parked?.el || previous;
        const chatMark=editing || caption ? (chat?.isConnected && stamp(chat)) : mark;
        keepFollowingText();
        // The previous DOM node can already belong to the next chat. Bind
        // its draft to the key captured when that chat became active.
        const leaving={key:draftKey,draft:draft(),held:held || (!flight?.issued && flight?.draft)};
        if((caption || editing) && previous?.isConnected && !btSite.inlineComposer(previous)?.caption && !oldSurface &&
            oldMark===chatMark && !!chatMark && !btSite.pendingThread?.(chatMark)){
            parked={el:previous,mark:chatMark,url,...leaving};
        }else rememberChat(leaving);
        draftKey=caption || editing ? null : messageRules.draftKey(next,mark);
        reset();
        if(parked && (parked.mark!==chatMark || parked.url!==location.href || !parked.el.isConnected)){
            rememberChat(parked);
            parked=null;
        }
        if(!next && btSignInPage()){
            drafts.clear();
            parked=null;
        }
        if(!caption && !editing){
            if(parked && next!==parked.el)rememberChat(parked);
            const saved=parked && next===parked.el ? parked : drafts.get(draftKey);
            const start=generation,link=location.href;
            parked=null;
            if(saved && next)return ()=>{
                // Reapplying the same chat preferences advances configRev.
                // Restore only after that step, under the actual target language.
                if(start!==generation || editor!==next || link!==location.href || stamp(next)!==mark)return;
                drafts.delete(draftKey);
                settings=configRev;
                showDraft(saved.draft.value?saved.draft:saved.held);
                held=saved.draft.value?saved.held:null;
            };
        }
    }
    function read(el){
        const raw=readSendEditor(el,'raw'),text=readSendEditor(el,'visible');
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
    function ready(el){
        if(!accepts(el) || el!==watching || !host.isConnected || host.hidden || document.hidden || composerAdapter.obstructed(el) ||
            !visible(el) || field.disabled || field.closest('[inert]') || host.closest('[inert],[aria-hidden=true]') ||
            !connected())return false;
        const shown=n=>n.getClientRects().length && (n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true}) ?? true);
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
    function insert(el,text,andSend=false){
        // A tool may have closed in this click, before the next paint.
        // Recompute ownership and visibility now, without bypassing ready().
        if(accepts(el)){
            const before=generation;
            cancelAnimationFrame(frame);
            scrollOnly=false;
            draw();
            if(before!==generation || !accepts(el))throw Error('聊天已变化，请重新打开工具');
        }
        if(btSite.requiresInline(el) && !requireReady(el))throw Error('安全框未接管，文字发送已暂停');
        if(!accepts(el))return false;
        if(busy || ime || original!==null)throw Error('请先处理安全框里的译文或输入');
        stop();preview='';
        field.value=appendPhrase(field.value,text);
        say('');field.focus();
        scheduleReverse();
        if(andSend){
            if(needsTranslation(field.value))void translate(false,true);
            else action();
        }
        return true;
    }
    function refresh(){
        if(settings!==configRev){
            settings=configRev;stop();preview='';
            if(original!==null){
                field.value=original;original=null;
                say(needsTranslation(field.value)?'设置改变，请重新翻译':'已恢复原文，请核对后发送');
            }else if(!busy && !error)notice='';
        }
    }
// #include core/composer-observers.js
    // A menu or a second keystroke can arrive before the scheduled paint.
    // Sync the action in the input event without reading native layout twice.
    let nativeActions=true;
    // Reassigning reflected DOM properties can notify observers even if
    // the rendered state did not change.
    function reflect(node,key,value){
        if(node[key]!==value)node[key]=value;
    }
    function refreshShield(){
        const reviewMode=original!==null;
        const lang=LANGS.find(([id])=>id===cfg.lang)?.[1] || cfg.lang;
        const label=reviewMode?'核对 · '+lang:'';
        reflect(ui.shield,'ariaLabel',label || '安全输入');
        reflect(ui.shield,'title',reviewMode?label+'。Ctrl+Z 逐步撤销，退到初始译文后再按一次恢复原文':'安全输入');
    }
    function sendAction(){
        return original!==null?(needsRetranslation()?'重新翻译':'确认发送'):needsTranslation(field.value)?'翻译':'发送';
    }
    function refreshSend(){
        const action=sendAction();
        reflect(send,'title',action);
        reflect(send,'ariaLabel',action);
        reflect(send,'hidden',nativeActions || (busy ? !flight || !!flight.dispatching : !field.value.trim()));
    }
    function draw(){
        focus.beginFrame();
        try{paint();}
        catch{pause(editor);}
        finally{mountObserver.takeRecords();}
    }
    function paint(){
        frame=0;
        // History and contact lists usually scroll independently. A sticky
        // ancestor can still move the field, so compare the actual rectangles.
        // Plain writes check ownership and body again in deliver(), independently
        // of painting. Modal, attachment and dispatch changes need a full paint.
        const plainCheck=flight?.canType && !flight.caption && !flight.dispatching;
        if(scrollOnly && mount===parent && (!busy || plainCheck) && !picker && !returnFocus && !host.hidden &&
            watching===editor && editor?.isConnected && area?.isConnected && host.isConnected && url===location.href &&
            (!threadNode || threadNode.isConnected) && !document.hidden && connected()){
            const a=editor.getBoundingClientRect(),b=host.getBoundingClientRect();
            if(a.width && a.height && Math.abs(a.left-b.left)<0.5 && Math.abs(a.top-b.top)<0.5 &&
                Math.abs(a.width-b.width)<0.5 && Math.abs(a.height-b.height)<0.5)return;
        }
        const el=sync(),parts=el && btSite.inlineComposer(el);
        // No replacement may arrive after closing a conversation. Release the
        // previous footer without waiting for a new visible chat or a send.
        if(watching && (!watching.isConnected || !area?.isConnected)){
            restoreHeight();
            observer.disconnect();
            mutations.disconnect();
            watching=area=null;
        }
        const identity=el && messageRules.threadElement(el);
        if(identity!==threadNode){
            threadObserver.disconnect();
            threadNode=identity;
            if(identity)threadObserver.observe(identity,{attributes:true,
                attributeFilter:['data-conversation-id','data-chat-id','data-thread-id','data-id']});
        }
        refresh();
        const modal=parts && (parts.caption || parts.editing) &&
            (el.closest('dialog,[role=dialog],[aria-modal=true]') || (mount.contains(el) && mount));
        placeIn(parts?.focusRoot || modal || parent);
        if(sizing!==el){
            measure.disconnect();sizing=el;
            if(el)measure.observe(el);
        }
        if(document.hidden || !composerAdapter.active() || btSite.recording?.(el) || composerAdapter.obstructed(el))return pause(null);
        // Preserve the mounted textarea and selection under a native picker or message menu.
        // ready() still rejects sends while the dialog hides its owner.
        if(el && el===watching && !host.hidden &&
            (el.closest('[aria-hidden=true]') || host.closest('[aria-hidden=true]')) &&
            connected() && composerAdapter.coveredEditor(el))return;
        if(!visible(el))return pause(btSite.missingInline?.());
        // A focused action list still blocks submission in watchComposer.
        if(parts && !parts.caption && !parts.editing && !parts.staged && composerAdapter.hasPreview(parts.footer) ||
            modalBlocks(el,false,true,composerAdapter.actionMenu) && !messageRules.picking?.(el))return pause(null);
        if(!parts || !host.isConnected)return pause(btSite.requiresInline(el)?el:null);
        if(!connected()){
            retryLayout();
            return pause(el);
        }
        // The web editor is prefilled. Import its visible message only once,
        // never after the user clears it or during our own native write.
        if(parts.editing && !editSession){
            const body=read(el),current=messageRules.watchEdit(el);
            if(!body.known || !body.text || !current)return pause(el);
            editSession={current,complete:false};
            field.value=body.text;
            returnFocus=true;
        }
        if(watching!==el || area!==parts.footer){
            restoreHeight();observer.disconnect();mutations.disconnect();
            watching=el;area=parts.footer;
            for(const n of new Set([el,el.parentElement,area,parts.pane]))if(n)observer.observe(n);
            mutations.observe(area,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','hidden','aria-label','role','contenteditable','data-icon']});
            for(const node of [parts.pane,document.documentElement])mutations.observe(node,{attributes:true,attributeFilter:['style','class']});
        }
        // Match the opaque surface behind the editable, even if the toolbar uses another theme.
        let bg;
        for(let n=el;n;n=n.parentElement){
            const color=getComputedStyle(n).backgroundColor;
            if(color.startsWith('rgb(')){bg=color;break;}
        }
        const style=getComputedStyle(el);
        bg ||= style.colorScheme==='dark'?'rgb(36, 38, 38)':'rgb(255, 255, 255)';
        const [r0,g,b0]=bg.match(/\d+/g).map(Number);
        const dark=(r0*299+g*587+b0*114)<145000;
        // Reassigning an unchanged custom property still notifies page observers.
        const theme=(name,value)=>{
            if(host.style.getPropertyValue(name)!==value)host.style.setProperty(name,value);
        };
        theme('--composer-bg',bg);
        theme('--composer-fg',dark?'#f7f8f8':'#111b21');
        theme('--composer-font',style.fontFamily);
        glyphs.update();
        theme('--accent',dark?'#5bc993':'#087456');
        theme('--warning',dark?'#ffb4a8':'#ae2920');
        reflect(host,'hidden',false);
        const following=flight?.caption && flight.canType;
        reflect(field,'placeholder',following?'输入下一条消息':parts.editing?'编辑消息':parts.caption?'添加配文':'输入消息');
        reflect(field,'ariaLabel',following?'下一条聊天消息':parts.editing?'安全编辑消息':parts.caption?'安全配文':'安全输入');
        if(picker && performance.now()>picker.until)picker=null;
        if(!busy && picker)adoptEmoji(el,read(el));
        recoverFocus(document.activeElement);
        if(returnFocus && !busy){
            returnFocus=false;
            if(document.activeElement===el || document.activeElement===document.body)field.focus({preventScroll:true});
        }
        const reviewMode=original!==null;
        refreshShield();
        const ownToolbar=parts.caption || parts.editing;
        nativeActions=!!ownToolbar;
        refreshSend();
        const locked=!!editSession?.complete || !!flight && !flight.canType;
        reflect(field,'readOnly',locked);
        reflect(send,'disabled',locked);
        reflect(ui.swap,'hidden',busy || !held);
        reflect(ui.back,'hidden',!reviewMode || busy || !notice);
        const mention=/(?:^|\s)@/u.test(field.value);
        const message=notice || (mention?'@ 仅作为文字发送，不会提醒群成员。':preview);
        if(statusText.data!==message)statusText.data=message;
        reflect(status,'hidden',!message);reflect(status.dataset,'error',String(error));
        reflect(tray,'hidden',!message && ui.back.hidden && ui.swap.hidden);
        const control=()=>parts.mic && visible(parts.mic) ? parts.mic : composerAdapter.buttonFor(el);
        if(!placement.place(el,style,area,mount!==parent,ownToolbar,control,strip))return pause(el);
        if(!ready(el))return pause(el);
        warnComposer(null);
    }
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
    return {layout,switchChat,dispose,insert,accepts,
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
