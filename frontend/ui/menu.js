'use strict';
// 右键菜单小窗口：内容和样式跟以前画在界面里的菜单一样；它是独立窗口，永远浮在嵌入的浏览器上面，不用再把浏览器藏起来
const NS = 'http://www.w3.org/2000/svg';
const CHECK = ['M5 12.5l4.5 4.5L19 7.5'], CHEV = ['M6 9l6 6 6-6'];
function svg(...paths) {
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
const root = document.getElementById('root');
let done = false;
const pick = v => { if (done) return; done = true; menuApi.pick(v); };
// 量好大小告诉主程序。不用 requestAnimationFrame：窗口藏起来以后浏览器内核会暂停它，第二次打开菜单就一直出不来
const report = () => setTimeout(() => { const r = root.getBoundingClientRect(); const m=root.firstElementChild;
    menuApi.size(Math.ceil(r.width), Math.ceil(r.height+(m?Math.max(0,m.scrollHeight-m.clientHeight):0))); }, 0);

function build(list, box) {
  for (const it of list || []) {
    if (!it) continue;
    if (it.sep) { if (box.lastChild && !box.lastChild.classList.contains('cm-sep')) { const s = el('div', 'cm-sep'); s.setAttribute('role', 'separator'); box.append(s); } continue; }
    const b = el('button', 'cm-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''));
    b.type = 'button'; b.tabIndex = -1;
    b.setAttribute('role', it.checked !== undefined && !it.sub ? 'menuitemcheckbox' : 'menuitem');
    if (it.checked !== undefined && !it.sub) b.setAttribute('aria-checked', String(!!it.checked));
    const ic = el('span', 'cm-ic'); ic.setAttribute('aria-hidden', 'true');
    if (it.checked) ic.append(svg(...CHECK)); else if (Array.isArray(it.icon)) ic.append(svg(...it.icon));
    b.append(ic, el('span', 'cm-label', it.label || ''));
    if (it.hint && !it.sub) b.append(el('span', 'cm-hint', it.hint));
    if (it.sub) { const a = el('span', 'cm-arrow'); a.setAttribute('aria-hidden', 'true'); a.append(svg(...CHEV)); b.append(a); }
    if (it.enabled === false) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
    box.append(b);
    if (it.sub) {
      const sub = el('div', 'cm-sub'); sub.setAttribute('role', 'menu'); sub.hidden = true;
      build(it.sub, sub); box.append(sub);
      b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
      b.addEventListener('click', () => {
        const show = sub.hidden; sub.hidden = !show; b.setAttribute('aria-expanded', String(show)); b.classList.toggle('expanded', show);
        report(); if (show) sub.querySelector('.cm-item:not(:disabled)')?.focus();
      });
    } else b.addEventListener('click', () => pick(it.id));
    b.addEventListener('mouseenter', () => { if (!b.disabled) b.focus({ preventScroll: true }); });
  }
  if (box.lastChild && box.lastChild.classList.contains('cm-sep')) box.lastChild.remove();
}

menuApi.on(({ items, theme }) => {
  done = false;
  if (theme) document.documentElement.dataset.theme = theme;
  const m = el('div', 'cm'); m.setAttribute('role', 'menu'); m.setAttribute('aria-label', '菜单');
  build(items, m);
  root.replaceChildren(m);
  report();
  setTimeout(() => m.querySelector('.cm-item:not(:disabled)')?.focus({ preventScroll: true }), 0);
});

document.addEventListener('keydown', ev => {
  const items = [...root.querySelectorAll('.cm-item')].filter(b => !b.disabled && b.offsetParent !== null);
  const i = items.indexOf(document.activeElement);
  if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  else if (ev.key === 'Home') { ev.preventDefault(); items[0]?.focus(); }
  else if (ev.key === 'End') { ev.preventDefault(); items[items.length - 1]?.focus(); }
  else if (ev.key === 'ArrowRight') { const b = document.activeElement; if (b?.getAttribute('aria-expanded') === 'false') { ev.preventDefault(); b.click(); } }
  else if (ev.key === 'ArrowLeft') { const sb = document.activeElement?.closest('.cm-sub'); if (sb) { ev.preventDefault(); const owner = sb.previousElementSibling; owner.click(); owner.focus(); } }
  else if (ev.key === 'Escape' || ev.key === 'Tab') { ev.preventDefault(); pick(null); }
});
