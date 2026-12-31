    // A menu or a second keystroke can arrive before the scheduled paint.
    // Sync the action in the input event without reading native layout twice.
    let nativeActions=true;
    // Reassigning reflected DOM properties can notify observers even if
    // the rendered state did not change.
    function reflect(node,key,value){
        if(node[key]!==value)node[key]=value;
    }
    function refreshShield(){
        const reviewMode=original!==null;
        const lang=LANGS.find(([id])=>id===cfg.lang)?.[1] || cfg.lang;
        const label=reviewMode?'核对 · '+lang:'';
        reflect(ui.shield,'ariaLabel',label || '安全输入');
        reflect(ui.shield,'title',reviewMode?label+'。Ctrl+Z 逐步撤销，退到初始译文后再按一次恢复原文':'安全输入');
    }
    function sendAction(){
        return original!==null?(needsRetranslation()?'重新翻译':'确认发送'):needsTranslation(field.value)?'翻译':'发送';
    }
    function refreshSend(){
        const action=sendAction();
        reflect(send,'title',action);
        reflect(send,'ariaLabel',action);
        reflect(send,'hidden',nativeActions || (busy ? !flight || !!flight.dispatching : !field.value.trim()));
    }
