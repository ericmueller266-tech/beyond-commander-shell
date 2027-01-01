// The site may try to reclaim focus repeatedly during a single blur chain.
function createComposerFocus(){
    let focusClaimed=false;
    const focusLocks=new Set();
    function releaseFocusLocks(){
        if(!focusLocks.size)return;
        for(const el of focusLocks){
            if(el.getAttribute('inert')==='bt-focus')el.removeAttribute('inert');
        }
        focusLocks.clear();
    }
    function claim(target){
        if(focusClaimed){
            // Hold only the competing editor until this task's entire blur
            // chain drains. A single microtask can race nested focus requests.
            target.setAttribute('inert','bt-focus');
            focusLocks.add(target);
            setTimeout(releaseFocusLocks,0);
        }
        focusClaimed=true;
    }
    function beginFrame(){
        releaseFocusLocks();
        focusClaimed=false;
    }
    return {claim,beginFrame,releaseFocusLocks};
}

function createComposerTyping(messageRules,field,host){
    let typingKey='',lastPulse=0,idleTimer;
    function pauseTyping(){
        clearTimeout(idleTimer);
        const key=typingKey;
        typingKey='';
        if(key)void messageRules.pulse(key,false,'composer');
    }
    function publishTyping(editor){
        if(!messageRules.pulse || !messageRules.threadKey || !field.value.trim() || document.hidden ||
            !editor || host.hidden)return pauseTyping();
        const key=messageRules.threadKey(editor);
        if(typingKey!==key)pauseTyping();
        if(!key)return;
        const now=performance.now();
        if(!typingKey || now-lastPulse>=3000){
            typingKey=key;lastPulse=now;
            void messageRules.pulse(key,true,'composer');
        }
        clearTimeout(idleTimer);
        idleTimer=setTimeout(pauseTyping,5000);
    }
    return {pauseTyping,publishTyping};
}
