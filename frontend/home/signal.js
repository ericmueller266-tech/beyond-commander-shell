// 卡片悬停时亮起这个平台自己的颜色
function tint(node, m) { if (m) node.style.setProperty('--m', m); return node; }
// Signal：打开已有账号 / 新建账号
let closeSignalChoice;
function signalChoice(tile, p) {
  closeSignalChoice?.();
  const base = p.url.replace(/\/?$/, '/');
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
  const close = ev => { if (ev.type === 'keydown' ? ev.key === 'Escape' : !box.contains(ev.target) && !tile.contains(ev.target)) drop(); };
  const drop = closeSignalChoice = () => {
    box.remove();
    document.removeEventListener('mousedown', close, true);
    document.removeEventListener('keydown', close, true);
    window.removeEventListener('resize', drop);
    closeSignalChoice = null;
  };
  document.addEventListener('mousedown', close, true); document.addEventListener('keydown', close, true); window.addEventListener('resize', drop);
}
