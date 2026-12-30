function attachmentPaste(files){
    const data=new DataTransfer();
    for(const file of files)data.items.add(file);
    return new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});
}
function createSafeComposer(parent) {
    const ui=buildSafeComposer(parent);
    const {host,field,status,send,tray}=ui;
    const events=new AbortController();
    let watching,area,frame,oldHeight,ourHeight,expanded=false;
    let generation=0,busy=false,ime=false,until=0,url=location.href,settings=configRev;
    let returnFocus=false,borrowing=false,finishComposition,focusClaimed=false,sentFocus;
    const focusLocks=new Set();
    function releaseFocusLocks(){
        for(const el of focusLocks){
            if(el.getAttribute('inert')==='bt-focus')el.removeAttribute('inert');
        }
        focusLocks.clear();
    }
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
    let typingKey='',lastPulse=0,idleTimer;
    function pauseTyping(){
        clearTimeout(idleTimer);
        const key=typingKey;
        typingKey='';
        if(key)void messageRules.pulse(key,false,'composer');
    }
    function publishTyping(){
        if(!messageRules.pulse || !messageRules.threadKey || !field.value.trim() || document.hidden ||
            !editor || host.hidden)return pauseTyping();
        const key=messageRules.threadKey(editor);
        if(typingKey!==key)pauseTyping();
        if(!key)return;
        const now=performance.now();
        if(!typingKey || now-lastPulse>=3000){
            typingKey=key;lastPulse=now;
            void messageRules.pulse(key,true,'composer');
        }
        clearTimeout(idleTimer);
        idleTimer=setTimeout(pauseTyping,5000);
    }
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
    // This cache belongs to this document. Keep only editable text, never
    // a pending gesture, translation request, attachment or send permission.
    const drafts=new Map();
    let draftKey=null;
    function rememberChat(saved){
        if(!saved?.key)return;
        drafts.delete(saved.key);
        if(!saved.draft.value && !saved.held?.value)return;
        drafts.set(saved.key,{draft:saved.draft,held:saved.held});
        if(drafts.size>100)drafts.delete(drafts.keys().next().value);
    }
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
    function restoreHeight(){
        if(ourHeight && watching?.style.minHeight===ourHeight)watching.style.minHeight=oldHeight;
        ourHeight=null;
        expanded=false;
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
        if(!flight && (busy || writing || composing || picker || cleanup ||
            messageRules.picking?.(target) || modalBlocks(target)))return;
        if(!ready(editor))return;
        if(focusClaimed){
            // Hold only the competing editor until this task's entire blur
            // chain drains. A single microtask can race nested focus requests.
            target.setAttribute('inert','bt-focus');
            focusLocks.add(target);
            setTimeout(releaseFocusLocks,0);
        }
        focusClaimed=true;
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
        releaseFocusLocks();
        focusClaimed=false;
        try{paint();}
        catch{pause(editor);}
        finally{mountObserver.takeRecords();}
    }
    function paint(){
        frame=0;
        // History and contact lists usually scroll independently. A sticky
        // ancestor can still move the field, so compare the actual rectangles.
        if(scrollOnly && mount===parent && !busy && !picker && !returnFocus && !host.hidden &&
            watching===editor && editor?.isConnected && host.isConnected && url===location.href &&
            (!threadNode || threadNode.isConnected) && !document.hidden && connected()){
            const a=editor.getBoundingClientRect(),b=host.getBoundingClientRect();
            if(a.width && a.height && ['left','top','width','height'].every(k=>Math.abs(a[k]-b[k])<0.5))return;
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
        ensureComposerPictographs(field.value,layout);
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
        if(status.textContent!==message)status.textContent=message;
        reflect(status,'hidden',!message);reflect(status.dataset,'error',String(error));
        reflect(tray,'hidden',!message && ui.back.hidden && ui.swap.hidden);
        let r=el.getBoundingClientRect();
        if(r.width<130 || r.height<12)return pause(el);
        // Captions and edits keep the site's own toolbar.
        const control=ownToolbar ? null : parts.mic && visible(parts.mic) ? parts.mic : composerAdapter.buttonFor(el);
        const b=control?.getBoundingClientRect();
        const external=!!b && b.left>=r.right-1 && b.width>=24 && b.height>=24 && b.width<=72 && b.height<=72;
        send.classList.toggle('external',external);
        // DOM rectangles already include inherited CSS zoom. Fixed children
        // receive lengths in their own layout pixels, including in dialogs.
        const zoom=host.currentCSSZoom || 1;
        const px=value=>(value/zoom)+'px';
        host.style.width=px(r.width);
        // A fixed overlay escapes native scroll containers. Respect their
        // height limits before growing the editor, then clip to its visible box.
        const clips=[];
        let limit=157;
        for(let n=el;n && n!==area.parentElement;n=n.parentElement){
            const css=n===el?style:getComputedStyle(n);
            if(n!==el && css.overflowY==='visible')continue;
            if(n!==el)clips.push(n);
            if(css.maxHeight.endsWith('px')){
                const extra=n===el?0:Math.max(0,n.scrollHeight-el.offsetHeight);
                limit=Math.min(limit,parseFloat(css.maxHeight)-extra);
            }
        }
        {
            field.style.height='21px';
            const lines=Math.min(147,Math.max(21,field.scrollHeight));
            field.style.height=lines+'px';
            // Measure the original row again after collapse. Short native rows
            // need room for one full line, while taller rows keep their own CSS.
            if(lines===21 && expanded){
                restoreHeight();
                r=el.getBoundingClientRect();
            }
            if(lines>21 || ourHeight || r.height<21){
                if(!ourHeight)oldHeight=el.style.minHeight;
                expanded=lines>21;
                const padding=style.boxSizing==='border-box'?0:parseFloat(style.paddingTop)+parseFloat(style.paddingBottom);
                const height=Math.max(0,Math.min(expanded?lines+10:lines,limit)-padding)+'px';
                if(ourHeight!==height){el.style.minHeight=ourHeight=height;}
            }
        }
        r=el.getBoundingClientRect();
        let top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
        for(const clip of clips){
            const box=clip.getBoundingClientRect();
            if(!box.height)continue;
            top=Math.max(top,box.top);
            bottom=Math.min(bottom,box.bottom);
        }
        if(bottom-top<12)return pause(el);
        // A transformed dialog establishes a local origin for fixed children.
        const origin=mount!==parent && host.offsetParent?.getBoundingClientRect();
        const dx=origin?.left || 0,dy=origin?.top || 0;
        Object.assign(host.style,{left:px(r.left-dx),top:px(top-dy),height:px(bottom-top),width:px(r.width)});
        if(external){
            const box=control.getBoundingClientRect();
            Object.assign(send.style,{left:px(box.left-dx),top:px(box.top-dy),width:px(box.width),height:px(box.height)});
        }else send.removeAttribute('style');
        if(!tray.hidden){
            const a=area.getBoundingClientRect();
            const top=Math.min(ownToolbar?r.top:a.top,strip && !strip.hidden && strip.getBoundingClientRect().top>0?strip.getBoundingClientRect().top:innerHeight);
            const above=top>(tray.offsetHeight+8)*zoom;
            Object.assign(tray.style,{maxWidth:px(Math.min(innerWidth-16*zoom,Math.max(250*zoom,r.width))),
                right:px(origin?origin.right-r.right:Math.max(8*zoom,innerWidth-r.right)),
                top:above?'auto':px(a.bottom-dy+4*zoom),
                bottom:above?px((origin?.bottom ?? innerHeight)-top+4*zoom):'auto'});
        }
        if(!ready(el))return pause(el);
        warnComposer(null);
    }
    function back(){
        if(busy || original===null)return;
        initialTranslation='';edited=false;recoveredEdit=null;
        cancelReverse();field.value=original;original=null;preview='';say('');field.focus();
    }
    ui.back.onclick=e=>{if(e.isTrusted)back();};
    function reviewOutput(output,warning,autoSend){
        press=null;
        reviewAttachment=btSite.watchCaption?.(editor);
        // Keep the first source for Ctrl+Z across repeated edits and translations.
        original??=field.value;
        field.value=output;preview='';
        initialTranslation=field.value;edited=false;recoveredEdit=null;
        // The reviewed text, language and confirmation must agree even if a
        // fresh click arrives before the next layout.
        refreshShield();
        if(!busy && !host.hidden && !nativeActions)refreshSend();
        scheduleReverse();
        say(warning?'通道或上下文有变化，请仔细核对译文':'',warning);
        if(autoSend && !warning && !entityDifference(original,output) && !translationChecks(original,output,cfg.lang).length)
            void deliver();
    }
    // Convert punctuation only. NFKC on the whole body would change names,
    // identifiers, measurements and other user-supplied characters.
    function outgoingText(text){
        if(cfg.lang==='zh-CN' || hanTarget())return text;
        const symbols={'。':'.','、':',','【':'[','】':']','《':'<','》':'>','「':'"','」':'"','『':'"','』':'"','〈':'<','〉':'>'};
        return text.replace(/[！-／：-＠［-｀｛-～。、【】《》「」『』〈〉]/gu,
            ch=>symbols[ch] ?? String.fromCharCode(ch.charCodeAt(0)-0xfee0));
    }
    function needsTranslation(text){
        text=outgoingText(text);
        return cfg.lang==='zh-CN' ? /\p{Letter}/u.test(text) && !/\p{Script=Han}/u.test(text) : leaksChinese(text);
    }
    function needsRetranslation(){
        return original!==null && field.value!==initialTranslation && cfg.lang!=='zh-CN' && leaksChinese(outgoingText(field.value));
    }
    function targetMatches(text){
        if(cfg.lang==='zh-CN')return /\p{Script=Han}/u.test(text) || !/\p{Letter}/u.test(text);
        if(leaksChinese(text) && !hanOk(text))return false;
        if(!/\p{Letter}/u.test(text))return true;
        if(cfg.lang==='en')return /\p{Script=Latin}/u.test(text);
        if(cfg.lang==='ja')return /[ぁ-ヿ]/u.test(text);
        if(cfg.lang==='yue')return /\p{Script=Han}/u.test(text);
        return true;
    }
    function captureWebDraft(el){
        // The page may silently restore a draft before notifying us. Record
        // that revision now, so only later changes invalidate this snapshot.
        changed();
        return snapshot(el,true,watchComposer(el,true));
    }
    async function translate(background,direct=false,retry=false){
        const el=sync(),text=field.value.trim();
        const revision=original!==null;
        if(!el || busy || ime || document.hidden || !text || (revision && (background || !needsRetranslation())))return;
        if(background && (!previewAllowed() || text.length>3000 || !needsTranslation(text) || btSite.pickerCovers?.(el)))return;
        if(cfg.draft==='off')return say('请先开启输入翻译',true);
        if(text.length>12000)return say('原文过长，请分段翻译',true);
        if(!revision && !background && preview && valid(previewScope))return reviewOutput(preview,previewWarn,direct);
        if(el!==editor || field.value.trim()!==text)return;
        preview='';
        if(job){if(!background){job.requested=true;job.direct=direct;job.promote?.();}return;}
        clearTimeout(timer);
        const start=generation,rev=configRev,link=location.href,scope=captureWebDraft(el);
        if(!background)say('正在翻译…');
        let current;
        // Switching language can reject a request before the next layout clears it.
        const stillCurrent=()=>sync()===el && job===current && generation===start && rev===configRev && link===location.href;
        try{
            current=job=request(text,cfg.lang,'draft',retry,usesContext(cfg.draft)?getRecentContext(el,cfg.translationContext):[],null,{manual:!background});
            const result=await current.promise;
            if(!stillCurrent())return;
            // A modal picker owns focus and hides the composer. Never apply
            // or dispatch a delayed translation through that temporary state.
            if(btSite.pickerCovers?.(el)){
                if(!background || current.requested)say('');
                return;
            }
            if(!valid(scope))return say('输入区或引用已变化，请重新翻译',true);
            const output=outgoingText(result || '');
            if(!output?.trim() || isRefusal(output,text) || isAIProvider(cfg.draft) && looksLikeAnswer(output,text) || cfg.guardOutput!==false &&
                /(?:^|\n)\s*(?:system prompt|developer message|translation instructions|original text to translate|系统提示词|翻译指令)\s*[:：]/i.test(output))throw Error();
            if(!targetMatches(output) || echoedHan(text,output)){
                if(retry)return say(leaksChinese(output) && !hanTarget() && cfg.lang!=='zh-CN' ?
                    '重译后仍有中文，未写入网页，也未发送。请换个说法或直接输入外文。' :
                    '重译后仍不符合目标语言，未写入网页，也未发送。请检查原文或更换通道。',true);
                job=null;
                return translate(background && !current.requested,direct || current.direct,true);
            }
            previewWarn=!!(current.usedFallback || current.lostContext);
            if(background && !current.requested){previewScope=scope;preview=output;say('');}
            else reviewOutput(output,previewWarn,!revision && (direct || current.direct));
        }catch{if(stillCurrent())say('翻译失败，请重试或切换通道',true);}
        finally{if(current===job)job=null;layout();}
    }
    function action(shortcut=false){
        const start=generation;
        sync();
        if(start!==generation || url!==location.href)return;
        refresh();
        if(ime || Date.now()<until || !requireReady(editor))return;
        if(editSession?.complete)return;
        if(editSession && !editSession.current())return say('编辑对象已变化，请关闭后重新编辑。',true);
        if(busy){
            if(!flight)return say('正在结束上一条操作，请稍后重试。');
            if(flight.caption)return say('配文发送中，下一条请回到聊天后发送。');
            if(flight.typed){
                flight.next={shortcut,value:field.value};
                say('上一条发送后继续处理。');
            }
            return;
        }
        if(picker && editor===picker.el)adoptEmoji(editor,read(editor));
        if(cleanup){
            cleanup.send={shortcut,value:field.value};
            return;
        }
        const empty=!field.value.trim();
        const parts=btSite.inlineComposer(editor);
        if(!parts.caption && !parts.editing && (empty || needsRetranslation() ||
            original===null && needsTranslation(field.value)) && read(editor).occupied)
            return void clearBeforeReview(editor,shortcut);
        if(empty && parts.staged && !shortcut){
            const el=editor,start=generation,mark=stamp(el);
            const current=()=>start===generation && !ime && !busy && !field.value && ready(el) &&
                mark===stamp(el) && !read(el).occupied;
            return gate.sendImages(el,current,focusHandoff(el,current));
        }
        if(empty)return;
        if(original!==null && reviewAttachment && !reviewAttachment()){
            back();say('附件已变化，请重新核对配文。',true);return;
        }
        if(needsRetranslation())return void translate(false);
        if(original!==null || !needsTranslation(field.value))return void deliver();
        if(cfg.sendMode==='shortcut' && !shortcut)return say('请先按 '+(cfg.translateShortcut||'F8')+' 翻译');
        void translate(false,cfg.sendMode==='direct');
    }
    // A reply can arrive while the pointer is held on Translate. A click
    // belongs to the action visible at press time, never its replacement.
    let press;
    send.onpointerdown=e=>{
        if(e.isTrusted && e.button===0)press={generation,configRev,label:send.ariaLabel};
    };
    send.onpointercancel=()=>{press=null;};
    send.onmousedown=e=>e.preventDefault();
    send.onclick=e=>{
        if(!e.isTrusted || e.detail>1)return;
        const start=press;
        press=null;
        if(e.detail && (!start || start.generation!==generation || start.configRev!==configRev ||
            start.label!==sendAction()))return;
        // Keep the next Enter or Ctrl+Z on the reviewed text after a button click.
        field.focus({preventScroll:true});
        action();
    };
    // A preview can acquire its chat ID between two captions without
    // remounting the field. Invalidate the old scope before the browser
    // inserts the first character, never after it has joined the old draft.
    function syncBeforeEdit(){
        if(!editor?.isConnected || url!==location.href || stamp(editor)!==context)sync();
    }
    // Document listeners cannot see the textarea inside the closed shadow.
    // Check readiness here too if the connection drops between paints.
    for(const type of ['beforeinput','compositionstart','paste','drop']){
        listen(field,type,e=>{
            if(!connected()){
                e.preventDefault();e.stopImmediatePropagation();
                if(e.type==='compositionstart')field.blur();
                layout();
            }
        });
    }
    listen(field,'beforeinput',syncBeforeEdit);
    listen(field,'compositionstart',()=>{syncBeforeEdit();ime=true;stop();if(flight)flight.next=null;});
    listen(field,'compositionend',()=>{ime=false;until=Date.now()+100;finishComposition?.();});
    field.oninput=e=>{
        press=null;
        picker=null;
        if(cleanup)cleanup.send=null;
        if(flight){flight.typed=true;flight.next=null;}
        if(e.isTrusted){
            if(editor && url===location.href && stamp(editor)===context)publishTyping();
            else pauseTyping();
        }
        // Keep browser undo grouping for typing, paste and IME. Typing the
        // original translation again by hand is itself an undoable edit.
        if(recoveredEdit)recoveredEdit.atStart=e.inputType==='historyUndo' && field.value===recoveredEdit.value;
        if(!field.value){original=null;initialTranslation='';edited=false;recoveredEdit=null;}
        else if(original!==null)edited=!(e.inputType==='historyUndo' && field.value===initialTranslation);
        stop();preview='';say('');
        if(!busy && !host.hidden && !nativeActions)refreshSend();
        cancelReverse();scheduleReverse();
        if(!busy && original===null && previewAllowed())timer=setTimeout(()=>translate(true),450);
    };
    field.onkeydown=e=>{
        if(!e.isTrusted || ime || e.isComposing || e.keyCode===229)return;
        if(e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase()==='z' &&
            original!==null){
            // Restoring a failed draft resets Chromium's native undo stack.
            // Undo any new edits first, then offer the pre-send translation.
            if(recoveredEdit?.atStart && edited){
                e.preventDefault();
                if(!e.repeat){
                    field.value=initialTranslation;
                    edited=false;recoveredEdit=null;
                    cancelReverse();scheduleReverse();say('');
                }
                return;
            }
            if(!edited && field.value===initialTranslation){
                e.preventDefault();
                if(!e.repeat)back();
                return;
            }
        }
        const shortcut=cfg.sendMode==='shortcut' && draftChord(e)===(cfg.translateShortcut||'F8');
        if(shortcut || e.key==='Enter' && !e.shiftKey){
            e.preventDefault();
            if(!e.repeat && (shortcut || !e.altKey && !e.ctrlKey && !e.metaKey))action(shortcut);
        }
    };

    field.onpaste=e=>{
        const files=Array.from(e.clipboardData?.files || []);
        if(!files.length)return;
        e.preventDefault();
        const el=sync();
        if(!e.isTrusted || !el || busy || read(el).occupied || !btSite.inlineComposer(el))
            return say('请先处理网页草稿，再用附件按钮添加文件',true);
        stop();
        // Never forward the clipboard's text/plain or text/html alongside files.
        const paste=attachmentPaste(files);
        borrowing=true;
        try{
            el.focus();
            if(el!==sync() || document.activeElement!==el || read(el).occupied)return;
            if(el.dispatchEvent(paste))say('如未出现附件预览，请使用网页附件按钮');
        }finally{borrowing=false;}
        if(document.activeElement===el && !read(el).occupied)field.focus();
    };
    let picker,pickerReturn,cleanup;
    if(btSite.pickedEmoji)listen(window,'click',e=>{
        const glyph=btSite.pickedEmoji(e.target,editor);
        if(!glyph || !editor || !btSite.requiresInline(editor))return;
        // A persistent picker traps focus. Insert at the last selection
        // without focusing the editor or creating a second native draft.
        e.preventDefault();e.stopImmediatePropagation();picker=null;
        if(!e.isTrusted || busy || ime || field.readOnly || field.disabled || !connected() ||
            document.hidden || host.hidden || !host.isConnected || editor!==watching ||
            url!==location.href || stamp(editor)!==context || choose()!==editor ||
            !emojiOnlyEdit('',glyph) || leaksChinese(glyph))return;
        pickerReturn=btSite.pickerOrigin?.(e.target,editor);
        field.setRangeText(glyph,field.selectionStart,field.selectionEnd,'end');
        field.dispatchEvent(new InputEvent('input',{inputType:'insertText',data:glyph}));
    });
    function trackPicker(e){
        if(picker && editor===picker.el)adoptEmoji(editor,read(editor));
        if(!busy && !ime && e.isTrusted && editor && e.target?.closest && !own(e.target) &&
            messageRules.picking(editor,e.target) && ready(editor)){
            picker={el:editor,mark:stamp(editor),before:read(editor).text,position:field.selectionStart,end:field.selectionEnd,until:performance.now()+1500};
            layout();
        }else picker=null;
    }
    listen(document,'pointerdown',e=>{
        if(e.isTrusted)sentFocus=null;
        if(pickerReturn && !pickerReturn.popup.isConnected)pickerReturn=null;
        trackPicker(e);
    });
    listen(document,'keydown',e=>{
        if(e.isTrusted && (e.key==='Tab' || e.key==='Escape'))sentFocus=null;
        if(pickerReturn && !pickerReturn.popup.isConnected)pickerReturn=null;
        if(!e.repeat && !e.isComposing && (e.key==='Enter' || e.key===' ') && !own(e.target))trackPicker(e);
    });
    listen(document,'click',()=>{if(picker)layout();});
    // Only adopt a contiguous insertion from an actual picker interaction.
    // Ignore caret padding, but never strip emoji joiners or variation selectors.
    function adoptEmoji(el,d){
        if(!picker || picker.el!==el || picker.mark!==stamp(el) || performance.now()>picker.until ||
            !d.known || !d.text || picker.before==null)return;
        const {position,end,before:pickerBefore}=picker,before=clean(picker.before),after=clean(d.text);
        if(!emojiOnlyEdit(before,after))return;
        let i=0;
        while(i<before.length && before[i]===after[i])i++;
        // Two different faces can share a UTF-16 high surrogate.
        if(i && /[\uD800-\uDBFF]/.test(before[i-1]))i--;
        const insert=after.slice(i,i+after.length-before.length);
        if(!insert || !emojiOnlyEdit('',insert) ||
            before.slice(0,i)+insert+before.slice(i)!==after || leaksChinese(insert))return;
        picker=null;stop();preview='';
        field.focus({preventScroll:true});
        field.setSelectionRange(position,end);
        if(ui.root.activeElement!==field || !document.execCommand('insertText',false,insert))return;
        changed();
        say('');field.focus();
        // Never rewrite an unrelated draft just to clear a picker placeholder.
        if(!pickerBefore || cleanup?.el===el && cleanup.text===pickerBefore){
            const token={el,text:d.text,send:null};
            cleanup=token;
            void clearPicker(token,snapshot(el,true,watchComposer(el,true)));
        }
    }
    async function clearPicker(token,s){
        const el=s.el;
        const current=()=>cleanup===token && !busy && !ime && !writing && !outgoing && !document.hidden &&
            s.url===location.href && s.epoch===epoch && editor===el && s.mark===stamp(el) && s.safe();
        try{
            if(!current() || !await inspect(s) || !current() || !valid(s))return;
            // Commit focus and selection inside this task, just like a send.
            if(ui.root.activeElement!==field)return;
            el.focus({preventScroll:true});
            await Promise.resolve();
            if(!current() || !valid(s) || document.activeElement!==el)return;
            if(el.matches('textarea,input'))el.select();
            else {
                getSelection().selectAllChildren(el);
                document.execCommand('selectAll');
                document.dispatchEvent(new Event('selectionchange'));
                await Promise.resolve();
                const sel=getSelection();
                if(!sel || sel.isCollapsed || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode))return;
            }
            if(!current() || !valid(s) || document.activeElement!==el)return;
            await clearSelectedDraft(el,()=>current() && valid(s));
            await Promise.resolve();
            if(!current())return;
            if(document.activeElement===el && !host.hidden)field.focus({preventScroll:true});
            const empty=snapshot(el,true);
            if(empty.text || !await inspect(empty))return;
        }catch{
            // The normal send path independently verifies and replaces any residue.
        }finally{
            if(cleanup===token){
                const resume=current() && token.send;
                cleanup=null;
                if(document.activeElement===el && !busy && !host.hidden)field.focus({preventScroll:true});
                if(resume && resume.value===field.value)action(resume.shortcut);
            }
        }
    }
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
    function focusHandoff(el,current){
        const active=()=>ui.root.activeElement===field;
        return {
            active,
            borrow(){
                if(ime || !active() || !current())throw Error();
                borrowing=true;
                el.focus({preventScroll:true});
                if(document.activeElement!==el || !current())throw Error();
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
    async function deliver(){
        const el=sync();
        refresh();
        if(!el || busy || ime || !requireReady(el))return;
        const text=clean(outgoingText(field.value)),source=original ?? field.value;
        if(!text || text.length>12000)return say('请分段发送，每段最多 12000 个字符。',true);
        const targetHan=leaksChinese(text) && (cfg.lang==='zh-CN' ||
            hanTarget() && original!==null && initialTranslation===field.value && hanOk(text));
        if(leaksChinese(text) && !targetHan)return say('含中文或中文标点，请修改后发送。',true);
        if(original!==null && !targetMatches(text))return say('请核对目标语言，未发送。',true);
        if(writing || outgoing || composing || gate.verifying() || !strictGuardReady() || offline())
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
        const unchanged=()=>current() && visible(el) && readSendEditor(el,'visible')===s.text &&
            readSendEditor(el,'raw')===s.raw;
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
            if(!unchanged() || !await inspectOldDraft(s,plainOnly) || !unchanged() || writing || outgoing || gate.verifying())throw Error();
            writing=true;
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
                    const empty=reuseEmpty && !read(el).occupied ? s : await clearWebDraft(el,s,current,handoff);
                    if(ime)await waitForInput();
                    if(!current() || read(el).occupied || readSendEditor(el,'raw')!==empty.raw ||
                        !handoff.active())throw Error();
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
                writeTarget=text;
                failure='网页正文核对失败';
                if(!writeChecked && !await gate.verify(el,text,cfg.lang))throw Error();
                if(!current() || readSendEditor(el,'visible')!==text)throw Error();
                observed=value(el);
                editRev++;
                translated={...snapshot(el,true,s.safe),verified:true,original:source,approvedBody:text,
                    safeWriteCurrent:current,handoff,targetHan,nativePlain:true,plainOnly,requireModel:committed,
                    commitProof:committed && commitProof,waitForComposition:waitForInput,
                    onDispatch:button=>{
                        item.issued=true;
                        if(plainOnly && button && handoff.active()){
                            item.trackingFocus=true;
                            sentFocus={el,button};
                        }
                    }};
                if(cfg.sendMode==='strict')pending=translated;
            }finally{writing=false;writeTarget=null;}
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
                        writing=true;
                        try{
                            await clearWebDraft(el,owned,current,handoff,true);
                            observed=value(el);editRev++;
                        }finally{writing=false;}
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
    function dispose(){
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
