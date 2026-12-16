function webThread(node){
  if(WA){
    let id='';
    const receive=e=>{if(typeof e.detail==='string')id=e.detail;};
    document.addEventListener('bt-wa-typing-id',receive);
    try{document.dispatchEvent(new CustomEvent('bt-wa-typing-query'));}
    finally{document.removeEventListener('bt-wa-typing-id',receive);}
    if(id)return 'wa:'+id;
  }
  const mark=stamp(node);
  return !WA&&clockContact()!=='当前会话'&&mark===JSON.stringify([location.href,''])?
    JSON.stringify([location.href,clockContact()]):mark;
}
// Match the same two key formats produced by stamp() and webThread().
function webReminderRows(key){
  let parts;
  try{parts=JSON.parse(key);}catch{return [];}
  if(!Array.isArray(parts))return [];
  if(parts.length===3&&parts[0]===location.origin&&parts[1]==='thread'&&parts[2]){
    const attrs=['data-thread-id','data-conversation-id','data-chat-id'];
    const rows=new Set();
    for(const el of document.querySelectorAll('[data-thread-id],[data-conversation-id],[data-chat-id]')){
      if(!attrs.some(a=>el.getAttribute(a)===parts[2]))continue;
      const row=el.closest('a[href],[role="row"],[role="listitem"],[role="option"]');
      if(row&&!row.querySelector('[contenteditable="true"],textarea'))rows.add(row);
    }
    return [...rows];
  }
  if(parts.length!==2)return [];
  const [href,title]=parts;
  return [...document.querySelectorAll('a[href]')].filter(a=>{
    if(a.href!==href||a.origin!==location.origin||a.hasAttribute('download')||a.target==='_blank')return false;
    if(!title)return true;
    const matches=n=>[n.title,n.getAttribute('aria-label'),n.textContent?.trim()].includes(title);
    return matches(a)||[...a.querySelectorAll('span,strong,b,[title],[aria-label]')].some(matches);
  });
}
function webPulse(key,on){
  if(WA){
    if(!key.startsWith('wa:'))return {ok:false};
    return new Promise(resolve=>{
      const token=crypto.randomUUID();
      function done(ok){
        clearTimeout(timer);
        document.removeEventListener('bt-wa-typing-result',receive);
        resolve({ok});
      }
      function receive(e){
        try{const data=JSON.parse(e.detail);if(data.token===token)done(data.ok===true);}catch{}
      }
      const timer=setTimeout(()=>done(false),3000);
      document.addEventListener('bt-wa-typing-result',receive);
      document.dispatchEvent(new CustomEvent('bt-wa-typing-set',{detail:JSON.stringify({id:key.slice(3),token,on})}));
    });
  }
  // No conversation-addressed API here. Never edit, focus or send a draft.
  // An input event can be ignored by the site, so never report delivery.
  if(!on)return;
  const node=choose();
  if(!node?.isConnected||webThread(node)!==key||composing)return {paused:true};
  if(key===JSON.stringify([location.href,''])&&!/\/(?:t|thread|chat)\/[^/?#]+|[?&]itemId=/.test(location.href))return {ok:false};
  const event=new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:''});
  event.__btTypingOnly=true;
  node.dispatchEvent(event);
  return {unconfirmed:true};
}
