    function scrollAligned(){
        // History and contact lists usually scroll independently. A sticky
        // ancestor can still move the field, so compare the actual rectangles.
        // Plain writes check ownership and body again in deliver(), independently
        // of painting. Modal, attachment and dispatch changes need a full paint.
        const plainCheck=flight?.canType && !flight.caption && !flight.dispatching;
        if(mount===parent && (!busy || plainCheck) && !picker && !returnFocus && !host.hidden &&
            watching===editor && editor?.isConnected && area?.isConnected && host.isConnected && url===location.href &&
            (!threadNode || threadNode.isConnected) && !document.hidden && connected()){
            const a=editor.getBoundingClientRect(),b=host.getBoundingClientRect();
            if(a.width && a.height && Math.abs(a.left-b.left)<0.5 && Math.abs(a.top-b.top)<0.5 &&
                Math.abs(a.width-b.width)<0.5 && Math.abs(a.height-b.height)<0.5)return true;
        }
        return false;
    }
    function paint(){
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
        nativeGlyphs(ownToolbar || parts.staged ? undefined : el,style);
        warnComposer(null);
    }
