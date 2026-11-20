'use strict';

const { randomUUID } = require('node:crypto');
const ownKey = key => typeof key === 'string' && /^(chrome|ads|bit):.+/.test(key);
function restoreUrl(value) {
  if (typeof value !== 'string' || value.length > 16000) return '';
  try {
    const u = new URL(value);
    if (u.username || u.password) return '';
    return ['https:', 'http:', 'file:', 'chrome:', 'chrome-extension:', 'edge:'].includes(u.protocol) || u.href === 'about:blank' ? value : '';
  } catch { return ''; }
}
function cleanIcon(icon) {
  if (!icon) return null;
  const bg = /^#[a-f\d]{6}$/i.test(icon.bg || '') ? icon.bg : '';
  const text = Array.from(String(icon.text || '')).slice(0, 2).join('');
  const img = typeof icon.img === 'string' && icon.img.length < 120000 && /^data:image\/png;base64,[A-Za-z\d+/=]+$/.test(icon.img) ? icon.img : '';
  if ((icon.img && !img) || !(bg || text || img)) throw Error('图标无效，请重新选择。');
  return { bg, text, img };
}
function siteIcon(value) {
  return typeof value === 'string' && value.length < 90000 && /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)[;,]/i.test(value) ? value : '';
}
function cleanGroups(value) {
  const out = {};
  for (const [key, rows] of Object.entries(value || {})) {
    if (!ownKey(key) || !Array.isArray(rows)) continue;
    const pins = [], seen = new Set();
    for (const row of rows) {
      if (!row || !/^[\da-f-]{36}$/i.test(row.id) || seen.has(row.id) || !restoreUrl(row.url)) continue;
      let icon = null;
      try { icon = cleanIcon(row.icon); } catch {}
      pins.push({id:row.id, url:row.url, title:String(row.title || '').slice(0,256),
        siteIcon:siteIcon(row.siteIcon), name:String(row.name || '').trim().slice(0,80), icon, lastUrl:restoreUrl(row.lastUrl),
        target:typeof row.target === 'string' ? row.target.slice(0,128) : ''});
      seen.add(row.id);
    }
    if (pins.length) out[key] = pins;
  }
  return out;
}
function makePin(page) {
  const url = restoreUrl(page.url);
  if (!url) throw Error('当前地址不能作为固定页保存。');
  return {id:randomUUID(), url, title:page.title || page.url, name:'', icon:null, siteIcon:siteIcon(page.icon), lastUrl:url, target:page.id};
}
// Existing target IDs win. After a browser restart, each restored page may
// satisfy one pin only, including when two tabs have the same URL.
function compose(pins, pages, persist, bound = new Set()) {
  if (!pins?.length) return pages;
  const claimed = new Set(), targets = new Map();
  for (const pin of pins) {
    const live = pages.find(p => p.id === pin.target && !claimed.has(p.id));
    if (live) { claimed.add(live.id); targets.set(pin.id,live); }
  }
  let dirty = false;
  const fixed = pins.map(pin => {
    let p = targets.get(pin.id);
    if (!p && !bound.has(pin.id)) {
      const url = pin.lastUrl || pin.url;
      const matches = pages.filter(x => !claimed.has(x.id) && x.url === url);
      // Identical URLs can belong to distinct conversations. Keep ambiguous
      // pins available to open explicitly instead of relabeling a different tab.
      if (matches.length === 1 && pins.filter(x=>!targets.has(x.id) && (x.lastUrl || x.url)===url).length===1) p=matches[0];
    }
    if (p) {
      claimed.add(p.id); bound.add(pin.id);
      const url = restoreUrl(p.url) || pin.lastUrl;
      const favicon=siteIcon(p.icon);
      if (favicon && favicon!==pin.siteIcon) { pin.siteIcon=favicon; dirty=true; }
      if (pin.target !== p.id || pin.lastUrl !== url) { pin.target=p.id; pin.lastUrl=url; dirty=true; }
    }
    return {id:p?.id || null, pinId:pin.id, title:pin.name || p?.title || pin.title, name:pin.name,
      url:p?.url || pin.url, icon:p?.icon || pin.siteIcon || '', customIcon:pin.icon};
  });
  if (dirty) persist();
  return fixed.concat(pages.filter(p=>!claimed.has(p.id)));
}
function edit(pins, action, request, pages) {
  if (action === 'pin') {
    const page = pages.find(x=>x.id===request.target);
    if (!page) throw Error('标签页已经关闭。');
    if (pins.some(p=>p.target===page.id)) return pins;
    return [...pins,makePin(page)];
  }
  const index = pins.findIndex(p=>p.id===request.pinId);
  if (index < 0) throw Error('这个标签页已取消固定。');
  if (action === 'movePin') {
    const anchor = pins.find(pin => pin.id === request.anchor);
    if (!anchor) throw Error('目标标签已取消固定。');
    if (anchor.id === request.pinId) return pins;
    const ordered = pins.filter(pin => pin.id !== request.pinId);
    const place = ordered.indexOf(anchor) + (request.after === true ? 1 : 0);
    ordered.splice(place, 0, pins[index]);
    return ordered;
  }
  if (action === 'unpin') return pins.filter((_,i)=>i!==index);
  const next = {...pins[index]};
  if (action === 'pinName') next.name = String(request.value || '').trim().slice(0,80);
  else if (action === 'pinIcon') next.icon = cleanIcon(request.value);
  else throw Error('未知标签操作。');
  return pins.map((pin,i)=>i===index?next:pin);
}
module.exports = { cleanGroups, cleanIcon, compose, edit };
