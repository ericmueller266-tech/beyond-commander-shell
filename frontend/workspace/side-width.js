// ---------- 拖动侧栏右边缘调宽度（150~480，跟着鼠标走）；拖到很窄（100 以下）松手才收成只显示头像；双击恢复默认
// R51：以前最窄 200、140 以下松手就收：往左一拉就“跳”成最窄，不自由
const DEFAULT_W = 272, MIN_W = 150, MAX_W = 480, RAIL_AT = 100;
function setSideW(w, save = true) {
  w = Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));
  document.documentElement.style.setProperty('--side-w', w + 'px');
  if (save) store.set('cmd:sideW', w);
  sendRect();
}
(() => {
  setRail(store.get('cmd:rail', false));
  const h = $('sideResize');
  h.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    ev.preventDefault(); h.setPointerCapture(ev.pointerId); document.body.classList.add('resizing');
    let last = ev.clientX;
    const move = e => {
      last = e.clientX;
      // 窄条状态往右拖过 140：展开，跟着鼠标走；展开状态往左拖过 140：收成窄条
      if (document.body.classList.contains('rail')) { if (e.clientX >= RAIL_AT) setRail(false); else return; }
      setSideW(e.clientX, false);   // 比最窄还窄时停在最窄，不收起
    };
    const up = () => {
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing');
      if (last < RAIL_AT) setRail(true); else { setRail(false); setSideW(Math.max(MIN_W, last)); }
    };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  });
  h.addEventListener('dblclick', () => setSideW(DEFAULT_W));
  h.addEventListener('keydown', ev => {
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--side-w')) || DEFAULT_W;
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); setSideW(cur - 16); } else if (ev.key === 'ArrowRight') { ev.preventDefault(); setSideW(cur + 16); }
  });
})();
