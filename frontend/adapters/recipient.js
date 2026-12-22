function manualRecipient(editor, identity=[]) {
    const heading=editor.closest('#main,[role="main"],main')?.querySelector('header [title],header h1,header h2,[role="heading"]');
    const name=globalThis.__sdGate?.label() || heading?.title || heading?.textContent || '';
    const param=params=>{
        for (const [key,value] of params)
            if (/^(itemId|thread|threadId|conversation|conversationId|chatId)$/i.test(key) && value) return value;
    };
    const route=path=>/\/(?:t|thread|conversations?|inbox|messages|chat)\/([^/?#]+)\/?$/i.exec(path)?.[1];
    const hash=location.hash.slice(1);
    const id=(identity[1]==='thread' && identity[2]) || globalThis.__sdGate?.thread() ||
        param(new URLSearchParams(location.search)) || param(new URLSearchParams(hash.slice(hash.indexOf('?')+1))) ||
        route('/'+hash.split('?')[0]) || route(location.pathname);
    const label=value=>String(value||'').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,160);
    const title=label(name), thread=label(id);
    return title && thread ? title+' ('+thread+')' : thread || title || location.host+location.pathname;
}
