// Page world. Only an open WhatsApp chat may start a lease. Renewals and
// pause always use that same Wid, even after navigation to another chat.
(()=>{
  if(window!==window.top||location.origin!=='https://web.whatsapp.com')return;
  // Re-injection must not install two publishers or add globals to the page.
  if(!document.dispatchEvent(new CustomEvent('bt-wa-typing-probe',{cancelable:true})))return;
  document.addEventListener('bt-wa-typing-probe',event=>event.preventDefault());
  const leases=new Map();
  function active(){
    let collection;
    try{collection=window.require('WAWebChatCollection')?.ChatCollection;}catch{}
    const wid=(collection||window.require('WAWebCollections').Chat).getActive()?.id;
    return /^\d+(?:-\d+)?@(c\.us|lid|g\.us)$/.test(wid?._serialized)?wid:null;
  }
  document.addEventListener('bt-wa-typing-query',()=>{
    try{
      const wid=active();
      if(wid)document.dispatchEvent(new CustomEvent('bt-wa-typing-id',{detail:wid._serialized}));
    }catch{}
  });
  // Only revisit a conversation observed in this page. No link navigation or sends.
  const known=new Set();
  document.addEventListener('bt-wa-typing-id',e=>{
    try{if(active()?._serialized===e.detail)known.add(e.detail);}catch{}
  });
  document.addEventListener('bt-wa-reminder-open',e=>{
    if(!known.has(e.detail))return;
    try{
      const list=window.require('WAWebChatCollection')?.ChatCollection;
      const chat=list?.get?.(e.detail);
      const cmd=window.require('WAWebCmd')?.Cmd;
      if(chat?.id?._serialized!==e.detail||typeof cmd?.openChatBottom!=='function')return;
      const result=cmd.openChatBottom({chat});
      e.preventDefault();
      Promise.resolve(result).catch(()=>{});
    }catch{}
  });
  function release(id,lease,source){
    if(leases.get(id)!==lease)return;
    // The countdown and composer can independently keep the same chat active.
    if(source){
      clearTimeout(lease.timers.get(source));
      lease.timers.delete(source);
      if(lease.timers.size)return;
    }else for(const timer of lease.timers.values())clearTimeout(timer);
    leases.delete(id);
    return lease.bridge.sendChatStatePaused(lease.wid);
  }
  document.addEventListener('bt-wa-typing-set',async event=>{
    let token,ok=false;
    try{
      const data=JSON.parse(event.detail),id=data.id;
      token=data.token;
      if(typeof token!=='string'||typeof data.on!=='boolean')return;
      const source=data.source==='composer'?'composer':'clock';
      let lease=leases.get(id);
      if(data.on){
        if(source==='composer' && active()?._serialized!==id)return;
        if(!lease){
          const wid=active(),bridge=window.require('WAWebChatStateBridge');
          if(!wid||wid._serialized!==id||typeof bridge?.sendChatStateComposing!=='function'||
            typeof bridge.sendChatStatePaused!=='function')return;
          lease={wid,bridge,timers:new Map()};leases.set(id,lease);
        }
        clearTimeout(lease.timers.get(source));
        lease.timers.set(source,setTimeout(()=>{Promise.resolve().then(()=>release(id,lease,source)).catch(()=>{});},8000));
        ok=(await lease.bridge.sendChatStateComposing(lease.wid))!==false&&leases.get(id)===lease;
      }else{
        if(lease)await release(id,lease,source);
        ok=true;
      }
    }catch{}finally{
      document.dispatchEvent(new CustomEvent('bt-wa-typing-result',{detail:JSON.stringify({token,ok})}));
    }
  });
  window.addEventListener?.('pagehide',()=>{
    for(const [id,lease] of leases)try{Promise.resolve(release(id,lease)).catch(()=>{});}catch{}
  });
})();
