    let rafPending = false;
    function onDomChange() {
        if (rafPending) return;
        if(!globalThis.document || document.hidden)return;
        rafPending = true;
        setTimeout(() => {
            rafPending = false;
            // The tab may have closed or gone into the background after scheduling.
            if(!globalThis.document || document.hidden)return;
            drawBriefs();
            applyMessageTimes();
            const name = getCurrentName();
            updateToggleVisibility(name);
            if (name !== currentChat) {
                flushSession();
                currentChat = name;
                getCurrentLabel();
                if (!collapsed) refresh();
            }
        },150);
    }
