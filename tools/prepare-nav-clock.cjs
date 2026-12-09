const fs = require('node:fs');
const path = require('node:path');

// 顶栏时间（客户要求）：网页上方那一排按钮里加一个时钟，跟 Chrome 的世界时钟插件一样两行显示「时 / 分」。
// 每个浏览器（谷歌分身、AdsPower、比特环境）各记各的：顶栏显示哪个时区、点开能看哪些时区，都按浏览器分别记住。
// 点一下弹出菜单：列出这个浏览器加过的时区和现在的时间，点哪个顶栏就显示哪个；还能添加 / 移除时区、隐藏顶栏时间。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(mark || to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-nav-clock.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const CSS = `
/* 顶栏时间：两行「时 / 分」，和世界时钟插件一样 */
.nav-btn.nav-clock { width: 30px; display: grid; place-items: center; padding: 0; font: 650 10.5px/1 var(--font-ui, inherit); font-variant-numeric: tabular-nums; letter-spacing: -.1px; color: var(--ink); }
.nav-clock .nc-t { display: grid; justify-items: center; row-gap: 0; line-height: .98; }
.nav-clock .nc-t span { display: block; }
.nav-clock.off { color: var(--ink-2); }
/* 菜单里每一行右边的灰字（时区的当前时间） */
.cm-hint { color: var(--ink-3); font-variant-numeric: tabular-nums; padding-left: 12px; white-space: nowrap; }
`;

const JS = `
// ── 顶栏时间：每个浏览器分别设置显示哪个时区 ──
(() => {
  const ZONES = [
    ['美洲', [['America/New_York', '纽约'], ['America/Chicago', '芝加哥'], ['America/Denver', '丹佛'], ['America/Phoenix', '凤凰城'], ['America/Los_Angeles', '洛杉矶'], ['America/Anchorage', '安克雷奇'], ['Pacific/Honolulu', '檀香山'], ['America/Toronto', '多伦多'], ['America/Vancouver', '温哥华'], ['America/Mexico_City', '墨西哥城'], ['America/Bogota', '波哥大'], ['America/Lima', '利马'], ['America/Santiago', '圣地亚哥'], ['America/Sao_Paulo', '圣保罗'], ['America/Argentina/Buenos_Aires', '布宜诺斯艾利斯']]],
    ['欧洲・非洲', [['Europe/London', '伦敦'], ['Europe/Madrid', '马德里'], ['Europe/Paris', '巴黎'], ['Europe/Berlin', '柏林'], ['Europe/Rome', '罗马'], ['Europe/Amsterdam', '阿姆斯特丹'], ['Europe/Istanbul', '伊斯坦布尔'], ['Europe/Moscow', '莫斯科'], ['Africa/Cairo', '开罗'], ['Africa/Lagos', '拉各斯'], ['Africa/Johannesburg', '约翰内斯堡']]],
    ['亚洲・大洋洲', [['Asia/Dubai', '迪拜'], ['Asia/Kolkata', '新德里'], ['Asia/Bangkok', '曼谷'], ['Asia/Jakarta', '雅加达'], ['Asia/Singapore', '新加坡'], ['Asia/Kuala_Lumpur', '吉隆坡'], ['Asia/Manila', '马尼拉'], ['Asia/Shanghai', '北京'], ['Asia/Hong_Kong', '香港'], ['Asia/Taipei', '台北'], ['Asia/Tokyo', '东京'], ['Asia/Seoul', '首尔'], ['Australia/Sydney', '悉尼'], ['Pacific/Auckland', '奥克兰']]],
  ];
  const NAME = new Map(ZONES.flatMap(([, list]) => list));
  const LOCAL = '';                                  // 空 = 这台电脑的时间
  const zoneName = z => z === LOCAL ? '本机时间' : NAME.get(z) || z.split('/').pop().replace(/_/g, ' ');
  const valid = z => { if (z === LOCAL) return true; try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; } };
  const KEY = 'cmd:navClock';
  const all = () => { const v = store.get(KEY, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  // 这个浏览器的稳定编号（谷歌分身按名字、AdsPower / 比特按环境编号），重开指挥舱也对得上
  const browserKey = () => { const w = S && S.workspaces && S.workspaces.find(x => x.tabId === S.activeId); return w ? w.key : null; };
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
  let sig = '';
  function paint() {
    const key = browserKey(), c = conf(key);
    if (!key) { b.hidden = true; sig = ''; return; }
    b.hidden = false;
    let next, tip;
    if (c.hidden) { next = 'off'; tip = '顶栏时间已隐藏（点一下设置）'; }
    else { const t = parts(c.shown); next = t.h + ':' + t.m; tip = zoneName(c.shown) + ' ' + next + ' · ' + dayText(c.shown) + ' · ' + offsetText(c.shown) + '（点一下看其他时区）'; }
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
  // 换了浏览器（切换分身 / 环境）马上换成那个浏览器的设置
  const oldRender = renderNav;
  renderNav = function (v) { const r = oldRender.apply(this, arguments); paint(); return r; };
  setInterval(paint, 1000);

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
    ctxPoint = { x: Math.round(r.right - 8), y: Math.round(r.bottom + 4) };
    const v = await ctxMenu(items);
    if (!v || browserKey() !== key) return;
    const n = conf(key);
    if (v.startsWith('show:')) { n.shown = v.slice(5); n.hidden = false; }
    else if (v.startsWith('add:')) { const z = v.slice(4); if (valid(z) && !n.zones.includes(z)) n.zones.push(z); n.shown = z; n.hidden = false; }
    else if (v.startsWith('del:')) { const z = v.slice(4); n.zones = n.zones.filter(x => x !== z); if (!n.zones.length) n.zones = [LOCAL]; if (n.shown === z) n.shown = n.zones[0]; }
    else if (v === 'hide') n.hidden = !n.hidden;
    else return;
    saveConf(key, n); sig = ''; paint();
  };
})();
`;

module.exports = function prepareNavClock(appDir) {
  const ui = path.join(appDir, 'ui');
  edit(path.join(ui, 'app.css'), [['.nav-btn:disabled { color: var(--ink-4); }\n', '.nav-btn:disabled { color: var(--ink-4); }\n' + CSS, '.nav-btn.nav-clock']]);
  edit(path.join(ui, 'menu.js'), [["    b.append(ic, el('span', 'cm-label', it.label || ''));\n",
    "    b.append(ic, el('span', 'cm-label', it.label || ''));\n    if (it.hint && !it.sub) b.append(el('span', 'cm-hint', it.hint));\n"]]);
  edit(path.join(ui, 'app.js'), [
    ["          el('span', { class: 'cm-label', text: it.label || '' }),\n",
     "          el('span', { class: 'cm-label', text: it.label || '' }),\n          it.hint && !it.sub ? el('span', { class: 'cm-hint', text: it.hint }) : null,\n"],
  ]);
  const app = path.join(ui, 'app.js');
  let s = fs.readFileSync(app, 'utf8');
  if (!s.includes("b.id = 'navClock'")) fs.writeFileSync(app, s.replace(/\s*$/, '\n') + JSON.parse(JSON.stringify(JS)));
};
