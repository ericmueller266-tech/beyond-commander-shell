// ---------- 右键菜单：自己画（系统菜单改不了样式）
// 尽量放在侧栏里面（右边的显示区被嵌进来的浏览器盖着，菜单伸过去会被挡住）；子菜单原地展开、不往右弹。
// 实在放不下（比如侧栏收成了窄条），菜单开着时先把浏览器藏一下，关掉再显示 —— 和弹窗一样。
function bindContextMenu({api, el, svg, I}) {
  let ctxPoint = null, menuClose = null, epoch = 0;
  function closeMenu() {
    ++epoch;
    menuClose?.(null);
  }
  document.addEventListener('contextmenu', ev => { ctxPoint = { x: ev.clientX, y: ev.clientY }; }, true);
  // 键盘：菜单键 / Shift+F10 在当前行上打开右键菜单
  document.addEventListener('keydown', ev => {
    if (!(ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) return;
    const row = ev.target.closest && ev.target.closest('[oncontextmenu], .ws, .group-head, .tile, .unread-item, .nav-tab');
    if (!row) return;
    ev.preventDefault();
    const r = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom - 4 }));
  });
  // 右键菜单：用单独的小窗口（浮在浏览器上面，浏览器不用藏）；万一小窗口用不了，退回画在界面里的旧菜单
  async function ctxMenu(items, point = ctxPoint) {
    closeMenu();
    const ticket = epoch;
    if (api.popupMenu) {
      try {
        const p = point || { x: 40, y: 80 };
        const clean = (items || []).filter(Boolean).map(it => ({ ...it, sub: it.sub ? it.sub.filter(Boolean) : undefined }));
        const v = await api.popupMenu(clean, p.x, p.y, document.documentElement.dataset.theme || '');
        // The lock screen or a newer menu may have taken ownership while
        // the native window was opening. Do not replay an old choice or fallback.
        if (ticket !== epoch) return null;
        if (v && typeof v === 'object' && v.fallback) return ctxMenuInline(items, point);
        return v == null ? null : String(v);
      } catch {}
    }
    return ticket === epoch ? ctxMenuInline(items, point) : null;
  }
  function ctxMenuInline(items, point) {
    return new Promise(resolve => {
      const prevFocus = document.activeElement;
      const root = el('div', { class: 'cm', role: 'menu', 'aria-label': '菜单' });
      let overlayOn = false, done = false;
      const finish = v => {
        if (done) return; done = true;
        root.remove();
        document.removeEventListener('mousedown', outside, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
        if (overlayOn) api.overlay(false);
        menuClose = null;
        if (prevFocus && prevFocus.isConnected) prevFocus.focus();
        resolve(v);
      };
      const cancel = () => finish(null);
      const outside = ev => { if (!root.contains(ev.target)) finish(null); };
      menuClose = finish;
      const build = (list, box) => {
        for (const it of list || []) {
          if (!it) continue;
          if (it.sep) { if (box.lastChild && !box.lastChild.classList.contains('cm-sep')) box.append(el('div', { class: 'cm-sep', role: 'separator' })); continue; }
          const off = it.enabled === false;
          const b = el('button', { type: 'button', class: 'cm-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''), role: it.checked !== undefined && !it.sub ? 'menuitemcheckbox' : 'menuitem', tabindex: '-1' },
            el('span', { class: 'cm-ic', 'aria-hidden': 'true' }, it.checked ? svg(...I.check) : it.icon ? svg(...it.icon) : null),
            el('span', { class: 'cm-label', text: it.label || '' }),
            it.hint && !it.sub ? el('span', { class: 'cm-hint', text: it.hint }) : null,
            it.sub ? el('span', { class: 'cm-arrow', 'aria-hidden': 'true' }, svg(...I.chev)) : null);
          if (it.checked !== undefined && !it.sub) b.setAttribute('aria-checked', String(!!it.checked));
          if (off) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
          box.append(b);
          if (it.sub) {
            const subBox = el('div', { class: 'cm-sub', role: 'menu' }); subBox.hidden = true;
            build(it.sub, subBox);
            box.append(subBox);
            b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
            b.addEventListener('click', () => { const show = subBox.hidden; subBox.hidden = !show; b.setAttribute('aria-expanded', String(show)); b.classList.toggle('expanded', show); place(); if (show) subBox.querySelector('.cm-item:not(:disabled)')?.focus(); });
          } else b.addEventListener('click', () => finish(String(it.id)));
          b.addEventListener('mouseenter', () => { if (!b.disabled) b.focus({ preventScroll: true }); });
        }
        if (box.lastChild && box.lastChild.classList.contains('cm-sep')) box.lastChild.remove();
      };
      build(items, root);
      if (!root.querySelector('.cm-item')) return finish(null);
      document.body.append(root);
      const place = () => {
        const side = document.querySelector('.side').getBoundingClientRect();
        const mw = root.offsetWidth, mh = root.offsetHeight, p = point || { x: side.left + 20, y: 80 };
        let x = p.x + 2, y = p.y + 2;
        if (x + mw > side.right - 6) x = side.right - mw - 6;                 // 先往左挪，尽量留在侧栏里
        x = Math.max(6, Math.min(x, window.innerWidth - mw - 6));
        if (y + mh > window.innerHeight - 6) y = Math.max(6, window.innerHeight - mh - 6);
        root.style.setProperty('left', x + 'px'); root.style.setProperty('top', y + 'px');
        const need = x + mw > side.right + 1;                                     // 伸进了显示区：先把浏览器藏起来
        if (need !== overlayOn) { overlayOn = need; api.overlay(need); }
      };
      place();
      root.addEventListener('keydown', ev => {
        const items = [...root.querySelectorAll('.cm-item')].filter(b => !b.disabled && b.offsetParent !== null);
        const i = items.indexOf(document.activeElement);
        if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
        else if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
        else if (ev.key === 'Home') { ev.preventDefault(); items[0]?.focus(); }
        else if (ev.key === 'End') { ev.preventDefault(); items[items.length - 1]?.focus(); }
        else if (ev.key === 'ArrowRight') { const b = document.activeElement; if (b?.getAttribute('aria-expanded') === 'false') { ev.preventDefault(); b.click(); } }
        else if (ev.key === 'ArrowLeft') { const sb = document.activeElement?.closest('.cm-sub'); if (sb) { ev.preventDefault(); const owner = sb.previousElementSibling; owner.click(); owner.focus(); } }
        else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(null); }
        else if (ev.key === 'Tab') { ev.preventDefault(); finish(null); }
      });
      setTimeout(() => {
        if (done) return;
        document.addEventListener('mousedown', outside, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
        root.querySelector('.cm-item:not(:disabled)')?.focus({ preventScroll: true });
      }, 0);
    });
  }
  return {ctxMenu, closeMenu};
}
