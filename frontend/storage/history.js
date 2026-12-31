let archiveDb;
function bubbleHistory(origin,mode,key,value){
 // 注入版：这段代码在聊天网页的隔离环境里运行，IndexedDB 会是网站自己的（网站能看到）。改存到指挥舱。
 const rt=globalThis.__btRuntime;
 if(rt&&rt.host)return rt.host('bubble',{origin:String(origin),mode,key:key==null?null:String(key),value:value==null?null:String(value)});
 if(!archiveDb)archiveDb=new Promise((resolve,reject)=>{
   const req=indexedDB.open('beyond-bubble-history',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('messages');
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 }).catch(error=>{archiveDb=null;throw error;});
 return archiveDb.then(db=>new Promise((resolve,reject)=>{
   const tx=db.transaction('messages',mode==='read'?'readonly':'readwrite'),store=tx.objectStore('messages');
   const req=mode==='read'?store.get([origin,key]):mode==='save'?store.put(value,[origin,key]):store.delete(IDBKeyRange.bound([origin],[origin,[]]));
   tx.oncomplete=()=>resolve(req.result);tx.onabort=tx.onerror=()=>reject(tx.error||Error('气泡历史存储失败'));
 }));
}
