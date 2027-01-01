    // The site's Save or media button can keep the same label after a
    // translation arrives. Both toolbars must consume the original gesture.
    let press;
    function beginPress(e,button){
        if(!e.isTrusted || e.button!==0)return;
        press=ime || Date.now()<until ? null : {
            generation,configRev,pointer:e.pointerId,control:new WeakSet([button]),
            label:button===send ? send.ariaLabel : sendAction()
        };
    }
    function consumePress(e,button){
        const start=press;
        press=null;
        return start && start.control.has(button) && start.generation===generation && start.configRev===configRev &&
            (e.pointerId==null || e.pointerId===start.pointer) && start.label===sendAction();
    }
    send.onpointerdown=e=>beginPress(e,send);
    listen(window,'pointercancel',()=>{press=null;});
    send.onmousedown=e=>e.preventDefault();
    send.onclick=e=>{
        if(!e.isTrusted || e.detail>1)return;
        if(e.detail && !consumePress(e,send))return;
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
    listen(field,'compositionend',()=>{
        ime=false;until=Date.now()+100;finishComposition?.();
        if(settings!==configRev)layout();
    });
    field.oninput=e=>{
        press=null;
        picker=null;
        if(cleanup)cleanup.send=null;
        if(flight){flight.typed=true;flight.next=null;}
        if(e.isTrusted){
            if(editor && url===location.href && stamp(editor)===context)publishTyping(editor);
            else pauseTyping();
        }
        // Keep browser undo grouping for typing, paste and IME. Typing the
        // original translation again by hand is itself an undoable edit.
        if(recoveredEdit)recoveredEdit.atStart=e.inputType==='historyUndo' && field.value===recoveredEdit.value;
        if(!field.value){original=reviewAttachment=null;initialTranslation='';edited=false;recoveredEdit=null;}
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
                    // Programmatic undo emits no input and can leave the
                    // same confirmation label under an already held pointer.
                    press=null;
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
