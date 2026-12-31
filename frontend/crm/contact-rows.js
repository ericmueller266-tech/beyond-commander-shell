    // ===== 启动 =====
// #include core/contact-brief.js
    // Re-resolve each recycled row by account or thread id. Names alone can collide.
    function crmRowKey(row){
        if(CRM_SITE==='signalDesktop')return row.dataset.id?'signal:'+row.dataset.id:'';
        if(CRM_SITE==='wa'){
            const id=row.dataset.id||row.querySelector('[data-id]')?.dataset.id||'';
            const jid=id.match(/^(?:(?:true|false)_)?([0-9-]{5,40}@(c\.us|lid|g\.us|s\.whatsapp\.net))(?:_|$)/);
            if(jid)return BTContactKey.fromEvidence(['false_'+jid[1]+'_row'],[],waAliases);
            const phone=row.querySelector('span[title]')?.title?.replace(/[() .-]/g,'');
            return /^\+\d{7,15}$/.test(phone)?'wa:'+phone.slice(1)+'@c.us':'';
        }
        const link=row.closest('a[href]')||row.querySelector('a[href]');
        if(!link||link.origin!==location.origin)return '';
        const u=new URL(link.href);
        return crmThreadKey(u);
    }
    // Only convert absolute timestamps. Leave relative and locale-dependent labels intact.
    const localizedTimes=new Map();
    function customerZone(){
        const key=getCurrentName();
        if(!key||key.startsWith('wa:name:'))return '';
        const tz=loadAll()[key]?.timezone;
        return tz&&validTz(tz)?tz:'';
    }
    function messageClock(node,zone,full){
        if(!node)return '';
        const value=node.getAttribute('datetime')||node.dataset.timestamp||node.dataset.time||'';
        const ms=/^\d{10}(?:\d{3})?$/.test(value)?Number(value)*(value.length===10?1000:1):
          /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(value)?Date.parse(value):NaN;
        if(!Number.isFinite(ms))return '';
        return customerClock(zone,full).format(ms);
    }
    globalThis.__btCustomerStamp=node=>messageClock(node,customerZone(),true);
    const messageRows='.message-in,.message-out,.module-message,[data-message-id],gv-text-message-item,gv-message-item,li.conversation-message,[role="row"],[role="listitem"]';
    const clocks='time[datetime],time[data-timestamp],[data-testid="message-time"][data-timestamp],[data-testid="msg-meta"][data-time]';
    function applyMessageTimes(){
        const zone=customerZone(),next=new Set();
        if(zone)for(const node of document.querySelectorAll(clocks)){
            if(!node.closest(messageRows)||node.children.length||!node.getClientRects().length||
              node.closest('header,aside,nav,[role=navigation],#pane-side,.module-quote,[data-tr-owned],[contenteditable=true],.module-message__alt-accessibility-tree'))continue;
            const text=messageClock(node,zone,false);
            if(!text)continue;
            next.add(node);
            const saved=localizedTimes.get(node);
            if(saved&&node.textContent===saved.text&&text===saved.text)continue;
            const original=saved&&node.textContent===saved.text?saved.original:node.textContent;
            localizedTimes.set(node,{text,original});
            if(text!==node.textContent)node.textContent=text;
        }
        for(const [node,saved] of localizedTimes)if(!next.has(node)){
            if(node.isConnected&&node.textContent===saved.text)node.textContent=saved.original;
            localizedTimes.delete(node);
        }
    }
    if(CRM_SITE!=='signalDesktop')window.addEventListener('copy',event=>{
        if(!event.isTrusted||!event.clipboardData||event.defaultPrevented)return;
        const selection=getSelection();
        if(!selection||selection.isCollapsed||selection.rangeCount!==1)return;
        const range=selection.getRangeAt(0),root=range.commonAncestorContainer;
        const parent=root.nodeType===1?root:root.parentElement;
        const row=parent?.closest(messageRows);
        if(!row||parent.closest('[contenteditable=true],[data-tr-owned],#pane-side,[role=navigation]'))return;
        const time=row.querySelector(clocks);
        const zone=customerZone(),stamp=zone&&messageClock(time,zone,true);
        if(!stamp)return;
        const body=row.querySelector('[data-pre-plain-text] .selectable-text,.message-text,[data-testid="message-text"],[dir="auto"],.text');
        if(!body||!body.contains(parent))return;
        const selected=selection.toString();
        if(!selected.trim()||selected.trim()!==body.innerText.trim())return;
        event.clipboardData.setData('text/plain',stamp+'\n'+selected);
        event.preventDefault();event.stopImmediatePropagation();
    },true);
    function hasContacts(records){
        for(const key in records)if(Object.hasOwn(records,key))return true;
        return false;
    }
    function drawBriefs(){
        if(!CRM_SITE||document.hidden)return;
        const records=loadAll();
        // The last record can disappear during a refresh. Remove stale badges
        // even though no header, list row or layout measurement is needed.
        if(!hasContacts(records)){
            for(const n of document.querySelectorAll('[data-contact-brief]'))n.remove();
            return;
        }
        const live=new Set();
        function render(anchor,resolve){
            if(!anchor)return;
            const key=resolve();
            if(!key||key.startsWith('wa:name:')||!Object.hasOwn(records,key))return;
            const c=records[key];
            contactBrief(anchor,key,c?.notes,c?.timezone,GM_setClipboard,(k,n)=>resolve()===k&&loadAll()[k]?.notes===n);
            const host=briefRows.get(anchor)?.host;if(host)live.add(host);
        }
        const desktop=CRM_SITE==='signalDesktop',wa=CRM_SITE==='wa';
        const heading=desktop?'.module-ConversationHeader__header__info__title':wa?'#main header span[title],#main header span[dir=auto]':
            '[role=main] header [role=heading],[role=main] h2,main header h2,main header h1,main [role=heading],header [role=heading]';
        render(document.querySelector(heading),getCurrentName);
        const selector=desktop?'.module-conversation-list__item--contact-or-conversation[data-id]':wa?'#pane-side [role=row],#pane-side [role=listitem]':
            '[role=navigation] a[href],nav a[href],aside a[href],[role=listitem] a[href],a[href*="/direct/t/"],a[href*="/messages/t/"],a[href*="/e2ee/t/"]';
        for(const row of document.querySelectorAll(selector)){
            if(!row.getClientRects().length)continue;
            const anchor=desktop?row.querySelector('.module-conversation-list__item--contact-or-conversation__content__header'):
                wa?row.querySelector('span[title],span[dir=auto]'):row.querySelector('[role=heading],h3,span[dir=auto],strong')||row;
            render(anchor,()=>crmRowKey(row));
        }
        for(const n of document.querySelectorAll('[data-contact-brief]'))if(!live.has(n))n.remove();
    }
