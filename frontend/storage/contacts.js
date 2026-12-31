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
