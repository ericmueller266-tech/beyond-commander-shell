// 主题：浅色 / 深色，存在指挥舱的设置里（重启不会变回去），本机再缓存一份，启动时不闪
let themeShown = '';
function applyTheme(t) {
  t = t === 'dark' ? 'dark' : 'light';
  if (t === themeShown && document.documentElement.dataset.theme === t) return;   // 每次刷新都重写一遍本机缓存、重建图标没必要
  themeShown = t;
  if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  try { localStorage.setItem('cmd:theme', t); } catch {}
  $('btnTheme').title = $('btnTheme').ariaLabel = t === 'dark' ? '切到浅色' : '切到深色';
  $('btnTheme').replaceChildren(t === 'dark' ? svg('M12 4V2.5M12 21.5V20M4 12H2.5M21.5 12H20M6.3 6.3l-1-1M18.7 18.7l-1-1M6.3 17.7l-1 1M18.7 5.3l-1 1', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z') : svg('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'));
}
let lastType = null, railAuto = false;
function updateRailForWindow(curType) {
  if (curType !== lastType) { if (curType === 'adsui') setRail(true, true); else if (lastType === 'adsui' && railAuto) setRail(store.get('cmd:rail', false)); lastType = curType; }
}
function setRail(on, auto = false) {
  if (!auto) store.set('cmd:rail', !!on);
  document.body.classList.toggle('rail', on); railAuto = on && auto;
  $('btnRail').title = on ? '展开侧栏' : '收起侧栏'; $('btnRail').setAttribute('aria-label', $('btnRail').title);
  sendRect();
}
