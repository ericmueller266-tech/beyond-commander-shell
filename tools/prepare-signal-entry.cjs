const fs = require('node:fs');
const path = require('node:path');

// 工作台点 Signal：先问「打开已有账号」还是「新建账号」。
// 已有账号 → Signal 账号管理 /?manage=1（列出所有账号，点「打开聊天」）；新建账号 → /?bind=new（直接添加新账号、进扫码页）。
// 面板那边认 bind=new 的改动见 tools/signal-panel-entry.cjs。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-signal-entry.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareSignalEntry(patch) {
  edit(path.join(patch, 'home.js'), [
    ["hit(p.name, p.tags.join(' '))","hit(p.id === 'sg' ? '信号网页端 Signal' : p.name, p.tags.join(' '))"],
    ["el('b', { text: p.name })","el('b', { text: p.id === 'sg' ? '信号网页端' : p.name })"],
    ["el('a', { class: 'tile', href: p.url, onclick: () => bump(p.id) },",
     "el('a', { class: 'tile', href: p.url, onclick: ev => { if (p.id === 'sg') { ev.preventDefault(); signalChoice(ev.currentTarget, p); return; } bump(p.id); } },"],
    ["function render() {",
     `// Signal：打开已有账号 / 新建账号
function signalChoice(tile, p) {
  document.querySelector('.sg-choice')?.remove();
  const base = p.url.replace(/\\/?$/, '/');
  const go = (q) => { bump(p.id); location.href = base + q; };
  const ns = 'http://www.w3.org/2000/svg';
  const icon = d => { const v = document.createElementNS(ns, 'svg'); v.setAttribute('viewBox', '0 0 24 24'); v.setAttribute('aria-hidden', 'true');
    for (const x of d) { const p2 = document.createElementNS(ns, 'path'); p2.setAttribute('d', x); v.append(p2); } return v; };
  const opt = (ico, title, desc, q) => el('button', { type: 'button', class: 'sg-opt', onclick: () => go(q) },
    el('span', { class: 'sg-ico' }, icon(ico)), el('span', { class: 'sg-txt' }, el('b', { text: title }), el('small', { text: desc })), el('span', { class: 'sg-go' }, icon(['M9.5 6.5l5.5 5.5-5.5 5.5'])));
  const box = el('div', { class: 'sg-choice', role: 'menu', 'aria-label': '打开信号网页端' },
    opt(['M8.5 11a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M3 19.5a5.5 5.5 0 0 1 11 0', 'M16 5.2a3.2 3.2 0 0 1 0 5.6', 'M17.5 14.4a5.5 5.5 0 0 1 3.5 5.1'], '打开已有账号', '进账号管理，选一个账号打开聊天', '?manage=1'),
    opt(['M12 5v14', 'M5 12h14'], '新建账号', '扫码登录一个新账号', '?bind=new'));
  const r = tile.getBoundingClientRect();
  box.style.width = r.width + 'px';
  box.style.left = (r.left + window.scrollX) + 'px';
  box.style.top = (r.bottom + window.scrollY + 6) + 'px';
  document.body.append(box);
  box.querySelector('button').focus();
  const close = ev => { if (ev.type === 'keydown' ? ev.key === 'Escape' : !box.contains(ev.target) && !tile.contains(ev.target)) { box.remove(); off(); } };
  const off = () => { document.removeEventListener('mousedown', close, true); document.removeEventListener('keydown', close, true); window.removeEventListener('resize', drop); };
  const drop = () => { box.remove(); off(); };
  document.addEventListener('mousedown', close, true); document.addEventListener('keydown', close, true); window.addEventListener('resize', drop);
}
function render() {`],
  ]);
  const css = path.join(patch, 'home.css');
  if (!fs.readFileSync(css, 'utf8').includes('.sg-choice')) fs.appendFileSync(css, `
/* 工作台 Signal：打开已有账号 / 新建账号（和卡片同宽，蓝色小图标 + 箭头） */
.sg-choice { position: absolute; z-index: 50; box-sizing: border-box; display: grid; gap: 2px; padding: 6px; border-radius: 16px;
  border: 1px solid color-mix(in srgb, #2f63d8 18%, var(--line, #e3e8f0)); background: color-mix(in srgb, var(--panel, #fff) 92%, transparent);
  backdrop-filter: blur(18px) saturate(1.2); box-shadow: 0 20px 44px -22px rgba(30, 64, 150, .45), 0 2px 6px rgba(15, 23, 42, .06);
  transform-origin: top center; animation: sg-pop .16s ease-out; }
@keyframes sg-pop { from { opacity: 0; transform: translateY(-4px) scale(.98); } to { opacity: 1; transform: none; } }
.sg-opt { display: grid; grid-template-columns: 34px minmax(0, 1fr) 16px; align-items: center; gap: 12px; width: 100%; padding: 9px 10px; border: 0; border-radius: 11px;
  background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; transition: background .12s; }
.sg-opt:hover, .sg-opt:focus-visible { background: color-mix(in srgb, #2f63d8 8%, transparent); outline: none; }
.sg-ico { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; color: #2f63d8; background: color-mix(in srgb, #2f63d8 11%, transparent); }
.sg-ico svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.sg-txt { display: grid; gap: 1px; min-width: 0; }
.sg-txt b { font-size: 14px; font-weight: 600; }
.sg-txt small { font-size: 12px; opacity: .6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sg-go { color: #2f63d8; opacity: 0; transform: translateX(-3px); transition: opacity .12s, transform .12s; }
.sg-go svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; display: block; }
.sg-opt:hover .sg-go, .sg-opt:focus-visible .sg-go { opacity: .9; transform: none; }
@media (prefers-color-scheme: dark) { .sg-ico, .sg-go { color: #7aa2ff; } }
`);
};
