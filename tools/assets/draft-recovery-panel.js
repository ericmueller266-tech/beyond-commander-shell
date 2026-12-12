        const addressRow=make('label',null,bar);addressRow.className='ct-group';
        make('span','聊天称呼',addressRow).className='ct-name';
        addressField=make('input',null,addressRow);addressField.type='text';addressField.maxLength=32;
        addressField.placeholder='仅用于 AI 输入翻译';addressField.value=chatAddress();
        addressField.style.cssText='min-width:0;width:100%;border:1px solid var(--b-line,#ccd6e4);background:var(--b-bg,transparent);color:inherit;padding:6px;border-radius:8px;font:inherit';
        let editScope='';
        addressField.onfocus=()=>{editScope=webChatKey();};
        addressField.onchange=()=>{
            const key=webChatKey();
            if(!key||editScope!==key||!editor||context!==stamp(editor)){addressField.value=chatAddress();return notify('聊天已切换，未修改称呼。');}
            const name=addressField.value.trim().slice(0,32);
            cfg.chatAddresses=(Array.isArray(cfg.chatAddresses)?cfg.chatAddresses:[]).filter(x=>Array.isArray(x)&&x[0]!==key).slice(-99);
            if(name)cfg.chatAddresses.push([key,name]);
            saveCfg();
        };
