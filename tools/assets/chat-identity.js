    function waHeaderLabel(){
        if(!WA)return '';
        const n=document.querySelector('#main header [data-testid="conversation-info-header-chat-title"],#main header [data-testid="conversation-info-header-chat-title"] span,#main header span[title],#main header [role="heading"],#main header span[dir="auto"]');
        return clean(n?.title||n?.textContent||'');
    }
    const waKnownNames=new Map();
    function waStamp(el){
        let id='';
        const receive=e=>{if(/^\d+(?:-\d+)?@(c\.us|lid|g\.us)$/.test(e.detail))id=e.detail;};
        document.addEventListener('bt-wa-typing-id',receive);
        try{document.dispatchEvent(new CustomEvent('bt-wa-typing-query'));}
        finally{document.removeEventListener('bt-wa-typing-id',receive);}
        const label=waHeaderLabel();
        const host=el.closest('#main');
        const raw=host?.querySelector('[data-id^="true_"],[data-id^="false_"]')?.dataset.id;
        const wid=raw?.match(/^(?:true|false)_(\d+(?:-\d+)?@(?:c\.us|lid|g\.us))_/);
        if(!id&&wid)id=wid[1];
        if(id){
            if(label)waKnownNames.set(label,true);
            return JSON.stringify([location.origin,'thread',id]);
        }
        // A temporary empty header or missing thread id is not a new English conversation.
        if(waKnownNames.has(label)||(!label&&waKnownNames.size))return 'wa:pending';
        return JSON.stringify([location.origin,label]);
    }
    function waReminderRows(key,name){
        const rows=[...document.querySelectorAll('#pane-side [role="row"],#pane-side [role="listitem"]')];
        const matches=rows.filter(row=>[row,...row.querySelectorAll('[data-id],[data-chat-id]')].some(x=>
            key.startsWith('wa:')&&[x.dataset.id,x.dataset.chatId].includes(key.slice(3))));
        if(matches.length)return matches;
        if(!name||name==='当前会话')return [];
        return rows.filter(row=>{
            const label=row.querySelector('span[title],[role="heading"],span[dir="auto"]');
            return clean(label?.title||label?.textContent||'')===name;
        });
    }
