    function cancelReply() {
        replyTask.cancel();
        if (replyBox) replyBox.hidden = true;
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
