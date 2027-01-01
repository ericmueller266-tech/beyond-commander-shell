    function draft(){
        // A chat switch can park this field before the next paint processes
        // changed settings. Never label an old review with the new language.
        const language=settings===configRev ? cfg.lang : null;
        return {value:field.value,original,initialTranslation,edited,reviewAttachment,language,provider:cfg.draft};
    }
    function hasCorrection(value,edited,initialTranslation){
        return edited && value!==initialTranslation;
    }
    function showDraft(saved){
        stop();cancelReverse();preview='';
        const same=saved && saved.language===cfg.lang && saved.provider===cfg.draft;
        const keep=saved && (same || hasCorrection(saved.value,saved.edited,saved.initialTranslation));
        field.value=keep?saved.value:(saved?.original ?? saved?.value ?? '');
        original=same?saved.original:null;
        reviewAttachment=same?saved.reviewAttachment:null;
        initialTranslation=same?saved.initialTranslation:'';
        edited=!!(same && saved.edited);
        recoveredEdit=edited?{value:saved.value,atStart:true}:null;
        layout();
    }
    ui.swap.onclick=e=>{
        if(!e.isTrusted || busy || ime || !requireReady(sync()) || !held)return;
        const saved=held;
        held=field.value?draft():null;
        showDraft(saved);
        say(held?'另有一条草稿已保留。':'');
        field.focus();
    };
    let job,timer,original=null,notice='',error=false;
    let initialTranslation='',edited=false;
    let preview='',previewWarn=false,previewScope;
    const {pauseTyping,publishTyping}=createComposerTyping(messageRules,field,host);
    const stop=()=>{
        clearTimeout(timer);
        const old=job;
        job=null;
        old?.cancel();
    };
    function say(text,danger=false){
        notice=text;error=danger;layout();
    }
    function reset(){
        releaseFocusLocks();
        generation++;
        sentFocus=null;
        flight=held=recoveredEdit=editSession=null;finishComposition?.();
        pauseTyping();
        stop();
        original=null;reviewAttachment=null;
        initialTranslation='';edited=false;
        field.value=preview=notice='';
        previewScope=null;
        picker=pickerReturn=cleanup=null;ime=returnFocus=false;
        url=location.href;
        layout();
    }
