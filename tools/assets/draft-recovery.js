    let addressField=null;
    function chatAddress(){
        const key=webChatKey();
        return key&&Array.isArray(cfg.chatAddresses)?cfg.chatAddresses.find(x=>Array.isArray(x)&&x[0]===key&&typeof x[1]==='string')?.[1]?.slice(0,32)||'':'';
    }
    function withAddress(prompt,lane){
        const name=lane==='draft'?chatAddress():'';
        return name?prompt+'\nPreferred form of address, only when addressing the recipient in the original: '+JSON.stringify(name):prompt;
    }
