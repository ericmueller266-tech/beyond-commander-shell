// The local bridge owns the encrypted message cache. Never send browser storage
// keys, API credentials or an account directory as part of the cache descriptor.
function cacheDescriptor(state, id, message, text, force) {
  const room = state.conversations?.find(c => c.id === id);
  const row = state.messages.find(m => m.id === message && m.conversationId === id && m.text === text);
  if (!room || room.viewOnce || room.isViewOnce || room.expireTimer || !row || row.isViewOnce || row.viewOnce || row.expireTimer ||
      row.expiresAt || row.expirationStartTimestamp || row.ephemeral || row.deletedForEveryone || row.isErased)
    return null;
  return {kind:'bubble', room:id, messageId:message, isViewOnce:false, disappearing:false, force};
}

// Only the active room has a message snapshot. Switching rooms is not deletion.
function pageTranslations() {
  const entries=new Map();
  let bytes=0;
  function remove(key) {
    clearTimeout(entries.get(key)?.timer);
    bytes-=entries.get(key)?.bytes??0;
    entries.delete(key);
  }
  function schedule(key,row,expires) {
    clearTimeout(row.timer);
    row.expires=expires;
    if (!expires) return;
    const delay=expires-Date.now();
    if(delay<=0)remove(key);
    else row.timer=setTimeout(()=>schedule(key,row,expires),Math.min(delay,2147483647));
  }
  function live(m) {
    return m && !m.isViewOnce && !m.viewOnce && !m.deletedForEveryone && !m.isErased &&
      (!m.expiresAt || m.expiresAt>Date.now());
  }
  return {
    get(key){
      const row=entries.get(key);
      if(row?.expires && row.expires<=Date.now())remove(key);
      else if(row){ entries.delete(key); entries.set(key,row); return row.output; }
    },
    put(key,state,id,message,text,output){
      const m=state.messages.find(m=>m.conversationId===id&&m.id===message);
      if(!live(m)||m.text!==text||!output?.trim())return;
      remove(key);
      const size=2*[key,id,message,text,output].reduce((n,v)=>n+String(v).length,0);
      if(size>4194304)return;
      while(entries.size>=2048||bytes+size>4194304)remove(entries.keys().next().value);
      bytes+=size;
      const row={id,message,text,output,bytes:size};
      entries.set(key,row);
      schedule(key,row,m.expiresAt);
    },
    reconcile(state){
      const messages=new Map(state.messages.filter(m=>m.conversationId===state.activeId).map(m=>[m.id,m]));
      for(const [key,row] of entries){
        if(row.id!==state.activeId)continue;
        const m=messages.get(row.message);
        if(!live(m)||m.text!==row.text)remove(key);
        else schedule(key,row,m.expiresAt);
      }
    },
    clear(){for(const key of entries.keys())remove(key);}
  };
}

function patch(source) {
  function swap(from, to) {
    if (source.split(from).length !== 2) throw Error('Signal cache entry changed: '+from);
    source = source.replace(from, to);
  }
  swap('m.text===text&&!m.deletedForEveryone&&!m.isViewOnce','m.conversationId===id&&m.text===text&&!m.deletedForEveryone&&!m.isErased&&!m.isViewOnce&&!m.viewOnce&&(!m.expiresAt||m.expiresAt>Date.now())');
  swap('const cache=new TranslationCache()', 'const pageHistory=pageTranslations(),cache=new TranslationCache()');
  swap("messageList.addEventListener('signal-messages-rendered',scan);",
       "messageList.addEventListener('signal-messages-rendered',()=>{pageHistory.reconcile(state);scan();});");
  swap('if(invalidate){configRev++;confirmed=null;}', 'if(invalidate){configRev++;confirmed=null;queueMicrotask(scan);}');
  swap('const stamp=JSON.stringify([chat,msg.id,source,cfg.bubble,configRev]);',
       "const core=globalThis.__btTranslateCore,to=core.isChineseText(source)&&!core.isCantoneseText(source)?cfg.lang:'zh-CN',done=JSON.stringify([account,chat,msg.id,source,to]),stamp=JSON.stringify([done,configRev]);");
  swap('if(!force&&box&&rendered.get(row)===stamp)', 'if(!force&&box&&(rendered.get(row)===done||rendered.get(row)===stamp))');
  swap("const bubbleVariant=nativeVariant('bubble',source,'zh-CN',bubbleContext);",
       "const bubbleVariant=nativeVariant('bubble',source,to,bubbleContext);");
  swap("lane:'bubble',to:'zh-CN',source,text:text.textContent", "lane:'bubble',to,source,text:text.textContent");
  swap("text:source,to:'zh-CN',lane:'bubble',force", "text:source,to,lane:'bubble',force");
  swap('outputReady=true;', 'outputReady=true;rendered.set(row,done);');
  swap('!msg.isErased&&!msg.isViewOnce&&msg.direction', '!msg.isErased&&!msg.isViewOnce&&!msg.viewOnce&&(!msg.expiresAt||msg.expiresAt>Date.now())&&msg.direction');
  swap("const jobKey=k+'|'+variant+'|'+mode;", "const jobKey=JSON.stringify([k,variant,mode,revision,force]);");
  // Keep context in the request and draft/reply keys, never in a historical bubble identity.
  const contextPart='...(context.length?[contextSignature(context)]:[])';
  if(source.split(contextPart).length!==3)throw Error('Signal bubble variants changed');
  source=source.replaceAll(contextPart,"...(context.length&&(lane!=='bubble'||mode!=='translate')?[contextSignature(context)]:[])");
  swap('const run=async()=>{let entry;try{entry=await cache.get(k);', `
 const localVault=['localhost','127.0.0.1'].includes(location.hostname);
 const descriptor=()=>lane==='bubble'&&mode==='translate'?cacheDescriptor(state,id,message,text,force):null;
 const run=async()=>{let entry;try{
   if(lane==='bubble'&&mode==='translate'&&!force){
     const hit=pageHistory.get(k);
     if(hit)return hit;
   }
   if(lane!=='bubble'||descriptor())entry=await cache.get(k);`);
  swap('JSON.stringify({provider,...profile,text,to,mode,context,prompt})',
       'JSON.stringify({provider,...profile,text,to,mode,context,prompt,manual:mode==="translate"&&(lane==="draft"||(lane==="bubble"&&force)),cache:localVault?descriptor():null})');
  swap("if(mode==='translate'&&(lane==='bubble'||!(provider==='hymt'&&context.length&&res.trail?.length)))",
       `if(mode==='translate'&&(lane==='bubble'?(!localVault&&valid()&&descriptor()):!(provider==='hymt'&&context.length&&res.trail?.length)))`);
  // A forced refresh must supersede a pre-upgrade or imported IndexedDB entry.
  swap("if(provider==='hymt'&&context.length&&res.trail?.length)onFallback?.();",`
 if(lane==='bubble'&&mode==='translate'&&valid())
   pageHistory.put(k,state,id,message,text,res.text);
 if(localVault&&lane==='bubble'&&force&&entry&&mode==='translate')
   await cache.access('readwrite',s=>s.delete(k)).catch(()=>{});
 $&`);
  swap("await cache.clear();toast('缓存已清理');",`
   if(['localhost','127.0.0.1'].includes(location.hostname))
     await api('/api/translation-cache/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   pageHistory.clear();await cache.clear(account);toast('缓存已清理');`);
  return pageTranslations.toString()+'\n'+cacheDescriptor.toString()+'\n'+source;
}

function scopedClear(source) {
  const old = "clear(){return this.access('readwrite',s=>s.clear());}";
  if (!source.includes(old)) throw Error('Signal cache clear changed');
  return source.replace(old, `async clear(account){
    if(!account) throw Error('账号未就绪');
    const db=await this.db;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('entries','readwrite');
      const cursor=tx.objectStore('entries').openCursor();
      cursor.onsuccess=()=>{
        const row=cursor.result;
        if(!row)return;
        let owner;
        try{owner=JSON.parse(row.key)[0];}catch{}
        if(owner===account)row.delete();
        row.continue();
      };
      tx.oncomplete=()=>resolve();
      tx.onerror=tx.onabort=()=>reject(Error('缓存清理失败'));
    });
  }`);
}
module.exports={pageTranslations,patch,scopedClear,cacheDescriptor};
