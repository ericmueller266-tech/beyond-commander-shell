'use strict';
// Beyond 出海工作台：平台入口（常用的排前面）、自己的快捷入口、工具。资料存在这个浏览器的扩展存储里。
const $ = id => document.getElementById(id);
const G = {   // 角标小图（自己画的通用图形）
  chat: ['M5 6h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z'],
  cam: ['M4 8h3l2-2h6l2 2h3v10H4z', 'M12 11a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
  phone: ['M7 4h4l1 4-2 1.5a10 10 0 0 0 4.5 4.5L16 12l4 1v4a2 2 0 0 1-2 2A15 15 0 0 1 5 6a2 2 0 0 1 2-2z'],
  heart: ['M12 19s-7-4.4-7-9.3A3.8 3.8 0 0 1 12 7a3.8 3.8 0 0 1 7 2.7C19 14.6 12 19 12 19z'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  box: ['M4 8l8-4 8 4-8 4z', 'M4 8v8l8 4 8-4V8', 'M12 12v8'],
  shield: ['M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z'],
  x: ['M6 6l12 12M18 6L6 18'],
};
const PLATFORMS = [
  { id: 'wa', name: 'WhatsApp', url: 'https://web.whatsapp.com/', site: 'web.whatsapp.com', t: 'W', m: '#13a35b', m2: '#36d07f', g: 'chat', tags: ['输入翻译', '消息翻译', '客户跟进'] },
  { id: 'ig', name: 'Instagram', url: 'https://www.instagram.com/direct/inbox/', site: 'instagram.com', t: 'IG', m: '#c1357f', m2: '#f3743f', g: 'cam', tags: ['私信翻译'] },
  { id: 'ms', name: 'Messenger', url: 'https://www.messenger.com/', site: 'messenger.com', t: 'M', m: '#1767e8', m2: '#4aa2ff', g: 'chat', tags: ['Facebook 私信翻译'] },
  { id: 'sg', name: 'Signal', url: 'http://127.0.0.1:7790/', site: 'signal.org', t: 'S', m: '#2f63d8', m2: '#5d8cf5', g: 'chat', tags: ['需要 Signal 面板在运行'] },
  { id: 'tn', name: 'TextNow', url: 'https://www.textnow.com/messaging', site: 'textnow.com', t: 'TN', m: '#6d35e0', m2: '#9b6cf5', g: 'phone', tags: ['短信翻译'] },
  { id: 'gv', name: 'Google Voice', url: 'https://voice.google.com/u/0/messages', site: 'voice.google.com', t: 'GV', m: '#1a8a3f', m2: '#3cc06a', g: 'phone', tags: ['短信翻译'] },
  { id: 'sc', name: 'Snapchat', url: 'https://www.snapchat.com/web', site: 'snapchat.com', t: 'SC', m: '#d09a00', m2: '#f5c518', g: 'cam', tags: ['聊天翻译'] },
  { id: 'pof', name: 'Plenty of Fish', url: 'https://www.pof.com/', site: 'pof.com', t: 'P', m: '#dd5726', m2: '#ff8a4c', g: 'heart', tags: ['聊天翻译'] },
];
const TOOLS = [
  { id: 'data', name: '资料与备份', url: chromeUrl('beyond-shell-v2/data.html'), t: '备', g: 'box', desc: '导出 / 导入翻译设置、话术、客户资料' },
];
function chromeUrl(p) { try { return chrome.runtime.getURL(p); } catch { return p; } }

// ---------- 存储（扩展里用 chrome.storage，单独打开测试时退回 localStorage）
const has = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
const store = {
  async get(k, d) { try { if (has) { const r = await chrome.storage.local.get(k); return r[k] ?? d; } const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  async set(k, v) { try { if (has) await chrome.storage.local.set({ [k]: v }); else localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c);
  return n;
}
function svg(paths) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
// 图标：先用网站自己的图标（浏览器按域名去取，和新标签页显示网站图标一样）；取不到（断网、代理拦了）就用字母方块
const favicon = site => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=128`;
function mark(t, m, m2, g, cls = '', site = '') {
  const n = el('span', { class: 'mark ' + cls, 'aria-hidden': 'true' }, el('span', { class: 't', text: t }), el('span', { class: 'k' }, svg(G[g] || G.chat)));
  if (m) n.style.setProperty('--m', m); if (m2) n.style.setProperty('--m2', m2);
  if (site) {
    const img = new Image();
    img.onload = () => { if (img.naturalWidth >= 32) { n.classList.add('app'); n.prepend(el('img', { src: img.src, alt: '' })); } };   // 16 像素的是“没找到”的默认地球图标，不用
    img.src = favicon(site);
  }
  return n;
}
// 自己加的网址：按名字给一个固定的颜色
const PALETTE = [['#0b5fe0', '#3f93ff'], ['#0f97b4', '#39c0d8'], ['#17845a', '#3cc483'], ['#7653db', '#a07ff0'], ['#e07a12', '#ffa94a'], ['#d63384', '#f06aa8'], ['#334155', '#64748b']];
const colorOf = s => PALETTE[[...s].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % PALETTE.length];
// 图标上的字：英文名取前两个字母（两个英文单词取首字母），中文名取第一个字
const initials = s => {
  const w = s.trim().split(/\s+/).filter(Boolean);
  if (/^[a-z]/i.test(w[0] || '')) return (w.length > 1 && /^[a-z]/i.test(w[1]) ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
  return [...s.trim()][0] || '?';
};

const hostOf = u => { try { return new URL(u).hostname; } catch { return ''; } };
let uses = {}, links = [];
async function load() {
  uses = await store.get('bt:home:uses', {}) || {};
  links = (await store.get('bt:home:links', [])).filter(l => l && l.url) || [];
  const label = await store.get('bt:workspace:label', '');
  if (label) $('label').textContent = label;
  render();
}
const bump = id => { uses[id] = (uses[id] || 0) + 1; store.set('bt:home:uses', uses); };
const q = () => $('q').value.trim().toLowerCase();
const hit = (...s) => !q() || s.join(' ').toLowerCase().includes(q());

// 卡片悬停时亮起这个平台自己的颜色
function tint(node, m) { if (m) node.style.setProperty('--m', m); return node; }
function render() {
  const order = PLATFORMS.map((p, i) => ({ p, i })).sort((a, b) => (uses[b.p.id] || 0) - (uses[a.p.id] || 0) || a.i - b.i).map(x => x.p);
  const chat = order.filter(p => hit(p.name, p.tags.join(' ')));
  $('chat').replaceChildren(...(chat.length ? chat.map(p => tint(el('a', { class: 'tile', href: p.url, onclick: () => bump(p.id) },
    mark(p.t, p.m, p.m2, p.g, '', p.site), el('span', {}, el('b', { text: p.name }), el('span', { class: 'tags' }, p.tags.map(t => el('i', { text: t }))))), p.m))
    : [el('p', { class: 'none', text: '没有匹配的平台。' })]));
  const mine = links.filter(l => hit(l.name, l.url));
  $('mine').replaceChildren(...(links.length ? (mine.length ? mine.map(l => {
    const [m, m2] = colorOf(l.name);
    return tint(el('a', { class: 'tile', href: l.url, onclick: () => bump('link:' + l.url) },
      mark(initials(l.name), m, m2, 'link', '', hostOf(l.url)), el('span', {}, el('b', { text: l.name }), el('small', { text: l.url.replace(/^https?:\/\//, '') })),
      el('button', { class: 'x', type: 'button', title: '删除这个入口', 'aria-label': `删除「${l.name}」`, onclick: ev => { ev.preventDefault(); ev.stopPropagation(); links = links.filter(x => x !== l); store.set('bt:home:links', links); render(); } }, svg(G.x))), m);
  }) : [el('p', { class: 'none', text: '没有匹配的入口。' })]) : [el('p', { class: 'empty', text: '还没有自己的快捷入口。点右上角“添加”，填名称和网址就行。' })]));
  $('tools').replaceChildren(...TOOLS.filter(t => hit(t.name, t.desc)).map(t => el('a', { class: 'tile', href: t.url },
    mark(t.t, '', '', t.g, 'tool'), el('span', {}, el('b', { text: t.name }), el('small', { text: t.desc })))));
}

// ---------- 搜索：输入网址回车直接打开；只剩一个平台时回车打开它
const looksUrl = s => /^(https?:\/\/)?[^\s.]+(\.[^\s.]+)+(\/\S*)?$/i.test(s) || /^localhost(:\d+)?/i.test(s) || /^\d+\.\d+\.\d+\.\d+/.test(s);
$('q').addEventListener('input', render);
$('q').addEventListener('keydown', ev => {
  if (ev.key !== 'Enter' || ev.isComposing) return;
  const v = $('q').value.trim(); if (!v) return;
  if (looksUrl(v)) { location.href = /^https?:\/\//i.test(v) ? v : 'https://' + v; return; }
  const first = document.querySelector('.grid .tile'); if (first) first.click();
});

// ---------- 添加快捷入口
const adder = $('adder');
$('addLink').addEventListener('click', () => { adder.hidden = false; $('lname').focus(); });
$('cancelLink').addEventListener('click', () => { adder.hidden = true; $('lerr').textContent = ''; });
adder.addEventListener('submit', ev => {
  ev.preventDefault();
  const name = $('lname').value.trim(); let url = $('lurl').value.trim();
  if (!name) return void ($('lerr').textContent = '请填写名称');
  if (!url) return void ($('lerr').textContent = '请填写网址');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { return void ($('lerr').textContent = '网址看起来不对，例：admin.shopify.com'); }
  if (links.some(l => l.url === url)) return void ($('lerr').textContent = '这个网址已经加过了');
  links = [...links, { name: name.slice(0, 30), url }].slice(0, 60); store.set('bt:home:links', links);
  $('lname').value = ''; $('lurl').value = ''; $('lerr').textContent = ''; adder.hidden = true; render();
});

// ---------- 时钟
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
function tick() {
  const d = new Date();
  $('time').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  $('date').textContent = `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
}
tick(); setInterval(tick, 15000);
load();
