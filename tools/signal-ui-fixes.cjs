const fs = require('node:fs');
const path = require('node:path');

// Signal 网页端两处小问题：
// 1. 「中文发送保护」：以前整条横栏（连右边的说明文字）点哪都会切换，容易误触。改成只有那个按钮能点。
// 2. 左侧联系人栏拖右边缘改宽度（200–520 像素），记住宽度；窄窗口（侧栏变成抽屉时）不显示把手。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-ui-fixes.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
const RESIZE = `
// ---- 左侧联系人栏拖动改宽度（记住宽度）
(() => {
  const app = document.getElementById('app'), side = document.querySelector('#app > .sidebar');
  if (!app || !side || side.querySelector('.bt-side-resize')) return;
  const KEY = 'bt-signal-sidebar-w', clamp = w => Math.max(200, Math.min(520, Math.round(w)));
  const apply = w => app.style.setProperty('--sidebar-w', clamp(w) + 'px');
  try { const saved = Number(localStorage.getItem(KEY)); if (saved) apply(saved); } catch {}
  const handle = document.createElement('div');
  handle.className = 'bt-side-resize'; handle.setAttribute('role', 'separator'); handle.setAttribute('aria-orientation', 'vertical');
  handle.title = '拖动调整联系人栏宽度（双击恢复默认）';
  side.append(handle);
  let drag = null;
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); handle.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, w: side.getBoundingClientRect().width }; document.body.classList.add('bt-side-resizing');
  });
  handle.addEventListener('pointermove', e => { if (drag) apply(drag.w + e.clientX - drag.x); });
  const end = () => {
    if (!drag) return; drag = null; document.body.classList.remove('bt-side-resizing');
    try { localStorage.setItem(KEY, String(Math.round(side.getBoundingClientRect().width))); } catch {}
  };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => { app.style.removeProperty('--sidebar-w'); try { localStorage.removeItem(KEY); } catch {} });
})();
`;
const CSS = `
/* 左侧联系人栏拖动改宽度 */
/* 只在宽窗口生效：窄窗口（≤760 像素）时联系人栏是左边滑出来的抽屉（position: fixed），不能改成 relative，否则会占住左边一大块空白 */
@media (min-width: 761px) { #app > .sidebar { position: relative; } }
.bt-side-resize { position: absolute; top: 0; right: -3px; width: 7px; height: 100%; cursor: col-resize; z-index: 20; }
.bt-side-resize:hover, body.bt-side-resizing .bt-side-resize { background: color-mix(in srgb, var(--accent, #2f6fed) 35%, transparent); }
body.bt-side-resizing { cursor: col-resize; user-select: none; }
@media (max-width: 760px) { .bt-side-resize { display: none; } }
/* 中文发送保护：只有按钮能点，旁边的说明文字不是按钮 */
.composer-safety { cursor: default; }
.composer-safety > strong[role=button] { cursor: pointer; }
`;
module.exports = function signalUiFixes(app) {
  const pub = path.join(app, 'public');
  edit(path.join(pub, 'workspace-tools.js'), [
    ["  safety.setAttribute('role','button');\n  safety.tabIndex=0;",
     "  // 只有“中文发送保护”这个按钮能点（以前整条横栏都能点，容易误触）\n  const knob=safety.querySelector('strong')||safety;\n  knob.setAttribute('role','button');\n  knob.tabIndex=0;"],
    ["  safety.addEventListener('pointerdown',e=>{", "  knob.addEventListener('pointerdown',e=>{"],
    ["released=!!(near(e) && safety.contains(e.target));", "released=!!(near(e) && knob.contains(e.target));"],
    ["  safety.addEventListener('click',e=>{", "  knob.addEventListener('click',e=>{"],
    ["  safety.addEventListener('keydown',e=>{", "  knob.addEventListener('keydown',e=>{"],
  ]);
  const appJs = path.join(pub, 'app.js');
  if (!fs.readFileSync(appJs, 'utf8').includes('bt-signal-sidebar-w')) fs.appendFileSync(appJs, RESIZE);
  const css = path.join(pub, 'beyond-ui.css');
  if (!fs.readFileSync(css, 'utf8').includes('.bt-side-resize')) fs.appendFileSync(css, CSS);
};
