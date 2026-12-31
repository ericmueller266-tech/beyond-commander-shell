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
        const current=()=>cleanup===token && !busy && !ime && !editorWrites.busy && !draftTask.busy && !document.hidden &&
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
