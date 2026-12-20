const fs = require('node:fs');
const path = require('node:path');

// 客户跟进防丢：
// 1. WhatsApp 同一个客户换了编号（隐私编号 @lid ⇄ 手机号）：知道是同一个人后，旧编号下的记录自动并到现在的编号下。
// 2. 改了聊天名称 / Messenger 换成加密聊天（编号变了）/ 按名称建的档：发现同网站有同名旧记录时提示合并（要确认）。
// 3. 「找回记录」：同网站的其他客户、已删除和已合并的记录都能找回来，合并到当前客户。
// 合并不丢东西：当前已有的字段保留，旧资料里不一样的写进备注；跟进记录全部保留；被合并 / 删除的原资料进回收站（最多 200 份）。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  // Upgrade an already patched store before matching the current templates.
  if (path.basename(file) === 'bt-store.js') {
    s = s.replace('await storage.set({[CRM_TRASH]: [entry, ...list].slice(0, 200)});', 'return [entry, ...list].slice(0, 200);')
      .replace('        await pushTrash(storage,{key:m.from', '        update[CRM_TRASH]=await pushTrash(storage,{key:m.from')
      .replace("        if (Object.hasOwn(all,m.key)) await pushTrash(storage,{key:m.key,value:all[m.key],at:Date.now(),reason:'deleted'});\n", '');
  }
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/crm-no-loss.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const STORE_HELPERS = `
// 客户跟进防丢：合并不覆盖（不同的字段写进备注），被合并 / 删除的原资料进回收站
const CRM_TRASH = 'bt:crm:trash';
const fieldNames = {name:'资料姓名',phone:'电话',job:'职业',platformId:'平台 ID',email:'邮箱',notes:'备注',timezone:'时区',city:'城市'};
function absorbContact(current, incoming, label) {
  const out = contact(current), add = contact(incoming), extra = [];
  for (const k of fields) {
    if (!add[k].trim()) continue;
    if (!out[k].trim()) { out[k] = add[k]; continue; }
    if (k !== 'siteLabel' && add[k].trim() !== out[k].trim()) extra.push((fieldNames[k] || k) + '：' + add[k].trim());
  }
  if (extra.length) out.notes = (out.notes.trim() ? out.notes.replace(/\\s+$/, '') + '\\n\\n' : '') + '【合并自 ' + label + '】\\n' + extra.join('\\n');
  const ids = new Set(out.records.map(r => r.id));
  out.records.push(...add.records.filter(r => !ids.has(r.id)));
  out.records.sort((a, b) => b.time - a.time);
  return out;
}
async function pushTrash(storage, entry) {
  const state = await storage.get(CRM_TRASH), list = Array.isArray(state[CRM_TRASH]) ? state[CRM_TRASH] : [];
  return [entry, ...list].slice(0, 200);
}
const contactLabel = (key, value) => { const c = contact(value); return c.name || c.siteLabel || key; };
`;

const STORE_OPS = `    if (m.op === 'crm-merge' || m.op === 'crm-trash' || m.op === 'crm-restore') {
      const state=await storage.get([CRM, CRM_TRASH]);if(state[CRM]!=null&&!object(state[CRM]))throw Error('现有客户资料格式异常，已停止写入，请先导出备份');
      const all=object(state[CRM])?copy(state[CRM]):{}, trash=Array.isArray(state[CRM_TRASH])?state[CRM_TRASH]:[];
      if (m.op === 'crm-trash') return {value:all,trash};
      if (!safe(m.into) || m.into.length > 512) throw Error('客户编号无效');
      const update={[CRM]:all};
      if (m.op === 'crm-merge') {
        if (!safe(m.from) || m.from === m.into) throw Error('客户编号无效');
        if (!Object.hasOwn(all,m.from)) throw Error('旧记录已不在，可能已经合并过了');
        if (!equal(contact(all[m.from]),contact(m.fromBase))) throw Error('旧记录刚被其他页面修改，请重新打开再合并');
        const source=all[m.from];
        update[CRM_TRASH]=await pushTrash(storage,{key:m.from,value:source,at:Date.now(),reason:'merged',into:m.into});
        all[m.into]=absorbContact(all[m.into],source,contactLabel(m.from,source));
        delete all[m.from];
      } else {
        const index=trash.findIndex(e=>object(e)&&e.key===m.key&&e.at===m.at);
        if (index < 0) throw Error('回收站里没有这份记录了');
        const entry=trash[index];
        all[m.into]=absorbContact(all[m.into],entry.value,contactLabel(entry.key,entry.value));
        update[CRM_TRASH]=trash.filter((_,i)=>i!==index);
      }
      await storage.set(update);return {value:all,contact:all[m.into]};
    }
`;

const CLIENT_HELPERS = `
    // 客户跟进防丢：合并（不覆盖，原资料进回收站）、回收站
    async function crmMerge(from, into) {
        try {const r=await __btWrite({op:'crm-merge',from,into,fromBase:normalizeContact(loadAll()[from])});__store[__k(KEY)]=r.value;sessions.delete(from);sessions.delete(into);return true;}
        catch(e){btLog('客户资料','合并未完成：'+e.message);setStatus('合并未完成：'+e.message);return false;}
    }
    // 同名但不是同一个人：点过“不是同一个人”就不再提示
    const CRM_NOT_SAME = 'bt:crm-not-same';
    let crmNotSame = {};
    chrome.storage.local.get(CRM_NOT_SAME).then(r => { if (r[CRM_NOT_SAME] && typeof r[CRM_NOT_SAME] === 'object') crmNotSame = { ...r[CRM_NOT_SAME], ...crmNotSame }; }).catch(() => {});
    const crmSitePrefix = key => String(key).split(':')[0] + ':';
    const crmNorm = v => str(v).normalize('NFKC').replace(/\\s+/g, ' ').trim().toLowerCase();
    function crmSessionBusy(key) { const o = sessions.get(key); return !!(o && (o.dirty || o.saving || o.newRecord || Object.keys(o.editing).length)); }
    function crmPreview(c) { const r = c.records[0]; return r ? formatTime(r.time) + ' · ' + (r.content.length > 40 ? r.content.slice(0, 40) + '…' : r.content) : '没有跟进记录'; }
    async function showRecover(into) {
        const { overlay, box } = openOverlay('crm-recover', 540);
        make('h3', '找回记录', box).className = 'crm-dialog-title';
        make('div', '改了聊天名称、换了号码或编号（比如 Messenger 换成加密聊天）后，旧记录还在这里。合并到当前客户：当前已有的内容不变，旧资料里不一样的写进备注，跟进记录全部保留。', box).className = 'crm-small';
        const search = make('input', null, box); search.placeholder = '搜索名称、备注或跟进内容'; search.className = 'crm-recover-search';
        const list = make('div', null, box); list.className = 'crm-list';
        let trash = [];
        try { const r = await __btWrite({op:'crm-trash'}); __store[__k(KEY)] = r.value; trash = Array.isArray(r.trash) ? r.trash : []; } catch (e) { btLog('客户资料', '回收站读取失败：' + e.message); }
        const row = (title, meta, preview, action, fn) => {
            const item = make('div', null, list); item.className = 'crm-list-item';
            const info = make('div', null, item); info.className = 'crm-li-info';
            make('div', title.length > 34 ? title.slice(0, 34) + '…' : title, info).className = 'crm-li-name';
            make('div', meta + ' · ' + preview, info).className = 'crm-li-meta';
            const b = make('button', action, item); b.type = 'button'; b.className = 'crm-btn small secondary';
            b.onclick = async () => { b.disabled = true; try { if (await fn()) { overlay.remove(); refresh(); } } finally { b.disabled = false; } };
        };
        const text = c => crmNorm([c.name, c.siteLabel, c.notes, c.phone, ...c.records.map(r => r.content)].join(' '));
        const paint = () => {
            list.textContent = '';
            const q = crmNorm(search.value), all = loadAll(), prefix = crmSitePrefix(into), here = crmShownName(into, getCurrentLabel());
            const others = Object.keys(all).filter(k => k !== into && k.startsWith(prefix) && isObj(all[k]))
                .map(key => ({ key, c: normalizeContact(all[key]) })).filter(x => !q || text(x.c).includes(q))
                .sort((a, b) => lastActivity(b.c) - lastActivity(a.c));
            const gone = trash.filter(e => isObj(e) && typeof e.key === 'string' && e.key.startsWith(prefix))
                .map(e => ({ e, c: normalizeContact(e.value) })).filter(x => !q || text(x.c).includes(q));
            make('div', '同一网站的其他客户（' + others.length + '）', list).className = 'crm-recover-head';
            for (const { key, c } of others.slice(0, 80)) row(crmListName(key, c), c.records.length + ' 条跟进', crmPreview(c), '合并到当前', async () => {
                if (!confirm('把 “' + crmListName(key, c) + '” 合并到当前客户 “' + here + '”？\\n当前已有的内容不变；原资料会放进回收站，随时可以再找回。')) return false;
                return crmMerge(key, into);
            });
            make('div', '已删除 / 已合并（' + gone.length + '）', list).className = 'crm-recover-head';
            for (const { e, c } of gone.slice(0, 80)) row(crmListName(e.key, c), (e.reason === 'merged' ? '已合并' : '已删除') + ' ' + formatTime(e.at) + ' · ' + c.records.length + ' 条跟进', crmPreview(c), '恢复到当前', async () => {
                if (!confirm('把 “' + crmListName(e.key, c) + '” 恢复并合并到当前客户 “' + here + '”？')) return false;
                try { const r = await __btWrite({op:'crm-restore',key:e.key,at:e.at,into}); __store[__k(KEY)] = r.value; sessions.delete(into); return true; }
                catch (err) { alert('恢复未完成：' + err.message); return false; }
            });
            if (!others.length && !gone.length) make('div', q ? '没有找到' : '没有可以找回的记录', list).className = 'crm-empty';
        };
        search.addEventListener('input', paint);
        paint();
        const closeBtn = make('button', '关闭', box); closeBtn.type = 'button'; closeBtn.className = 'crm-btn secondary crm-block';
        closeBtn.onclick = () => overlay.remove();
    }
`;

const AUTO_MERGE = `        currentChat = displayName;
        // WhatsApp 同一个客户的旧编号（隐私编号 @lid）：已经知道对应这个手机号，旧记录自动并过来
        if (CRM_SITE==='wa' && /^wa:[0-9][0-9-]*@c\\.us$/.test(displayName) && !crmSessionBusy(displayName)) {
            const phone=displayName.slice(3), all=loadAll();
            const olds=Object.keys(waAliases).filter(l=>waAliases[l]===phone&&isObj(all['wa:'+l])&&!crmSessionBusy('wa:'+l));
            let merged=0;
            for (const l of olds) {
                if (version!==refreshVersion) return;
                if (crmSessionBusy(displayName)) break;
                if (waAliases[l]!==phone || crmSessionBusy('wa:'+l)) continue;
                if (await crmMerge('wa:'+l, displayName)) merged++;
            }
            if (version!==refreshVersion) return;
            if (merged) btLog('客户资料','同一客户换了编号：自动合并旧记录 '+merged+' 份');
        }
`;

const SUGGEST = `        {
            // 同网站有同名旧记录（改过名、Messenger 换成加密聊天、按名称建的档）：提示合并，要确认
            const live = crmLabelCache.key === displayName ? crmNorm(crmLabelCache.label) : '', all = loadAll(), prefix = crmSitePrefix(displayName);
            const cands = live.length < 2 ? [] : Object.keys(all).filter(k => k !== displayName && k !== displayLabel && k.startsWith(prefix) && isObj(all[k])
                && (k === 'wa:name:' + crmLabelCache.label || crmNorm(all[k].siteLabel) === live || crmNorm(all[k].name) === live)).slice(0, 3);
            for (const k of cands.filter(k => !crmNotSame[displayName + '|' + k])) {
                const c = normalizeContact(all[k]);
                const row = make('div', null, body); row.className = 'crm-same-row';
                const b = make('button', '发现同名旧记录（' + c.records.length + ' 条跟进）· 合并到这里', row); b.type = 'button'; b.className = 'crm-btn small secondary';
                b.title = crmPreview(c);
                b.onclick = async () => { if (!await saveSession(s)) return; if (!confirm('请先核对是不是同一个客户。\\n把旧记录 “' + crmListName(k, c) + '” 合并到当前会话？\\n当前已有的内容不变；原资料会放进回收站，随时可以再找回。')) return; if (await crmMerge(k, s.key)) refresh(); };
                const no = make('button', '不是同一个人', row); no.type = 'button'; no.className = 'crm-btn small secondary';
                no.onclick = () => { crmNotSame = { ...crmNotSame, [displayName + '|' + k]: 1 }; chrome.storage.local.set({ [CRM_NOT_SAME]: crmNotSame }).catch(() => {}); row.remove(); };
            }
        }
`;

const CSS = `.crm-same-row { display: flex; gap: 6px; flex-wrap: wrap; margin: 6px 0; }
        .crm-recover-search { width: 100%; box-sizing: border-box; margin: 8px 0; }
        .crm-recover-head { font-size: 12px; font-weight: 600; opacity: .72; margin: 10px 0 4px; }
`;

module.exports = function crmNoLoss(patch) {
  edit(path.join(patch, 'background/bt-store.js'), [
    ['function mergeContact(current, incoming) {', STORE_HELPERS + 'function mergeContact(current, incoming) {'],
    ["    if (m.op === 'crm-delta' || m.op === 'crm-delete' || m.op === 'crm-import') {", STORE_OPS + "    if (m.op === 'crm-delta' || m.op === 'crm-delete' || m.op === 'crm-import') {"],
    ["        if (Object.hasOwn(all,m.key)) await storage.set({'bt:crm:last-deleted':{key:m.key,value:all[m.key],at:Date.now()}});",
     "        if (Object.hasOwn(all,m.key)) { const entry={key:m.key,value:all[m.key],at:Date.now()}; update['bt:crm:last-deleted']=entry; update[CRM_TRASH]=await pushTrash(storage,{...entry,reason:'deleted'}); }"],
    ["    if (m.op === 'crm-delta' || m.op === 'crm-delete' || m.op === 'crm-import') {", "    if (m.op === 'crm-delta' || m.op === 'crm-delete' || m.op === 'crm-import') {\n      const update={};"],
    ["await storage.set({[CRM]:all});return {value:all,contact:m.key", "update[CRM]=all; await storage.set(update);return {value:all,contact:m.key"],
  ]);
  edit(path.join(patch, 'contentscript/wbx-crm.js'), [
    ['    function lastActivity(c) { return c.records[0]?.time || 0; }', '    function lastActivity(c) { return c.records[0]?.time || 0; }\n' + CLIENT_HELPERS],
    ['        currentChat = displayName;\n', AUTO_MERGE],
    ["        if (crmTitle) crmTitle.textContent = '跟进记录 · ' + (displayLabel.length > 18 ? displayLabel.slice(0, 18) + '…' : displayLabel);\n        crmRetitle(displayName);",
     SUGGEST + "        if (crmTitle) crmTitle.textContent = '跟进记录 · ' + (displayLabel.length > 18 ? displayLabel.slice(0, 18) + '…' : displayLabel);\n        crmRetitle(displayName);"],
    ["        cbtn('导入到当前联系人', () => importContactFile(s, body));", "        cbtn('导入到当前联系人', () => importContactFile(s, body));\n        cbtn('找回记录', async () => { if (await saveSession(s)) showRecover(s.key); });"],
    ['if (!confirm(`确认删除 "${name}" 的所有数据？`)) return;', 'if (!confirm(`确认删除 "${name}" 的所有数据？\\n删除后可以在客户面板的「找回记录」里恢复。`)) return;'],
  ]);
  const crm = path.join(patch, 'contentscript/wbx-crm.js');
  let s = fs.readFileSync(crm, 'utf8');
  if (!s.includes('.crm-recover-search')) {
    const at = s.indexOf('.crm-overlay .crm-list-item {');
    if (at < 0) throw Error('wbx-crm.js styles changed shape; update tools/crm-no-loss.cjs');
    const anchor = s.lastIndexOf('\n', at) + 1;
    s = s.slice(0, anchor) + CSS.replace(/^ {8}/gm, '') + s.slice(anchor);
    fs.writeFileSync(crm, s);
  }
};
