// Loaded only in the account's isolated companion window.
const api=window.commanderCrm;
const account=await api.account();
if(!/^[a-z0-9]{1,32}$/.test(account)) throw Error('无效账号');
const dataKey='gm:crm:wa-crm-data', baseKey='native-crm-sync-base';
const db=await new Promise((resolve,reject)=>{
  const q=indexedDB.open('commander-customer-followup',1);
  q.onupgradeneeded=()=>q.result.createObjectStore('values');
  q.onsuccess=()=>resolve(q.result); q.onerror=()=>reject(q.error);
});
const listeners=new Set();
const storage={
  async get(keys) {
    const store=db.transaction('values').objectStore('values');
    const rows=await Promise.all([].concat(keys).map(key=>new Promise((resolve,reject)=>{
      const q=store.get(key);q.onsuccess=()=>resolve([key,q.result]);q.onerror=()=>reject(q.error);
    })));
    return Object.fromEntries(rows.filter(([,v])=>v!==undefined));
  },
  async set(values) {
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('values','readwrite');
      tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
      for(const [k,v] of Object.entries(values)) tx.objectStore('values').put(v,k);
    });
    const changes=Object.fromEntries(Object.entries(values).map(([k,newValue])=>[k,{newValue}]));
    for(const fn of listeners) fn(changes,'local');
  }
};
const coordinator=globalThis.BTStorage.create(storage);
let queue=Promise.resolve();
function enqueue(fn){const op=queue.then(fn);queue=op.catch(()=>{});return op;}
const nativeChrome={storage:{local:storage,onChanged:{addListener:fn=>listeners.add(fn)}},
  runtime:{async sendMessage(m){
    if(m.channel==='__bt_open_data_page_v1'){await api.folder();return;}
    try{return {ok:true,...await enqueue(()=>coordinator.request(m.request,'signal'))};}
    catch(e){return {ok:false,error:e.message};}
  }}};
const nativeKey=()=>{const id=document.querySelector('[data-crm-conversation]')?.dataset.crmConversation;
  return id?'signal:'+account+':'+id:'';};
let nativeLabel='',nativeReady=false,previousKey='';
function nativeError(e){document.documentElement.dataset.crmError=String(e.message||e);}
function updateNativePane(){
  if(!nativeReady)return;
  const key=nativeKey();
  if(key!==previousKey){document.dispatchEvent(new CustomEvent('bt-crm-command',{detail:'close'}));previousKey=key;}
  nativeLabel=document.documentElement.dataset.crmTitle||'';
  document.dispatchEvent(new CustomEvent('bt-crm-command',{detail:key?'open':'close'}));
}
new MutationObserver(updateNativePane).observe(document.getElementById('app'),{subtree:true,childList:true,attributes:true,attributeFilter:['data-crm-conversation','data-crm-title']});
async function chooseImport(message){
  const dialog=document.createElement('dialog');
  const caption=document.createElement('p');caption.textContent=message;dialog.append(caption);
  for(const [text,val] of [['合并','1'],['整体替换','2'],['取消','']]){
    const btn=document.createElement('button');btn.textContent=text;btn.onclick=()=>dialog.close(val);dialog.append(btn);
  }
  document.body.append(dialog);dialog.showModal();
  return new Promise(resolve=>dialog.onclose=()=>{const val=dialog.returnValue;dialog.remove();resolve(val);});
}
// Build 146 stored multiple named notes per conversation without timestamps.
if(!(await storage.get('migrated146')).migrated146){
  const data={};
  for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i);let parts;try{parts=JSON.parse(k);}catch{continue;}
    if(!Array.isArray(parts)||parts[0]!=='commander-library'||parts[1]!=='customer'||!parts[2])continue;
    const rows=JSON.parse(localStorage.getItem(k));
    const notes=rows.filter(x=>typeof x?.key==='string'&&typeof x.value==='string').map(x=>x.key+'：'+x.value);
    if(notes.length)data['signal:'+account+':'+parts[2]]={notes:notes.join('\n')};
  }
  if(Object.keys(data).length)await coordinator.request({op:'crm-import',mode:'merge',data},'signal');
  await storage.set({migrated146:true});
}
let syncing=false,revision=null;
async function sync(){
  if(syncing)return;syncing=true;
  try{
    const state=await storage.get([dataKey,baseKey]);
    const cur=state[dataKey]||{},base=state[baseKey];
    const changed=JSON.stringify(cur)!==JSON.stringify(base);
    const reply=await api.sync(changed||revision===null?{cur,base}:{revision});
    if(!reply?.contacts){if(reply?.revision!==revision)revision=null;return;}
    await enqueue(async()=>{
      const live=(await storage.get(dataKey))[dataKey]||{};
      if(JSON.stringify(live)!==JSON.stringify(cur)){revision=null;return;}
      const updates={[baseKey]:reply.contacts};
      if(JSON.stringify(cur)!==JSON.stringify(reply.contacts))updates[dataKey]=reply.contacts;
      await storage.set(updates);revision=reply.revision;
    });
  }catch{revision=null;}finally{syncing=false;}
}
setInterval(sync,10000);void sync();
