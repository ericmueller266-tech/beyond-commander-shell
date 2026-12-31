function bindNavClock({ $, store, svg, ctxMenu, browserKey }) {
  const ZONES = [
    ['美洲', [['America/New_York', '纽约'], ['America/Chicago', '芝加哥'], ['America/Denver', '丹佛'], ['America/Phoenix', '凤凰城'], ['America/Los_Angeles', '洛杉矶'], ['America/Anchorage', '安克雷奇'], ['Pacific/Honolulu', '檀香山'], ['America/Toronto', '多伦多'], ['America/Vancouver', '温哥华'], ['America/Mexico_City', '墨西哥城'], ['America/Bogota', '波哥大'], ['America/Lima', '利马'], ['America/Santiago', '圣地亚哥'], ['America/Sao_Paulo', '圣保罗'], ['America/Argentina/Buenos_Aires', '布宜诺斯艾利斯']]],
    ['欧洲・非洲', [['Europe/London', '伦敦'], ['Europe/Madrid', '马德里'], ['Europe/Paris', '巴黎'], ['Europe/Berlin', '柏林'], ['Europe/Rome', '罗马'], ['Europe/Amsterdam', '阿姆斯特丹'], ['Europe/Istanbul', '伊斯坦布尔'], ['Europe/Moscow', '莫斯科'], ['Africa/Cairo', '开罗'], ['Africa/Lagos', '拉各斯'], ['Africa/Johannesburg', '约翰内斯堡']]],
    ['亚洲・大洋洲', [['Asia/Dubai', '迪拜'], ['Asia/Kolkata', '新德里'], ['Asia/Bangkok', '曼谷'], ['Asia/Jakarta', '雅加达'], ['Asia/Singapore', '新加坡'], ['Asia/Kuala_Lumpur', '吉隆坡'], ['Asia/Manila', '马尼拉'], ['Asia/Shanghai', '北京'], ['Asia/Hong_Kong', '香港'], ['Asia/Taipei', '台北'], ['Asia/Tokyo', '东京'], ['Asia/Seoul', '首尔'], ['Australia/Sydney', '悉尼'], ['Pacific/Auckland', '奥克兰']]],
  ];
  const NAME = new Map(ZONES.flatMap(([, list]) => list));
  const LOCAL = '';                                  // 空 = 这台电脑的时间
  const zoneName = z => z === LOCAL ? '本机时间' : NAME.get(z) || z.split('/').pop().replace(/_/g, ' ');
  const validZones = new Map();
  function valid(z) {
    if (z === LOCAL) return true;
    if (validZones.has(z)) return validZones.get(z);
    let ok = true;
    try { new Intl.DateTimeFormat('en', { timeZone: z }); } catch { ok = false; }
    if (validZones.size >= 64) validZones.delete(validZones.keys().next().value);
    validZones.set(z, ok);
    return ok;
  }
  const KEY = 'cmd:navClock';
  const all = () => { const v = store.get(KEY, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  // 这个浏览器的稳定编号（谷歌分身按名字、AdsPower / 比特按环境编号），重开指挥舱也对得上
  function conf(key) {
    const c = key && all()[key];
    const zones = Array.isArray(c?.zones) ? c.zones.filter(z => typeof z === 'string' && valid(z)) : [];
    if (!zones.length) zones.push(LOCAL);
    const shown = zones.includes(c?.shown) ? c.shown : zones[0];
    return { zones, shown, hidden: c?.hidden === true };
  }
  function saveConf(key, c) { const v = all(); v[key] = { zones: c.zones, shown: c.shown, hidden: c.hidden }; store.set(KEY, v); }
  const parts = (z, d = new Date()) => {
    const o = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }; if (z) o.timeZone = z;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', o).formatToParts(d).map(x => [x.type, x.value]));
    return { h: p.hour, m: p.minute };
  };
  const dayText = (z, d = new Date()) => new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short', ...(z ? { timeZone: z } : {}) }).format(d);
  const weekday = (z, d = new Date()) => new Intl.DateTimeFormat('zh-CN', { weekday: 'short', ...(z ? { timeZone: z } : {}) }).format(d);
  function offsetText(z, d = new Date()) {
    const o = { timeZoneName: 'shortOffset' }; if (z) o.timeZone = z;
    const n = (new Intl.DateTimeFormat('en-US', o).formatToParts(d).find(x => x.type === 'timeZoneName') || {}).value || 'GMT';
    const v = n.replace('GMT', '');
    return 'UTC' + (v ? v.replace('-', '−') : '+0');
  }
  const CLOCK_ICON = ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M12 7.5V12l3 2'];
  const b = document.createElement('button');
  b.className = 'nav-btn nav-clock'; b.id = 'navClock'; b.type = 'button';
  $('navNative').before(b);
  // 只在同一分钟、同一时区复用显示文本。账号配置和菜单状态每次单独读取。
  const faces = new Map();
  let sig = '', lastKey, lastMinute, localOffset;
  function paint(force = false) {
    const key = browserKey(), now = new Date(), minute = Math.floor(now.getTime() / 60000);
    if (minute !== lastMinute || localOffset !== now.getTimezoneOffset()) {
      faces.clear();
      localOffset = now.getTimezoneOffset();
    } else if (!force && key === lastKey) return;
    lastKey = key; lastMinute = minute;
    if (!key) { b.hidden = true; sig = ''; return; }
    const c = conf(key);
    b.hidden = false;
    let next, tip;
    if (c.hidden) { next = 'off'; tip = '顶栏时间已隐藏（点一下设置）'; }
    else {
      let face = faces.get(c.shown);
      if (!face) {
        const t = parts(c.shown, now), time = t.h + ':' + t.m;
        face = { next: time, tip: zoneName(c.shown) + ' ' + time + ' · ' + dayText(c.shown, now) + ' · ' + offsetText(c.shown, now) + '（点一下看其他时区）' };
        if (faces.size >= 64) faces.delete(faces.keys().next().value);
        faces.set(c.shown, face);
      }
      ({ next, tip } = face);
    }
    if (b.title !== tip) { b.title = tip; b.setAttribute('aria-label', tip); }
    if (sig === next) return; sig = next;
    b.classList.toggle('off', c.hidden);
    if (c.hidden) { b.replaceChildren(svg(...CLOCK_ICON)); return; }
    const [h, m] = next.split(':'), box = document.createElement('span'); box.className = 'nc-t';
    for (const x of [h, m]) { const s = document.createElement('span'); s.textContent = x; box.append(s); }
    b.replaceChildren(box);
  }
  const tick = () => { paint(); setTimeout(tick, 60000 - Date.now() % 60000 + 50); };
  tick();
  // 切换账号先于顶栏数据到达。时区跟随选中状态，系统休眠或本机时区变更后重新读取。
  window.addEventListener('focus', () => paint(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(true); });
  window.addEventListener('storage', e => { if (e.key === KEY || e.key === null) paint(true); });

  b.onclick = async () => {
    const key = browserKey(); if (!key) return;
    const c = conf(key), now = new Date();
    const items = c.zones.map(z => { const t = parts(z, now); return { id: 'show:' + z, label: zoneName(z), hint: weekday(z, now) + ' ' + t.h + ':' + t.m + ' · ' + offsetText(z, now), checked: !c.hidden && z === c.shown }; });
    const used = new Set(c.zones);
    items.push({ sep: true });
    items.push({ id: 'add', label: '添加时区', sub: [
      ...(used.has(LOCAL) ? [] : [{ id: 'add:', label: '本机时间', hint: offsetText(LOCAL, now) }]),
      ...ZONES.map(([group, list]) => ({ id: 'g:' + group, label: group, sub: list.filter(([z]) => !used.has(z)).map(([z, n]) => ({ id: 'add:' + z, label: n, hint: offsetText(z, now) })) })),
    ] });
    if (c.zones.length > 1) items.push({ id: 'del', label: '移除时区', sub: c.zones.map(z => ({ id: 'del:' + z, label: zoneName(z) })) });
    items.push({ id: 'hide', label: c.hidden ? '在顶栏显示时间' : '隐藏顶栏时间' });
    const r = b.getBoundingClientRect();
    const v = await ctxMenu(items, { x: Math.round(r.right - 8), y: Math.round(r.bottom + 4) });
    if (!v || browserKey() !== key) return;
    const n = conf(key);
    if (v.startsWith('show:')) { n.shown = v.slice(5); n.hidden = false; }
    else if (v.startsWith('add:')) { const z = v.slice(4); if (valid(z) && !n.zones.includes(z)) n.zones.push(z); n.shown = z; n.hidden = false; }
    else if (v.startsWith('del:')) { const z = v.slice(4); n.zones = n.zones.filter(x => x !== z); if (!n.zones.length) n.zones = [LOCAL]; if (n.shown === z) n.shown = n.zones[0]; }
    else if (v === 'hide') n.hidden = !n.hidden;
    else return;
    saveConf(key, n); paint(true);
  };
  return paint;
}
