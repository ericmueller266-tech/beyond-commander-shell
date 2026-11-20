/* Resolves only observable WhatsApp thread identifiers; display names are never keys here.
   WhatsApp is moving chats from phone ids (@c.us) to private ids (@lid). One chat can show both kinds
   (older messages with the phone id, newer ones with the lid). That is still one customer: the phone id
   wins and the lid is reported as an alias so later views that only show the lid map to the same key. */
(() => {
'use strict';
const ID = /^(?:true|false)_([0-9][0-9-]{4,39})@(c\.us|s\.whatsapp\.net|lid|g\.us)_/;
function parse(messageIds) {
  const out = { cus: new Set(), lid: new Set(), grp: new Set() };
  for (const raw of messageIds) {
    const m = String(raw).match(ID);
    if (!m) continue;
    if (m[2] === 'lid') out.lid.add(m[1] + '@lid');
    else if (m[2] === 'g.us') out.grp.add(m[1] + '@g.us');
    else out.cus.add(m[1] + '@c.us');
  }
  return out;
}
function fromEvidence(messageIds, headerLinks, aliases) {
  const { cus, lid, grp } = parse(messageIds);
  const map = aliases && typeof aliases === 'object' ? aliases : {};
  if (grp.size) return grp.size === 1 && !cus.size && !lid.size ? 'wa:' + [...grp][0] : '';
  if (cus.size > 1 || lid.size > 1) return '';
  if (cus.size === 1) {
    const phone = [...cus][0];
    if (lid.size === 1 && map[[...lid][0]] && map[[...lid][0]] !== phone) return '';
    return 'wa:' + phone;
  }
  if (lid.size === 1) { const l = [...lid][0]; return 'wa:' + (typeof map[l] === 'string' && /@c\.us$/.test(map[l]) ? map[l] : l); }
  const phones = new Set();
  for (const link of headerLinks || []) {
    try { const u = new URL(link); if (u.protocol === 'https:' && u.hostname === 'wa.me' && /^\/[0-9]{6,16}\/?$/.test(u.pathname)) phones.add(u.pathname.replaceAll('/', '') + '@c.us'); } catch {}
  }
  return phones.size === 1 ? 'wa:' + phones.values().next().value : '';
}
// [lid, phone] when a chat shows exactly one of each.
function aliasFrom(messageIds) {
  const { cus, lid, grp } = parse(messageIds);
  return !grp.size && cus.size === 1 && lid.size === 1 ? [[...lid][0], [...cus][0]] : null;
}
// Shape of what was seen, for the "copy diagnostics" button: digits are masked.
function describe(messageIds) {
  const shapes = new Map();
  for (const raw of messageIds) {
    const s = String(raw).replace(/[A-F0-9]{12,}/gi, h => '<hex' + h.length + '>').replace(/[0-9]+/g, d => '#' + d.length).slice(0, 80);
    shapes.set(s, (shapes.get(s) || 0) + 1);
  }
  return [...shapes].slice(0, 12).map(([s, n]) => n + '× ' + s);
}
globalThis.BTContactKey = { fromEvidence, aliasFrom, describe };
})();
