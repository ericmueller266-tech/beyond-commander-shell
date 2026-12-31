    let addressField=null;
    function chatAddress(){
        const key=webChatKey();
        return key&&Array.isArray(cfg.chatAddresses)?cfg.chatAddresses.find(x=>Array.isArray(x)&&x[0]===key&&typeof x[1]==='string')?.[1]?.slice(0,32)||'':'';
    }
    function withAddress(prompt,lane){
        const name=lane==='draft'?chatAddress():'';
        return name?prompt+'\nPreferred form of address, only when addressing the recipient in the original: '+JSON.stringify(name):prompt;
    }

    async function undoTranslation() {
        const el = sync();
        if (editorWrites.busy || draftTask.busy || composing || !el || !visible(el) || stamp(el)!==context || draftHistory.original == null || value(el) !== draftHistory.result) {
            notify('没有可撤销的内容');
            return;
        }
        const writer = editorWrites.begin();
        try {
            const ok = await forceSetText(el, draftHistory.original);
            if (ok) {
                observed = clean(draftHistory.original);
                editRev++;
                translated = null;
                draftHistory.clear();
                cancelConfirm();review=null;clearPreview();notify('已撤销，恢复原文');
            } else {
                notify('撤销失败');
            }
        } finally {
            writer.close();
        }
    }
