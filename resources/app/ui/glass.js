/* R49「极光玻璃」：极光背景、启动动画、窗口载入中、首页浮入。只加装饰，不碰 app.js 的数据和功能。 */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const mk = (tag, cls, parent) => { const n = document.createElement(tag); if (cls) n.className = cls; if (parent) parent.append(n); return n; };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 默认流动；设置 → 外观 → 背景极光流动 关掉就停（Windows 关了“显示动画”也照样按这个设置）
  let still = false; try { const v = localStorage.getItem('g:still'); if (v != null) still = JSON.parse(v) === true; } catch {}
  document.body.classList.toggle('g-still', still);

  // 极光：四团光，慢慢漂
  const aurora = mk('div', 'aurora'); aurora.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 4; i++) mk('i', '', aurora);
  document.body.prepend(aurora);

  // ---- 启动
  const NS = 'http://www.w3.org/2000/svg';
  const name = $('commanderName').textContent;
  const splash = mk('div', 'splash'); splash.setAttribute('role', 'status'); splash.setAttribute('aria-label', name + '正在启动');
  const inner = mk('div', 'sp-in', splash), orb = mk('div', 'sp-orb', inner);
  const ring = document.createElementNS(NS, 'svg'); ring.setAttribute('class', 'sp-ring'); ring.setAttribute('viewBox', '0 0 160 160'); ring.setAttribute('aria-hidden', 'true');
  ring.innerHTML = '<defs><linearGradient id="spGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--g-a1)"/><stop offset=".5" stop-color="var(--g-a2)"/><stop offset="1" stop-color="var(--g-a3)"/></linearGradient></defs><rect x="2" y="2" width="156" height="156" rx="46" pathLength="600"/>';
  orb.append(ring);
  const logo = document.querySelector('.brand-art');
  if (logo) orb.append(logo.cloneNode(false));
  const h1 = mk('h1', '', inner);
  Array.from(name).forEach((ch, i) => { const s = mk('span', '', h1); s.textContent = ch; s.style.animationDelay = (0.35 + i * Math.min(0.07, 0.6 / name.length)) + 's'; });
  const sub = mk('p', 'sp-sub', inner); sub.textContent = '正在点亮工作台…';
  const track = mk('div', 'sp-track', inner), bar = mk('i', '', track);
  document.body.append(splash);
  const t0 = performance.now(), MIN = reduce ? 300 : 1500, MAX = 4500;
  const steps = [[0, 12, '正在点亮工作台…'], [500, 38, '正在连接浏览器…'], [1000, 64, '正在唤醒你的窗口…']];
  const timers = steps.map(([at, p, text]) => setTimeout(() => { bar.style.setProperty('--p', p + '%'); sub.textContent = text; }, at));
  const ready = () => !!($('list') && $('list').children.length) || !!($('homeTitle') && $('homeTitle').textContent);
  let gone = false;
  const leave = () => {
    if (gone) return; gone = true; timers.forEach(clearTimeout);
    bar.style.setProperty('--p', '100%'); sub.textContent = '准备就绪';
    setTimeout(() => { splash.classList.add('out'); homeIn(); setTimeout(() => splash.remove(), 750); }, reduce ? 0 : 260);
  };
  const poll = () => { if (gone) return; const t = performance.now() - t0; if ((ready() && t >= MIN) || t >= MAX) leave(); else setTimeout(poll, 80); };
  poll();
  splash.addEventListener('dblclick', leave);

  // ---- 首页浮入：第一次显示、从浏览器回到首页时
  let homeTimer = 0;
  function homeIn() {
    if (reduce || $('home')?.hidden) return;
    document.body.classList.remove('g-home-in'); void document.body.offsetWidth; document.body.classList.add('g-home-in');
    clearTimeout(homeTimer); homeTimer = setTimeout(() => document.body.classList.remove('g-home-in'), 1000);
  }

  // ---- 窗口载入中：一扇正在亮起来的玻璃窗 + “正在打开 某某”
  const wait = $('hostWait');
  if (wait) {
    const card = mk('div', 'g-load'); card.setAttribute('aria-hidden', 'true');
    const top = mk('div', 'g-bar', card); mk('i', '', top); mk('i', '', top); mk('i', '', top); mk('b', '', top);
    const lines = mk('div', 'g-lines', card); for (let i = 0; i < 5; i++) mk('span', '', lines);
    wait.prepend(card);
  }
  const waitText = wait && wait.querySelector('p');
  const nameNow = () => (document.querySelector('#now .nm')?.textContent || '').trim();
  function paintWait() {
    if (!waitText) return;
    const n = nameNow();
    if (n && n !== '首页') { waitText.replaceChildren('正在打开 ', Object.assign(document.createElement('b'), { textContent: n }), '…'); }
    else waitText.textContent = '窗口载入中…';
  }

  // ---- 浏览器显示着：极光停下（省电）；回到首页：首页浮入
  const host = $('host'), home = $('home');
  let wasHome = home ? !home.hidden : true;
  const sync = () => {
    const browsing = !!host && host.classList.contains('busy');
    if (document.body.classList.contains('g-browsing') !== browsing) document.body.classList.toggle('g-browsing', browsing);
    const isHome = home ? !home.hidden : false;
    if (isHome && !wasHome && gone) homeIn();
    wasHome = isHome;
    if (browsing) paintWait();
  };
  // R60：指挥舱不在前台（你在用别的程序，或者正在网页里打字）：极光也停下
  addEventListener('blur', () => document.body.classList.add('g-away'));
  addEventListener('focus', () => document.body.classList.remove('g-away'));
  const mo = new MutationObserver(sync);
  if (host) mo.observe(host, { attributes: true, attributeFilter: ['class'] });
  if (home) mo.observe(home, { attributes: true, attributeFilter: ['hidden'] });
  sync();
  const now = $('now'); if (now) new MutationObserver(paintWait).observe(now, { childList: true, subtree: true, characterData: true });
})();
