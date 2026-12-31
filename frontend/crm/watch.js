    let rafPending = false;
    function onDomChange() {
        if (rafPending) return;
        if(!globalThis.document || document.hidden)return;
        rafPending = true;
        setTimeout(() => {
            rafPending = false;
            drawBriefs();
            applyMessageTimes();
            updateToggleVisibility();
            const name = getCurrentName();
            if (name !== currentChat) {
                flushSession();
                currentChat = name;
                getCurrentLabel();
                if (!collapsed) refresh();
            }
        },150);
    }
