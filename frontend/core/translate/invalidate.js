    function cancelReply() {
        replyTask.cancel();
        if (replyBox) replyBox.hidden = true;
        // Hidden choices still hold their source row and previous editor.
        replyList?.replaceChildren();
    }
    function invalidate(settingsChanged=false) {
        if(settingsChanged){
            clearBubbles(cfg.bubble!=='off');
            scheduleScan();
        }
        epoch++; draftHistory.clear(); translated = null; composing = false; review=null;productivity?.invalidate();
        cancelConfirm(); cancelReverse(); cancelReply(); clearPreview();
        draftTask.cancel();
        if (recovery) recovery.hidden = true;
    }
