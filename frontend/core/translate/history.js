let __historyWorker=true;
const __archivePrefix='bt:bubble-compat:'+location.origin+':';
async function __compatKey(request){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(request.key));
 return __archivePrefix+request.epoch+':'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
const __btWrite=async request=>{
 const archive=['bubble-read','bubble-seed','bubble-save'].includes(request.op);
 if(archive&&__historyWorker){
   const r=await chrome.runtime.sendMessage({channel:'__bt_store_v41',request});
   if(r?.ok){
     if(request.op!=='bubble-read'||r.text)return r;
     const key=await __compatKey(request),old=(await chrome.storage.local.get(key))[key];
     if(typeof old==='string'&&old){
       const migrated=await chrome.runtime.sendMessage({channel:'__bt_store_v41',request:{...request,op:'bubble-seed',text:old}});
       if(migrated?.ok)await chrome.storage.local.remove(key);
       return {ok:true,text:old};
     }
     return r;
   }
   if(r?.error&&!/未知保存操作|unknown.*op/i.test(r.error))throw Error(r.error);
   __historyWorker=false;
 }
 if(archive){
   const key=await __compatKey(request),epochKey='bt:cache:epoch:'+location.origin;
   const values=await chrome.storage.local.get([key,epochKey]);
   if((Number(values[epochKey])||0)!==request.epoch)return {ok:true,stale:true};
   if(request.op==='bubble-read')return {ok:true,text:values[key]};
   if(request.op==='bubble-save'||values[key]===undefined)await chrome.storage.local.set({[key]:request.text});
   return {ok:true};
 }
 const result=await chrome.runtime.sendMessage({channel:'__bt_store_v41',request});
 if(!result?.ok)throw Error(result?.error||'后台未完成保存，请重新打开工作区后重试');
 if(request.op==='cache-clear'){
   const keys=chrome.storage.local.getKeys?await chrome.storage.local.getKeys():Object.keys(await chrome.storage.local.get(null));
   const stale=keys.filter(k=>k.startsWith(__archivePrefix)&&Number(k.slice(__archivePrefix.length).split(':')[0])<result.epoch);
   if(stale.length)await chrome.storage.local.remove(stale);
 }
 return result;
};
