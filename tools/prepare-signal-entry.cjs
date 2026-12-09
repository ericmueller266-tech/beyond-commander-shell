const fs = require('node:fs');
const path = require('node:path');

// 工作台点 Signal：先问「打开已有账号」还是「新建账号」。
// 已有账号 → Signal 面板 /?bind=1（列出账号，选一个绑到这个浏览器）；新建账号 → /?bind=new（直接添加新账号、进扫码页）。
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
    ["el('a', { class: 'tile', href: p.url, onclick: () => bump(p.id) },",
     "el('a', { class: 'tile', href: p.url, onclick: ev => { if (p.id === 'sg') { ev.preventDefault(); signalChoice(ev.currentTarget, p); return; } bump(p.id); } },"],
    ["function render() {",
     `// Signal：打开已有账号 / 新建账号
function signalChoice(tile, p) {
  document.querySelector('.sg-choice')?.remove();
  const base = p.url.replace(/\\/?$/, '/');
  const go = (q) => { bump(p.id); location.href = base + q; };
  const opt = (title, desc, q) => el('button', { type: 'button', class: 'sg-opt', onclick: () => go(q) }, el('b', { text: title }), el('small', { text: desc }));
  const box = el('div', { class: 'sg-choice', role: 'dialog', 'aria-label': '打开 Signal' },
    opt('打开已有账号', '从已经登录过的 Signal 账号里选一个，在这个浏览器里打开。', '?bind=1'),
    opt('新建账号', '添加一个新的 Signal 账号，在这个浏览器里显示扫码页面。', '?bind=new'));
  const r = tile.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 328)) + 'px';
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
/* 工作台 Signal：打开已有账号 / 新建账号 */
.sg-choice { position: absolute; z-index: 50; width: 320px; display: grid; gap: 6px; padding: 8px; border-radius: 14px; border: 1px solid var(--line); background: var(--panel, #fff); box-shadow: 0 18px 40px -16px rgba(15, 23, 42, .35); }
.sg-opt { display: grid; gap: 2px; text-align: left; padding: 10px 12px; border: 1px solid transparent; border-radius: 10px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.sg-opt:hover, .sg-opt:focus-visible { background: color-mix(in srgb, #2f63d8 9%, transparent); border-color: color-mix(in srgb, #2f63d8 30%, transparent); outline: none; }
.sg-opt small { opacity: .7; font-size: 12px; line-height: 1.5; }
`);
};
