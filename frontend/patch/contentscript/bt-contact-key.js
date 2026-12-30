/* Resolves only observable WhatsApp thread identifiers; display names are never keys here.
   WhatsApp is moving chats from phone ids (@c.us) to private ids (@lid). One chat can show both kinds
   (older messages with the phone id, newer ones with the lid). That is still one customer: the phone id
   wins for that view. Only paired identifiers on the active contact can establish a new persistent alias. */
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
// R-bare：新版 WhatsApp 消息编号里没有号码了。当前聊天的编号：页面世界问 WhatsApp，隔离世界通过同步事件问页面世界；都问不到就读标题里的手机号。
const ASK = 'bt-wa-active-chat-ask', ANSWER = 'bt-wa-active-chat';
// 打包后这里的 globalThis 是补丁自己的私有对象（不往网页里写东西），WhatsApp 的模块加载器要从 window 上拿
function waModule(name) { try { const r = (typeof window !== 'undefined' ? window : globalThis).require; return typeof r === 'function' ? r(name) : null; } catch { return null; } }
function activeFromPage() {
  try {
    const m = waModule('WAWebChatCollection'), coll = m?.ChatCollection || waModule('WAWebCollections')?.Chat;
    const chat = coll?.getActive?.() || null; if (!chat) return '';
    const id = chat.id?._serialized || '', phone = chat.contact?.phoneNumber?._serialized || chat.contact?.phoneNumber || '';
    return [id, typeof phone === 'string' ? phone : ''].filter(Boolean).join('|');
  } catch { return ''; }
}
// 哪份脚本能看到 WhatsApp 自己的模块（网页环境那份），哪份就回答；看不到的那份只问不答
if (location.hostname === 'web.whatsapp.com') {
  document.addEventListener(ASK, () => { const v = activeFromPage(); if (v) document.dispatchEvent(new CustomEvent(ANSWER, { detail: v })); });
}
function activeChat() {
  if (location.hostname !== 'web.whatsapp.com') return '';
  const own = activeFromPage(); if (own) return own;
  let got = '';
  const take = e => { if (!got && typeof e.detail === 'string' && e.detail) got = e.detail; };
  document.addEventListener(ANSWER, take);
  try { document.dispatchEvent(new Event(ASK)); } finally { document.removeEventListener(ANSWER, take); }
  return got;
}
function phoneFromHeader() {
  const main = document.querySelector('#main'); if (!main) return '';
  const texts = [];
  const title = main.querySelector('[data-testid="conversation-info-header-chat-title"]') || main.querySelector('header span[dir="auto"]');
  if (title) texts.push(title.textContent || '');
  const box = main.querySelector('footer [contenteditable="true"][aria-label]');
  const q = /[“"]([^”"]+)[”"]/.exec(box?.getAttribute('aria-label') || ''); if (q) texts.push(q[1]);
  for (const t of texts) {
    const s = t.trim();
    if (/^\+?[0-9][0-9\s().-]{5,24}$/.test(s)) { const d = s.replace(/\D/g, ''); if (d.length >= 7 && d.length <= 15) return d + '@c.us'; }
  }
  return '';
}
// 给解析用的“编号”：把当前聊天编号做成旧格式，原来的规则（手机号优先、私密编号当别名）原样生效
function chatEvidence() {
  const out = [];
  for (const jid of activeChat().split('|')) if (/^[0-9][0-9-]{4,39}@(c\.us|s\.whatsapp\.net|lid|g\.us)$/.test(jid)) out.push('false_' + jid + '_bt');
  if (!out.length) { const p = phoneFromHeader(); if (p) out.push('false_' + p + '_bt'); }
  return out;
}
function withChat(messageIds) {
  const ids = Array.from(messageIds || []);
  return ids.some(x => ID.test(String(x))) ? ids : ids.concat(chatEvidence());
}
function fromEvidence(messageIds, headerLinks, aliases) {
  const { cus, lid, grp } = parse(withChat(messageIds));
  const map = aliases && typeof aliases === 'object' ? aliases : {};
  if (grp.size) return grp.size === 1 && !cus.size && !lid.size ? 'wa:' + [...grp][0] : '';
  if (cus.size > 1 || lid.size > 1) return '';
  if (cus.size === 1) {
    const phone = [...cus][0];
    if (lid.size === 1 && map[[...lid][0]] && map[[...lid][0]] !== phone) return '';
    return 'wa:' + phone;
  }
  if (lid.size === 1) { const l = [...lid][0]; return 'wa:' + (typeof map[l] === 'string' && /@c\.us$/.test(map[l]) ? map[l] : l); }
  const phones = headerPhones(headerLinks);
  return phones.size === 1 ? 'wa:' + phones.values().next().value : '';
}
function headerPhones(headerLinks) {
  const phones = new Set();
  for (const link of headerLinks || []) {
    try { const u = new URL(link); if (u.protocol === 'https:' && u.hostname === 'wa.me' && /^\/[0-9]{6,16}\/?$/.test(u.pathname)) phones.add(u.pathname.replaceAll('/', '') + '@c.us'); } catch {}
  }
  return phones;
}
// Describe only the supplied evidence. A pair in a recycled list is not
// proof that both identifiers belong to the active contact.
function aliasFrom(messageIds) {
  const { cus, lid, grp } = parse(messageIds || []);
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
globalThis.BTContactKey = { fromEvidence, aliasFrom, describe, chatEvidence, headerPhones };
})();
