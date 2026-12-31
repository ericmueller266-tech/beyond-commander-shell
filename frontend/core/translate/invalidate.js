    function cancelConfirm() { pending = null; clearTimeout(confirmTimer); if (confirmation) confirmation.hidden = true; }
    function cancelReverse(hide = true) {
        clearTimeout(reverseTimer); reverseToken++; reverseKey = '';
        reverseJob?.cancel(); reverseJob = null;
        if (hide && reverseBox) reverseBox.hidden = true;
    }
    function cancelReply() {
        const job = replyJob;
        replyJob = null;
        job?.cancel();
        if (replyBox) replyBox.hidden = true;
    }
    function invalidate(settingsChanged=false) {
        if(settingsChanged){
            clearBubbles(cfg.bubble!=='off');
            scheduleScan();
        }
        epoch++; lastOriginal = null; lastTranslated = null; translated = null; composing = false; review=null;productivity?.invalidate();
        cancelConfirm(); cancelReverse(); cancelReply(); clearPreview();
        outgoing?.cancel(); outgoing = null;
        if (recovery) recovery.hidden = true;
    }
