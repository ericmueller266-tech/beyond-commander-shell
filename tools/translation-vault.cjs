// The local bridge owns the encrypted message cache. Never send browser storage
// keys, API credentials or an account directory as part of the cache descriptor.
function cacheDescriptor(state, id, message, text, force) {
  const room = state.conversations?.find(c => c.id === id);
  const row = state.messages.find(m => m.id === message && m.conversationId === id && m.text === text);
  if (!room || room.expireTimer || !row || row.isViewOnce || row.viewOnce || row.expireTimer ||
      row.expiresAt || row.expirationStartTimestamp || row.ephemeral || row.deletedForEveryone || row.isErased)
    return null;
  return {kind:'bubble', room:id, messageId:message, isViewOnce:false, disappearing:false, force};
}

function patch(source) {
  function swap(from, to) {
    if (source.split(from).length !== 2) throw Error('Signal cache entry changed: '+from);
    source = source.replace(from, to);
  }
  // Keep context in the request and draft/reply keys, never in a historical bubble identity.
  const contextPart='...(context.length?[contextSignature(context)]:[])';
  if(source.split(contextPart).length!==3)throw Error('Signal bubble variants changed');
  source=source.replaceAll(contextPart,"...(context.length&&(lane!=='bubble'||mode!=='translate')?[contextSignature(context)]:[])");
  swap('const run=async()=>{let entry;try{entry=await cache.get(k);', `
 const localVault=['localhost','127.0.0.1'].includes(location.hostname);
 const descriptor=()=>lane==='bubble'&&mode==='translate'?cacheDescriptor(state,id,message,text,force):null;
 const run=async()=>{let entry;try{
   if(lane!=='bubble'||descriptor())entry=await cache.get(k);`);
  swap('JSON.stringify({provider,...profile,text,to,mode,context,prompt})',
       'JSON.stringify({provider,...profile,text,to,mode,context,prompt,cache:localVault?descriptor():null})');
  swap("if(mode==='translate'&&(lane==='bubble'||!(provider==='hymt'&&context.length&&res.trail?.length)))",
       `if(mode==='translate'&&(lane==='bubble'?(!localVault&&descriptor()):!(provider==='hymt'&&context.length&&res.trail?.length)))`);
  // A forced refresh must supersede a pre-upgrade or imported IndexedDB entry.
  swap("if(provider==='hymt'&&context.length&&res.trail?.length)onFallback?.();",`
 if(localVault&&lane==='bubble'&&force&&entry&&mode==='translate')
   await cache.access('readwrite',s=>s.delete(k)).catch(()=>{});
 $&`);
  swap("await cache.clear();toast('缓存已清理');",`
   if(['localhost','127.0.0.1'].includes(location.hostname))
     await api('/api/translation-cache/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   await cache.clear(account);toast('缓存已清理');`);
  return cacheDescriptor.toString()+'\n'+source;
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
      tx.onabort=()=>reject(Error('缓存清理失败'));
    });
  }`);
}
module.exports={patch,scopedClear,cacheDescriptor};
