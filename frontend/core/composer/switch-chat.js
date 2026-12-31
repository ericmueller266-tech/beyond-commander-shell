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
