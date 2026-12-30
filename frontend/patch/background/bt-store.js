/* Beyond storage coordinator v4.1: one queue for acknowledged, conflict-aware writes. */
(() => {
'use strict';
const CRM = 'gm:crm:wa-crm-data';
const fields = ['name','phone','job','platformId','email','notes','timezone','city','siteLabel'];
const safe = key => typeof key === 'string' && key.length > 0 && key.length < 100000 && !['__proto__','prototype','constructor'].includes(key);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function contact(value) {
  const out = {records:[]}, src = object(value) ? value : {};
  for (const k of fields) out[k] = String(src[k] ?? '');
  const seen = new Set();
  for (const r of Array.isArray(src.records) ? src.records : []) {
    if (!object(r) || typeof r.content !== 'string' || !r.content.trim()) continue;
    const time = Number.isFinite(r.time) ? r.time : 0;
    const id = String(r.id || `${time}:${r.content.length}:${r.content.slice(0,24)}`);
    if (!safe(id) || seen.has(id)) continue;
    seen.add(id);out.records.push({id,time,content:r.content,...(Number.isFinite(r.editedAt)?{editedAt:r.editedAt}:{})});
  }
  out.records.sort((a,b)=>b.time-a.time);
  return out;
}

// 读取容忍旧记录。写回前先核对原始行数，避免把显示时过滤掉的损坏或重复记录永久丢弃。
function importContact(k,v,local=false) {
  if (!safe(k) || k.length>512 || !object(v)) throw Error(local?'客户资料格式异常，已停止写入':'导入包含无效客户');
  const clean=contact(v);
  if (Object.hasOwn(v,'records') && (!Array.isArray(v.records) || clean.records.length!==v.records.length))
    throw Error(local?'客户资料中有无效或重复的跟进记录，已停止写入':'导入包含无效或重复的跟进记录，请核对资料包');
  return clean;
}

// 客户跟进防丢：合并不覆盖（不同的字段写进备注），被合并 / 删除的原资料进回收站
const CRM_TRASH = 'bt:crm:trash';
const fieldNames = {name:'资料姓名',phone:'电话',job:'职业',platformId:'平台 ID',email:'邮箱',notes:'备注',timezone:'时区',city:'城市'};
function absorbContact(all, into, key, incoming) {
  const out = Object.hasOwn(all, into) ? importContact(into, all[into], true) : contact({});
  const add = importContact(key, incoming, true), label = add.name || add.siteLabel || key, extra = [];
  for (const k of fields) {
    if (!add[k].trim()) continue;
    if (!out[k].trim()) { out[k] = add[k]; continue; }
    if (k !== 'siteLabel' && add[k].trim() !== out[k].trim()) extra.push((fieldNames[k] || k) + '：' + add[k].trim());
  }
  if (extra.length) out.notes = (out.notes.trim() ? out.notes.replace(/\s+$/, '') + '\n\n' : '') + '【合并自 ' + label + '】\n' + extra.join('\n');
  return mergeRecords(out,add);
}
// 资料包、客户合并和回收站恢复都先预留双方原编号，同号的不同版本另存，重复导入时复用已有版本。
function mergeRecords(out,add) {
  const records = new Map(out.records.map(r => [r.id, r]));
  const reserved = new Set(add.records.map(r => r.id));
  for (const r of add.records) {
    let id = r.id, suffix = 0;
    while (records.has(id) || (id !== r.id && reserved.has(id))) {
      const prior = records.get(id);
      if (prior && prior.time === r.time && prior.content === r.content) break;
      id = r.id + ':copy:' + (++suffix);
      if (!safe(id)) throw Error('跟进记录编号过长，无法无损合并');
    }
    if (!records.has(id)) {
      const saved = {...r, id};
      records.set(id, saved);
      out.records.push(saved);
    }
  }
  out.records.sort((a, b) => b.time - a.time);
  return out;
}
function readContacts(state) {
  const value = state[CRM];
  if (value === undefined) return {};
  if (!object(value)) throw Error('现有客户资料格式异常，已停止写入，请先导出备份');
  return copy(value);
}
function readTrash(state) {
  const list=state[CRM_TRASH];
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw Error('客户回收站格式异常，已停止写入，请先导出备份');
  return list;
}
function pushTrash(list, entry) {
  return [entry, ...list].slice(0, 200);
}
function mergeContact(out, add) {
  for (const k of fields) if (!out[k]) out[k] = add[k];
  return mergeRecords(out,add);
}
function applyContactDelta(current, base, next, key) {
  const normalize = key === undefined ? contact : row => importContact(key,row,true);
  const out = normalize(current), old = normalize(base), value = normalize(next);
  for (const k of fields) if (old[k] !== value[k]) {
    if (k !== 'siteLabel' && out[k] !== old[k] && out[k] !== value[k]) throw Error('其他页面已修改同一字段，请保留草稿并重新载入资料后合并');
    out[k] = value[k];
  }
  const before = new Map(old.records.map(r=>[r.id,r]));
  const after = new Map(value.records.map(r=>[r.id,r]));
  const live = new Map(out.records.map(r=>[r.id,r]));
  for (const [id, record] of before) {
    if (equal(record,after.get(id))) continue;
    if (live.has(id) && !equal(live.get(id),record) && !equal(live.get(id),after.get(id))) throw Error('这条记录已在其他页面更新，请保留草稿并重新载入');
    if (!live.has(id) && after.has(id)) throw Error('这条记录已被其他页面删除，请重新载入');
    if (after.has(id)) live.set(id,after.get(id));else live.delete(id);
  }
  for (const [id,record] of after) if (!before.has(id)) {
    if (live.has(id) && !equal(live.get(id),record)) throw Error('记录编号冲突，请重新添加');
    live.set(id,record);
  }
  out.records=[...live.values()].sort((a,b)=>b.time-a.time);return out;
}
function mergeById(live, base, next) {
  const list = v => v === undefined ? [] : v;
  const ok = v => v === undefined || (Array.isArray(v) && v.every(r => object(r) && r.id != null));
  if (!ok(live) || !ok(base) || !ok(next)) return { done: false };
  const before = new Map(list(base).map(r => [r.id, r])), after = new Map(list(next).map(r => [r.id, r]));
  const out = new Map(list(live).map(r => [r.id, r]));
  for (const id of before.keys()) if (!after.has(id)) out.delete(id);
  for (const [id, r] of after) if (!equal(r, before.get(id)) || !out.has(id) && !before.has(id)) out.set(id, r);
  const order = [...list(next).map(r => r.id).filter(id => out.has(id)), ...[...out.keys()].filter(id => !after.has(id))];
  return { done: true, value: order.map(id => copy(out.get(id))) };
}
function patchSettings(current, base, next) {
  const out = object(current) ? copy(current) : {};
  for (const k of new Set([...Object.keys(base||{}),...Object.keys(next||{})])) {
    if (!safe(k)) throw Error('无效设置字段');
    if (equal(base?.[k],next?.[k])) continue;
    if (object(base?.[k]) && object(next?.[k])) {out[k]=patchSettings(out[k],base[k],next[k]);continue;}
    if (!equal(out[k],base?.[k]) && !equal(out[k],next?.[k])) {const m=mergeById(out[k],base?.[k],next?.[k]);if(m.done){out[k]=m.value;continue;}}
    if (next?.[k] === undefined) delete out[k];else out[k]=copy(next[k]);
  }
  return out;
}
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
function create(area) {
  let tail=Promise.resolve(), pending=0;
  // 注入时不同页面各有一条写入队列，只有宿主能在提交前核对整表是否仍是读取时的版本。
  // 兼容扩展由单个后台串行写入。资料包的暂存操作复用外层快照，不能再次读盘。
  async function readCrm(storage, keys) {
    const host=globalThis.__btRuntime?.host;
    if (host && storage===area) {
      const reply=await host('storage.get',{all:keys===null,keys:keys===null?[]:[].concat(keys),withCrmRevision:true});
      if (!object(reply)) throw Error('未能读取客户资料');
      if (Object.hasOwn(reply,'crmRevision')) {
        const {snapshot,crmRevision}=reply;
        if (!object(snapshot) || typeof crmRevision!=='string' || !crmRevision) throw Error('客户资料版本无效');
        // 撤销点和多余设置随恢复内容一并提交，不能在等待回执后删除其他页面刚新建的条目。
        return {state:snapshot,crmRevision,save:(items,remove)=>host('storage.set',{items,crmRevision,remove})};
      }
      // 旧版宿主直接返回条目。
      return {state:reply,save:saveLegacy};
    }
    return {state:await storage.get(keys),save:saveLegacy};
    async function saveLegacy(items,remove) {
      await storage.set(items);
      // 兼容扩展只有分开的写入和删除接口。先恢复内容，清理失败时撤销点仍可重试。
      if (remove?.length) await storage.remove(remove);
    }
  }
  async function execute(m, origin, storage=area) {
    if (!object(m) || JSON.stringify(m).length > 50*1024*1024) throw Error('保存内容无效或过大');
    if (m.op === 'crm-wa-alias') {
      const {lid,phone}=m, key='bt:wa-lid-alias';
      if (origin!=='https://web.whatsapp.com' || typeof lid!=='string' || typeof phone!=='string' ||
          !/^\d{5,40}@lid$/.test(lid) || !/^\d{5,40}@c\.us$/.test(phone)) throw Error('联系人编号无效');
      // 多个页面的队列互相独立。只有版本确实变化才能基于新快照重试，已有绑定绝不改写。
      let snapshot=await readCrm(storage,key);
      for (let retry=0;;retry++) {
        const aliases=snapshot.state[key];
        if (aliases!==undefined && !object(aliases)) throw Error('联系人编号表损坏');
        if (aliases && Object.hasOwn(aliases,lid)) {
          if (aliases[lid]!==phone) throw Error('联系人编号冲突');
          return {};
        }
        try { await snapshot.save({[key]:{...aliases,[lid]:phone}}); return {}; }
        catch (error) {
          if (!snapshot.crmRevision || retry>=3) throw error;
          const fresh=await readCrm(storage,key);
          if (!fresh.crmRevision || fresh.crmRevision===snapshot.crmRevision) throw error;
          snapshot=fresh;
        }
      }
    }
    // R48：指挥舱把别的浏览器里的客户跟进同步过来。按客户逐个写：这个客户在这期间被页面改过（和指挥舱读到的不一样）就先跳过，下一轮再合
    if (m.op === 'crm-sync') {
      if (!object(m.base) || !object(m.next)) throw Error('同步格式错误');
      const {state,save}=await readCrm(storage,CRM);
      const all=readContacts(state), skipped=[];
      for (const k of Object.keys(m.next)) {
        if (!safe(k) || k.length > 512) throw Error('客户编号无效，已停止同步');
        const live=Object.hasOwn(all,k)?importContact(k,all[k],true):null, base=m.base[k]==null?null:importContact(k,m.base[k],true);
        if (!equal(live,base)) { skipped.push(k); continue; }
        if (m.next[k] === null) delete all[k]; else all[k]=importContact(k,m.next[k],true);
      }
      await save({[CRM]:all});return {value:all,skipped};
    }
    if (m.op === 'crm-merge' || m.op === 'crm-trash' || m.op === 'crm-restore') {
      const {state,save}=await readCrm(storage,[CRM, CRM_TRASH]);
      const all=readContacts(state), trash=readTrash(state);
      if (m.op === 'crm-trash') return {value:all,trash};
      if (!safe(m.into) || m.into.length > 512) throw Error('客户编号无效');
      const update={[CRM]:all};
      if (m.op === 'crm-merge') {
        if (!safe(m.from) || m.from === m.into) throw Error('客户编号无效');
        if (!Object.hasOwn(all,m.from)) throw Error('旧记录已不在，可能已经合并过了');
        if (!equal(contact(all[m.from]),contact(m.fromBase))) throw Error('旧记录刚被其他页面修改，请重新打开再合并');
        const source=all[m.from];
        update[CRM_TRASH]=pushTrash(trash,{key:m.from,value:source,at:Date.now(),reason:'merged',into:m.into});
        all[m.into]=absorbContact(all,m.into,m.from,source);
        delete all[m.from];
      } else {
        const index=trash.findIndex(e=>object(e)&&e.key===m.key&&e.at===m.at);
        if (index < 0) throw Error('回收站里没有这份记录了');
        const entry=trash[index];
        all[m.into]=absorbContact(all,m.into,entry.key,entry.value);
        update[CRM_TRASH]=trash.filter((_,i)=>i!==index);
      }
      await save(update);return {value:all,contact:all[m.into]};
    }
    if (m.op === 'crm-backup') {
      const {state,crmRevision}=await readCrm(storage,CRM);
      return {value:readContacts(state),crmRevision};
    }
    if (m.op === 'crm-delta' || m.op === 'crm-delete' || m.op === 'crm-import') {
      const update={};
      const {state,save,crmRevision}=await readCrm(storage,m.op==='crm-delete'?[CRM,CRM_TRASH]:CRM);
      const all=readContacts(state);
      if (m.op === 'crm-delta') {
        if (!safe(m.key) || m.key.length > 512 || !object(m.base) || !object(m.next)) throw Error('客户资料格式错误');
        if (!Object.hasOwn(all,m.key) && !equal(contact(m.base),contact({}))) throw Error('客户资料已被删除，请先保留草稿');
        const current=Object.hasOwn(all,m.key)?all[m.key]:{};
        all[m.key]=applyContactDelta(current,m.base,m.next,m.key);
      } else if (m.op === 'crm-delete') {
        if (!safe(m.key)) throw Error('客户编号无效');
        if (Object.hasOwn(all,m.key) && !equal(importContact(m.key,all[m.key],true),contact(m.base))) throw Error('客户资料已更新，请重新确认删除');
        // Keep the latest deleted contact available for recovery, without removing other contacts.
        if (Object.hasOwn(all,m.key)) { const entry={key:m.key,value:all[m.key],at:Date.now()}; update['bt:crm:last-deleted']=entry; update[CRM_TRASH]=pushTrash(readTrash(state),{...entry,reason:'deleted'}); }
        delete all[m.key];
      } else {
        if (!object(m.data) || !['merge','replace'].includes(m.mode)) throw Error('导入格式错误');
        if (m.mode === 'replace') {
          // 面板下载备份与提交替换是两个请求，不能覆盖备份之后新保存的跟进。
          // 资料包在同一快照内暂存撤销点和替换内容，由外层一次提交。
          if (storage===area && !equal(m.backup,crmRevision ?? all))
            throw Error('客户资料在备份后已变化，请重新核对后导入');
          update['bt:crm:before-replace']={data:state[CRM]||{},at:Date.now()};
          for (const k of Object.keys(all)) delete all[k];
        }
        for (const [k,v] of Object.entries(m.data)) {
          const clean=importContact(k,v);
          all[k]=m.mode==='merge' && Object.hasOwn(all,k)?mergeContact(importContact(k,all[k],true),clean):clean;
        }
      }
      update[CRM]=all; await save(update);return {value:all,contact:m.key?all[m.key]:undefined};
    }
    if(['bubble-read','bubble-save','bubble-seed'].includes(m.op)){
      if(!safe(m.key)||m.op!=='bubble-read'&&(typeof m.text!=='string'||m.text.length>200000))throw Error('气泡记录无效');
      const ek='bt:cache:epoch:'+origin;
      if((Number((await storage.get(ek))[ek])||0)!==m.epoch)return {};
      if(m.op==='bubble-read')return {text:await bubbleHistory(origin,'read',m.key)};
      if(m.op==='bubble-seed'&&await bubbleHistory(origin,'read',m.key))return {};
      await bubbleHistory(origin,'save',m.key,m.text);return {};
    }
    if(m.op==='cache-clear'&&typeof indexedDB!=='undefined')await bubbleHistory(origin,'clear');
    if (m.op === 'cache-merge' || m.op === 'cache-clear') {
      const key='gm:translate:chat-tr-bubble-cache:'+origin, epochKey='bt:cache:epoch:'+origin;
      const state=await storage.get([key,epochKey]), epoch=Number(state[epochKey])||0;
      if (m.op==='cache-clear') {await storage.set({[key]:{},[epochKey]:epoch+1});return {value:{},epoch:epoch+1};}
      if (m.epoch!==epoch) return {value:state[key]||{},epoch,stale:true};
      if (!object(m.entries)) throw Error('缓存格式错误');
      const all=object(state[key])?copy(state[key]):{};
      for (const [k,v] of Object.entries(m.entries)) {
        if (!safe(k) || !object(v) || typeof v.text!=='string' || v.text.length>200000 || !Number.isFinite(v.t)) throw Error('缓存条目无效');
        if (!Object.hasOwn(all,k) || (!m.preferExisting && (Number(all[k].t)||0)<=v.t)) all[k]=v;
      }
      const keys=Object.keys(all).sort((a,b)=>(Number(all[b].t)||0)-(Number(all[a].t)||0));
      for (const k of keys.slice(800)) delete all[k];
      await storage.set({[key]:all});return {value:all,epoch};
    }
    if (m.op === 'settings') {
      const key='gm:translate:chat-tr-all-v3:'+origin,state=await storage.get(key);
      if (!object(m.base) || !object(m.next)) throw Error('设置格式错误');
      const value=patchSettings(state[key],m.base,m.next);await storage.set({[key]:value});return {value};
    }
    // Data page import: replace whole translation-settings objects for the given sites.
    if (m.op === 'settings-replace') {
      if (!object(m.sites)) throw Error('设置格式错误');
      const out={};
      for (const [site,v] of Object.entries(m.sites)) {
        if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(site) || !object(v)) throw Error('设置包含无效站点');
        out['gm:translate:chat-tr-all-v3:'+site]=copy(v);
      }
      await storage.set(out);return {sites:Object.keys(m.sites)};
    }
    if (m.op==='theme' && ['dark','light','auto'].includes(m.value)) {await storage.set({'gm:crm:wa-crm-theme':m.value});return {value:m.value};}
    throw Error('未知保存操作');
  }
  function enqueue(run) {
    if (pending>=128) return Promise.reject(Error('保存队列繁忙，请稍后重试'));
    pending++;
    const work=tail.then(run);tail=work.catch(()=>{});
    return work.finally(()=>{pending--;});
  }
  // 一次读取的快照同时用于合并、撤销和回填本机设置。所有校验成功后只提交一次。
  async function applyPack(prepare) {
    const {state:all,save}=await readCrm(area,null),changes={},remove=[];
    const pendingArea={
      get:key=>({[key]:all[key]}),
      set:items=>Object.assign(changes,items)
    };
    const stage=request=>execute(request,'beyond-data-page',pendingArea);
    const result=await prepare({all,changes,remove,stage,importContact});
    // 空列表也需传递，宿主据此校验整包版本，包含翻译设置在内。
    await save(changes,remove);
    return result;
  }
  return {
    request:(m,origin)=>enqueue(()=>execute(m,origin)),
    applyPack:prepare=>enqueue(()=>applyPack(prepare))
  };
}
globalThis.BTStorage={create,contact,applyContactDelta,patchSettings};
})();
