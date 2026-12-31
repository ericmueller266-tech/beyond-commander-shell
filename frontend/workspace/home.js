const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
// 首页：先看哪里有人在等你回复（按未读数从多到少），再是全部窗口。添加窗口的选项只在还没有窗口时摊开。
function tickClock() {
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  $('today').replaceChildren(el('span', { text: `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}` }), el('b', { text: `${p2(d.getHours())}:${p2(d.getMinutes())}` }));
}
setInterval(() => { if (!$('home').hidden) tickClock(); }, 15000);
// R55：首页“全部窗口”里每个打开的浏览器窗口后面标出后台运行方式：保持活跃 / 自动省电 / 深度静默，
// 正在省电或已静默时再加“中”字样。右键窗口 → 后台运行 可以改。
function bgTag(w) {
  if (!['chrome', 'ads', 'bit', 'signal'].includes(w.type) || currentWorkspace()?.bgSaver === false || currentWorkspace()?.bgSaverReady === false) return null;
  const mode = currentWorkspace()?.bgModes?.[w.key] || 'auto', level = currentWorkspace()?.bgLevels?.[w.key] || 'normal';
  const text = mode === 'keep' ? '保持活跃' : mode === 'deep' ? (w.frozen ? '已冻结' : level === 'deep' ? '已静默' : '深度静默') : (level === 'saving' ? '省电中' : '自动省电');
  return el('span', { class: 'bg-tag ' + (mode === 'keep' ? 'keep' : mode === 'deep' ? 'deep' : 'auto') + (level !== 'normal' ? ' now' : ''), text, title: '后台运行方式（右键窗口 → 后台运行 可以改）' });
}
// 绿色模式：单独设置过的按单独设置，否则跟随全局
function greenOf(w) { const o = currentWorkspace()?.greenOverrides; return o && Object.prototype.hasOwnProperty.call(o, w.key) ? o[w.key] === true : currentWorkspace()?.greenMode === true; }
function greenTag(w) {
  if (!['chrome', 'ads', 'bit', 'signal', 'signalDesktop'].includes(w.type) || !greenOf(w)) return null;
  return el('span', { class: 'bg-tag green-mode', text: '绿色', title: '绿色模式：只多开，网页里不放翻译、发送前检查等指挥舱功能（右键窗口可以改）' });
}
// R56：首页标出“随指挥舱启动”的窗口（右键窗口 → 随指挥舱启动 可以改）
function autoTag(w) {
  if (!currentWorkspace()?.autoLaunch?.[w.key]) return null;
  return el('span', { class: 'bg-tag auto-launch', text: '随启动', title: '随指挥舱启动（右键窗口可以改）' });
}
const homeTiles = new Map();
function renderHomeTiles(tiles, s) {
  const grid = $('allTiles');
  if (!tiles.length) {
    homeTiles.clear();
    if (!grid.firstElementChild?.classList.contains('tiles-empty')) grid.replaceChildren(el('p', {class:'tiles-empty', text:'还没有窗口。'}));
    return;
  }
  const keyOf = w => w.key ?? w.id;
  const keys = new Set(tiles.map(keyOf));
  for (const [key, tile] of homeTiles) if (!keys.has(key)) { tile.node.remove(); homeTiles.delete(key); }
  if (grid.firstElementChild?.classList.contains('tiles-empty')) grid.firstElementChild.remove();
  let cursor = grid.firstElementChild;
  for (const w of tiles) {
    const key = keyOf(w);
    let tile = homeTiles.get(key);
    if (!tile) {
      tile = {node:el('button'), fields:[]};
      tile.node.onclick = () => openOrSelect(tile.workspace);
      tile.node.oncontextmenu = ev => { ev.preventDefault(); const item = tile.workspace; item.key ? wsMenu(item) : extMenu(item); };
      homeTiles.set(key,tile);
    }
    tile.workspace = w;
    const on = w.state === 'open', starting = w.state === 'starting';
    const name = nm(w), sub = on ? '运行中' : starting ? '正在打开…' : subText(w);
    const fields = [name, sub, w.state, w.type, w.unread, w.icon?.img, w.icon?.text, w.icon?.bg, !!w.icon, w.frozen,
      s.bgSaver, s.bgSaverReady, s.bgModes?.[w.key], s.bgLevels?.[w.key], s.autoLaunch?.[w.key], greenOf(w)];
    if (fields.some((value, i) => value !== tile.fields[i])) {
      tile.fields = fields;
      const button = paint(tile.node,w.type);
      button.className = 'tile ' + (on ? 'open' : starting ? 'starting' : 'closed');
      button.title = name;
      button.replaceChildren(...[flag(w.type,name,w.state,w.unread || 0,w.icon,w.key),
        el('span',{class:'t-text'},el('span',{class:'t-name',text:name}),el('span',{class:'t-sub' + (on ? ' on' : ''),text:sub},on ? bgTag(w) : null,autoTag(w),greenTag(w))),
        paintWorkspaceBadge(countPill(w.unread || 0), w.key)].filter(Boolean));
    }
    if (tile.node !== cursor) grid.insertBefore(tile.node,cursor);
    cursor = tile.node.nextElementSibling;
  }
}
function renderHome(s) {
  tickClock();
  // R54e：右键“关闭此浏览器通知”的窗口，首页的未读总数、“待处理”、“最多的是”都不再算它（以前首页特意把它的未读又加了回来）
  const all = [...s.workspaces, ...s.external.map(x => ({ ...x, state: 'open', tabId: x.id }))];
  const waiting = all.filter(w => (w.unread || 0) > 0).sort((a, b) => b.unread - a.unread);
  const total = waiting.reduce((a, w) => a + w.unread, 0);
  const openN = s.workspaces.filter(w => w.state === 'open').length + s.external.length;
  const menuFor = w => ev => { ev.preventDefault(); w.key ? wsMenu(w) : extMenu(w); };
  const h1 = $('homeTitle'); h1.className = total ? '' : 'clear';
  const exact = n => (n > 99999 ? '99999+' : String(n));   // 首页地方够：写实际数字，不写 99+
  h1.replaceChildren(...(total ? [el('span', { class: 'n', text: exact(total) }), el('span', { class: 'u', text: '条未读消息' })]
    : [el('span', { class: 'u', text: !all.length ? '添加第一个窗口' : openN ? '没有未读消息' : '选一个窗口开始' })]));
  const top = waiting[0];
  $('heroSub').replaceChildren(...(total ? ['来自 ', el('b', { text: String(waiting.length) }), ' 个窗口，最多的是「', el('b', { text: nm(top) }), '」']
    : [!all.length ? `${[relevance(s).chrome && '谷歌分身', relevance(s).ads && 'AdsPower 环境', relevance(s).bit && '比特环境'].filter(Boolean).join('、')}都能收进来，所有消息在这里一眼看完。` : openN ? `${openN} 个窗口在线，暂时没有人在等你回复。` : '点下面任意一个窗口就能打开。']));
  $('heroStats').replaceChildren(...[
    stat(openN, '运行中', openN ? 'live' : ''),
    relevance(s).chrome ? stat(s.workspaces.filter(w => w.type === 'chrome').length, '谷歌分身') : null,
    relevance(s).ads ? stat(s.workspaces.filter(w => w.type === 'ads').length, 'ADS 环境') : null,
    relevance(s).bit ? stat(s.workspaces.filter(w => w.type === 'bit').length, '比特环境') : null,
    s.external.length ? stat(s.external.length, '外部窗口') : null].filter(Boolean));
  renderScope(s, menuFor);
  $('unreadSum').textContent = waiting.length ? String(waiting.length) : '';
  $('unreadList').replaceChildren(...(waiting.length ? waiting.map(w => paint(el('button', { class: 'unread-item', title: `打开「${nm(w)}」`, onclick: () => openOrSelect(w), oncontextmenu: menuFor(w) },
      flag(w.type, nm(w), 'open', 0, w.icon), el('span', { class: 'ui-name' }, el('b', { text: nm(w) }), el('small', { text: subText(w) })),
      signalBar(w.unread, waiting[0].unread), paintWorkspaceBadge(el('span', { class: 'ui-count', title: `${w.unread} 条未读`, text: exact(w.unread) }), w.key), svg('M9 5.5l6.5 6.5L9 18.5')), w.type))
    : [el('div', { class: 'all-clear' }, svg(...I.check), el('span', { text: openN ? '开着的窗口都没有未读消息。' : '还没有打开的窗口，在下面点一个就能打开。' }))]));
  const order = { open: 0, starting: 1, closed: 2 };
  const tiles = all.slice().sort((a, b) => (order[a.state] ?? 2) - (order[b.state] ?? 2) || a.name.localeCompare(b.name, 'zh'));
  $('allSum').textContent = all.length ? String(all.length) : '';
  renderHomeTiles(tiles, s);
  // 还一个窗口都没有：只摊开“从这里开始”的三个选项，其它空的区块先不显示
  $('homeStart').hidden = all.length > 0;
  for (const id of ['secUnread', 'secAll', 'heroStats']) $(id).hidden = !all.length;
  if (!all.length) $('homeChoices').replaceChildren(...choiceButtons(v => v.startsWith('site:') ? newChrome(v.slice(5)) : v === 'signalWeb' ? addSignalDesktop(true) : v === 'signalDesktop' ? addSignalDesktop() : v === 'chrome' ? newChrome() : v === 'adsNew' ? newAds() : v === 'bitNew' ? newBit() : v === 'bit' ? addBit() : addAds()));
  const e = s.engines;
  const engButton = (name, ok, text, onclick) => el('button', { type: 'button', class: 'engine engine-btn' + (ok ? ' ok' : ''), title: name + '：' + text, onclick },
    el('i'), el('b', { text: name }), ok ? null : el('span', { text: '未连接' }));
  const eng = (name, ok, text, stateLabel) => el('span', { class: 'engine' + (ok ? ' ok' : ''), title: name + '：' + text }, el('i'), el('b', { text: name }), stateLabel || !ok ? el('span', { text: stateLabel || '未连接' }) : null);
  const rel = relevance(s);
  $('engines').replaceChildren(
    ...(rel.chrome ? [eng('谷歌 Chrome', e.chrome, e.chrome ? '已找到' : '没找到，装好后在设置里点“重新检测”')] : []),
    ...(rel.ads ? [engButton('AdsPower', e.ads, (e.ads ? '已连接，随指挥舱启动和退出' : '没连上，点 ADS 环境会自动启动') + '。点一下填写 API Key' + (s.hasKey ? '（已填写）' : ''), setKey)] : []),
    ...(rel.bit ? [engButton('比特浏览器', e.bit, (e.bit ? '已连接，随指挥舱启动和退出' : '没连上，点比特环境会自动启动') + '。点一下填写本地接口和 API Key', bitSettings)] : []),
    hyChip(e.hy),
    el('button', { class: 'engine engine-btn' + (signalState(e).ready ? ' ok' : ''), type: 'button', onclick: signalSettings, title: '在设置中打开 Signal 账号管理' },
      el('i'), el('b', { text:'信号网页端' }), el('span', { text:signalState(e).label })),
    aiKeysChip());
  for(const chip of $('engines').children){
    if(!chip.classList.contains('ok')&&!chip.classList.contains('ai-keys-chip')&&chip.querySelector('span')?.textContent==='未连接')chip.classList.add('engine-attention');
  }
}
