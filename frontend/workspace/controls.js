function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c);
  return n;
}
const svg = (...paths) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
};
const I = {
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M14 6l4 4'],
  close: ['M12 3v8', 'M7.5 6.5a7 7 0 1 0 9 0'],
  trash: ['M5 7h14', 'M10 7V5h4v2', 'M7 7l1 13h8l1-13'],
  remove: ['M6 12h12'],
  back: ['M9 14L4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-3'],
  gear: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
  chev: ['M6 9l6 6 6-6'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  go: ['M7 17L17 7', 'M8 7h9v9'],
  rename: ['M4 7V5h16v2', 'M12 5v14', 'M9 19h6'],
  image: ['M4 5h16v14H4z', 'M4 15l4-4 4 4 3-3 5 5', 'M15.5 9.5h.01'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  data: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
  up: ['M12 19V5', 'M6 11l6-6 6 6'],
  down: ['M12 5v14', 'M6 13l6 6 6-6'],
  plus: ['M12 5v14', 'M5 12h14'],
};
// 类型：颜色、标签
const KIND = {
  signalDesktop:{c:'#3478ef',c2:'#265fc6',soft:'rgba(52,120,239,.12)',label:'信号桌面端'},
  chrome: { c: 'var(--chrome)', c2: 'var(--chrome-2)', soft: 'var(--chrome-soft)', label: '谷歌 Chrome' },
  ads: { c: 'var(--ads)', c2: 'var(--ads-2)', soft: 'var(--ads-soft)', label: 'AdsPower' },
  bit: { c: 'var(--bit)', c2: 'var(--bit-2)', soft: 'var(--bit-soft)', label: '比特浏览器' },
  capture: { c: 'var(--ext)', c2: 'var(--ext-2)', soft: 'var(--ext-soft)', label: '外部窗口' },
  adsui: { c: 'var(--ads)', c2: 'var(--ads-2)', soft: 'var(--ads-soft)', label: 'AdsPower 客户端' },
};
const LOCAL_NOTE = '本机 IP，无指纹隔离';
function paint(node, type) { const k = KIND[type] || KIND.capture; node.style.setProperty('--c', k.c); node.style.setProperty('--c-2', k.c2); node.style.setProperty('--c-soft', k.soft); return node; }
const badgeText = n => (n > 99 ? '99+' : String(n));
// 工作区图标：自定义的（图片 / 颜色 + 文字或表情）优先，否则用类型色 + 名称首字
const isEmoji = t => /\p{Extended_Pictographic}/u.test(t || '');
function flag(type, name, state, unread = 0, icon = null, key = null) {
  if ((type === 'signal'||type==='signalDesktop') && !icon) icon = { img: 'data:image/png;base64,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' };
  const initial = Array.from(String(name || '?').trim())[0] || '?';
  const text = icon && icon.text ? icon.text : initial.toUpperCase();
  const f = el('span', { class: 'flag' + (icon ? ' custom' : '') + (icon && isEmoji(icon.text) ? ' emoji' : '') + (icon && icon.img ? ' img' : ''), 'aria-hidden': 'true' },
    icon && icon.img ? el('img', { src: icon.img, alt: '' }) : el('span', { class: 'l', text }));
  if (icon && icon.bg) f.style.setProperty('--ibg', icon.bg);
  else if (icon && !icon.img && !isEmoji(icon.text)) f.style.setProperty('--ibg', 'linear-gradient(140deg, var(--c-2), var(--c))');
  const mark = unread > 0 ? el('span', { class: 'badge', text: badgeText(unread) })
    : state === 'open' ? el('span', { class: 'state' }) : state === 'starting' ? el('span', { class: 'state starting' }) : state === 'released' ? el('span', { class: 'state released', title: '已释放成独立窗口' }) : null;
  if (mark) f.append(unread > 0 ? paintWorkspaceBadge(mark,key) : mark);
  return paint(f, type);
}
function countPill(n) { return n > 0 ? el('span', { class: 'ws-count', title: `${n} 条未读`, text: badgeText(n) }) : null; }
