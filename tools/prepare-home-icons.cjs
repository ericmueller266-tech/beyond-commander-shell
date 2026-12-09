const fs = require('node:fs');
const path = require('node:path');

// 工作台（新标签页）：
// 1. 左上角 logo 和标签页小图标换成指挥舱现在的图标（以前一直是早期那个深色波浪图标）
// 2. 聊天平台的图标用指挥舱自带的品牌图标（和左侧栏一样），不再去 Google 现取：取不到时 WhatsApp 只剩字母、Signal 是空白
//    没有品牌图标的平台（TextNow、Plenty of Fish）照旧取网站图标；Google Voice 画一个绿色电话图标
module.exports = function prepareHomeIcons(app) {
  const patch = path.join(app, 'patch');
  for (const f of fs.readdirSync(path.join(__dirname, 'assets/patch-icons')))
    fs.copyFileSync(path.join(__dirname, 'assets/patch-icons', f), path.join(patch, 'icons', f));
  const brandSrc = fs.readFileSync(path.join(app, 'ui/brand-icons.js'), 'utf8');
  const m = brandSrc.match(/const BRAND_ICONS = (\[[\s\S]*?\]);/);
  if (!m) throw Error('ui/brand-icons.js changed shape; update tools/prepare-home-icons.cjs');
  const brands = Object.fromEntries(JSON.parse(m[1]));
  const GV = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="48" fill="#fff"/><circle cx="48" cy="48" r="36" fill="#1e8e3e"/><path fill="#fff" d="M38.5 30.5c1.4-.3 2.8.4 3.4 1.7l3 6.6c.5 1.2.2 2.6-.8 3.4l-3.3 2.7c2.1 4.3 5.6 7.8 9.9 9.9l2.7-3.3c.8-1 2.2-1.3 3.4-.8l6.6 3c1.3.6 2 2 1.7 3.4l-1.2 5c-.3 1.4-1.6 2.4-3 2.4C46.5 64.5 31.5 49.5 31.5 31.1c0-1.4 1-2.7 2.4-3z"/></svg>').toString('base64');
  const map = { WhatsApp: brands.WhatsApp, Instagram: brands.Instagram, Messenger: brands.Messenger, Signal: brands.Signal, Snapchat: brands.Snapchat, 'Google Voice': GV };
  for (const [k, v] of Object.entries(map)) if (!v) throw Error('brand icon missing: ' + k);
  const file = path.join(patch, 'home.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (!s.includes('const HOME_BRAND =')) {
    const from = "function mark(t, m, m2, g, cls = '', site = '') {\n  const n = el('span', { class: 'mark ' + cls, 'aria-hidden': 'true' }, el('span', { class: 't', text: t }), el('span', { class: 'k' }, svg(G[g] || G.chat)));\n  if (m) n.style.setProperty('--m', m); if (m2) n.style.setProperty('--m2', m2);\n  if (site) {";
    if (s.split(from).length !== 2) throw Error('home.js changed shape; update tools/prepare-home-icons.cjs');
    s = s.replace(from, '// 指挥舱自带的平台图标（和左侧栏同一套），按平台名字找\nconst HOME_BRAND = ' + JSON.stringify(map) + ';\n' +
      "function mark(t, m, m2, g, cls = '', site = '', name = '') {\n  const n = el('span', { class: 'mark ' + cls, 'aria-hidden': 'true' }, el('span', { class: 't', text: t }), el('span', { class: 'k' }, svg(G[g] || G.chat)));\n  if (m) n.style.setProperty('--m', m); if (m2) n.style.setProperty('--m2', m2);\n  if (HOME_BRAND[name]) { n.classList.add('app'); n.prepend(el('img', { src: HOME_BRAND[name], alt: '' })); return n; }\n  if (site) {");
    // 调用处把平台名字传进去
    const calls = s.match(/mark\(p\.t, p\.m, p\.m2, p\.g, ([^)]*?), p\.site\)/g) || [];
    if (!calls.length) throw Error('home.js changed shape (mark call); update tools/prepare-home-icons.cjs');
    s = s.replace(/mark\(p\.t, p\.m, p\.m2, p\.g, ([^)]*?), p\.site\)/g, 'mark(p.t, p.m, p.m2, p.g, $1, p.site, p.name)');
    fs.writeFileSync(file, s);
  }
};
