    let lastWebPreference='';
    const environmentScope=()=>__btContextInfo.scope;
    const webChatKey=()=>editor && (messageRules.hasThread?.() ?? true) ? JSON.stringify([environmentScope(),stamp(editor)]) : '';
    function savedChatPreferences(){
        const key=webChatKey(),scope=environmentScope(),wb=cfg.workbench;
        if(!wb.chats?.[key]&&editor){
            const legacy=messageRules.legacyKey?.();
            if(legacy&&legacy.at(-1)){
                const old=JSON.stringify([scope,JSON.stringify(legacy)]);
                if(wb.chats?.[old]){
                    wb.chats[key]={...wb.chats[old]};
                    if(key!==old)delete wb.chats[old];
                }
            }
        }
        const prefs=chatPreferences(wb,scope,key);
        const mode=cfg.chatSendModes?.[key] || cfg.defaultSendMode;
        if(['quick','direct','strict','shortcut'].includes(mode))cfg.sendMode=mode;
        return prefs;
    }
    function rememberWebPreferences(){if(!editor||context==='wa:pending'||stamp(editor)!==context)return;const current=JSON.stringify(normalizeChatPreferences(cfg));if(current!==lastWebPreference)cfg.workbench=rememberChat(cfg.workbench,environmentScope(),webChatKey(),cfg);}
