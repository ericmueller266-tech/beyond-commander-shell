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
        if (writing || outgoing || composing || !el || !visible(el) || stamp(el)!==context || lastOriginal == null || value(el) !== lastTranslated) {
            notify('没有可撤销的内容');
            return;
        }
        writing = true;
        try {
            const ok = await forceSetText(el, lastOriginal);
            if (ok) {
                observed = clean(lastOriginal);
                editRev++;
                translated = null;
                lastTranslated = null;
                cancelConfirm();review=null;clearPreview();notify('已撤销，恢复原文');
            } else {
                notify('撤销失败');
            }
        } finally {
            writing = false;
        }
    }
