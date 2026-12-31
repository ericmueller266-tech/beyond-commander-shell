'use strict';
const $ = id => document.getElementById(id);
const api = window.bt;
let S = null;

// #include workspace/input-focus.js
bindWorkspaceFocus(document, api, () => S);

// #include workspace/controls.js

// ---------- 显示区位置 → 主进程（被嵌入的浏览器铺满这里）
const host = $('host');
// #include workspace/host-layout.js
const hostLayout = bindHostLayout(host, api, () => S);
const { sendRect } = hostLayout;

// ---------- 渲染
// 显示的名字：自己起的名字优先（Chrome 分身的真名是文件夹名，删除等操作仍然用真名）
const nm = w => (w && (w.alias || w.name)) || '';
const matches = (q, ...parts) => !q || parts.join(' ').toLowerCase().includes(q);
// 有浏览器显示着时，指挥舱不要自己的顶栏：浏览器的标签栏顶到最上面，就是整个窗口的顶栏
function mergedTop(s) {
  if (s.activeId == null || s.navMode) return false;   // R42：用自己的顶栏时，指挥舱顶栏照常显示
  const w = (s.workspaces || []).find(x => x.tabId === s.activeId), x = (s.external || []).find(e => e.id === s.activeId);
  const type = w ? w.type : x ? x.type : '';
  return type === 'chrome' || type === 'ads' || type === 'bit' || type === 'capture';
}
// 侧栏只在显示的内容真的变了才重建（以前每次状态推送——包括切换窗口、来一条新消息——都整表拆掉重建）。
// 只是换了选中的窗口：原地改一下高亮。
let listSig = '', listQuery = null, nowSig = '', activeRow = null;
// Reuse account rows while the user narrows and clears the same search.
const searchRows = new Map();
const iconSig = i => i ? [i.bg || '', i.text || '', i.img ? i.img.length + ':' + i.img.slice(-32) : ''].join('|') : '';
function markActive(list, activeId) {
  if (activeRow && Number(activeRow.dataset.tab) === activeId) return;
  activeRow?.classList.remove('active');
  activeRow = Number.isSafeInteger(activeId) ? list.querySelector('.ws[data-tab="' + activeId + '"]') : null;
  activeRow?.classList.add('active');
}
let lockedId, seenUnread = new Map();
// 侧栏总览仪表：总未读、在线数 / 总数、三路连接灯
let deckSig = '';
// 这台电脑和哪些浏览器有关：连上了、装了、或者列表里已经有它的环境。
// 用户群体里有的只用谷歌、有的用 ADS、有的用比特：不相关的分组、选项、状态灯都不显示（免得像是出了故障）。
function relevance(s) {
  const e = s?.engines || {}, ws = s?.workspaces || [];
  const ads = !!(e.ads || e.adsInstalled || ws.some(w => w.type === 'ads'));
  const bit = !!(e.bit || e.bitInstalled || ws.some(w => w.type === 'bit'));
  const chrome = !!(e.chrome || ws.some(w => w.type === 'chrome')) || (!ads && !bit);   // 什么都没检测到时至少显示谷歌（保底）
  return { chrome, ads, bit };
}
function signalState(e) { return e.signalHealth || { ready: false, label: '检测中' }; }
function renderDeck(s, e) {
  paintClientButton(s);
  const all = [...s.workspaces, ...s.external];
  const unread = all.reduce((a, w) => a + (w.unread || 0), 0), open = s.workspaces.filter(w => w.state === 'open').length + s.external.length;
  const rel = relevance(s);
  const sig = [unread, open, all.length, !!e.chrome, !!e.ads, !!e.bit, signalState(e).label, signalState(e).ready, rel.chrome, rel.ads, rel.bit].join();
  if (sig === deckSig) return;
  deckSig = sig;
  const u = $('dkUnread');
  u.classList.toggle('zero', !unread);
  u.querySelector('b').textContent = unread > 99999 ? '99999+' : String(unread);
  const bc = $('brandCount'); bc.hidden = !unread; bc.textContent = badgeText(unread); bc.title = `${unread} 条未读，点这里回首页看`;   // R28：总未读放在标志旁边
  $('dkLive').querySelector('b').textContent = String(open);
  $('dkLiveText').textContent = `在线 · 共 ${all.length}`;
  $('dkGauge').setAttribute('stroke-dasharray', `${all.length ? Math.round(open / all.length * 100) : 0} 100`);
  // 三个灯：谷歌 Chrome / 指纹浏览器（ADS、比特，用哪个算哪个）/ Signal；和这个用户无关的灯不显示
  const leds = $('dkEng').querySelectorAll('.leds i');
  const fpOk = (!rel.ads || !!e.ads) && (!rel.bit || !!e.bit);
  const shown = [rel.chrome, rel.ads || rel.bit, true], ok = [e.chrome, fpOk, signalState(e).ready];
  leds.forEach((i, k) => { i.hidden = !shown[k]; i.classList.toggle('ok', !!ok[k]); });
  const lines = [rel.chrome ? `谷歌 Chrome：${e.chrome ? '已找到' : '未找到'}` : null, rel.ads ? `AdsPower：${e.ads ? '已连接' : '未连接'}` : null,
    rel.bit ? `比特浏览器：${e.bit ? '已连接' : '未连接'}` : null, `Signal：${signalState(e).label}`].filter(Boolean);
  $('dkEng').title = lines.join('\n');
}
// #include workspace/lock.js

function render(s, selectionOnly = false) {
  if (S && s.layoutEpoch < S.layoutEpoch) return;
  if (!selectionOnly) {
    const muted=new Set(s.mutedBrowsers || []);
    s={...s,workspaces:s.workspaces.map(w=>muted.has(w.key)
      ? {...w,muted:true,actualUnread:w.actualUnread ?? w.unread ?? 0,unread:0} : w)};
  }
  const previousTheme = S?.theme;
  if (S?.activeId !== s.activeId || !s.navMode || s.locked) {
    if (navEditing) $('navAddr').blur();
    if (pinDrag) endPinDrag(false);
  }
  S = s;
  paintNavClock();
  if(s?.lightStartup && document.documentElement.dataset.comfort!=='eco')comfort('eco',true);
  renderLock(s);
  maybeNotice(s);
  if (s.locked) { navViews.clear(); navState = null; }
  else {
    if (!selectionOnly) {
      const live = new Set([...s.workspaces.map(w => w.tabId), ...s.external.map(w => w.id)]);
      for (const id of navViews.keys()) if (!live.has(id)) navViews.delete(id);
    }
    navState = navViews.get(s.activeId) || null;
  }
  const merged = mergedTop(s);
  // 顶部横带只在浏览器显示着时跟它的标签栏同色；首页、AdsPower 客户端用指挥舱自己的颜色。高度保留，切回首页时横带不跳
  if (!merged || previousTheme !== s.theme) for (const k of ['--frame-color', '--frame-ink']) document.body.style.removeProperty(k);
  document.body.classList.toggle('merged', merged);
  document.body.classList.toggle('navmode', !!s.navMode);
  // R47：切到浏览器、顶栏数据还没到时：两排先占好位置（按钮先灰着），数据到了再填，界面不跳
  if (navState && navState.tabId === s.activeId) renderNav(navState); else navPlaceholder(!!s.navMode);
  const e = s.engines;
  renderRest(s, e);  // Report the new host rectangle before rebuilding a long sidebar.
  renderSidebar(s, selectionOnly);
  if (s.activeId !== lockedId) {
    lockedId = s.activeId;
    const a = activeRow;
    if (a) { a.classList.add('locking'); setTimeout(() => a.classList.remove('locking'), 320); }
  }
  if (!selectionOnly) { renderDeck(s, e); checkPendingIcon(s); }
}
// #include workspace/sidebar-list.js
function renderRest(s, e) {
  // Signal
  const signal=signalState(e), row=$('signalRow'), label=$('sigState');
  row.classList.toggle('on', signal.ready);
  if(label.textContent!==signal.label)label.textContent=signal.label;
  const tip='在设置中打开 Signal 账号管理 · ' + signal.label;
  if(row.title!==tip)row.title=tip;

  // 标题栏：当前窗口
  const cur = s.workspaces.find(w => w.tabId != null && w.tabId === s.activeId) || s.external.find(x => x.id === s.activeId);
  const now = $('now');
  const nsig = JSON.stringify(cur ? [cur.type, nm(cur), cur.unread || 0, cur.serial || '', cur.seq || '', iconSig(cur.icon)] : null);
  if (nsig !== nowSig) { nowSig = nsig; now.replaceChildren();
  if (cur) {
    const type = cur.type;
    // append(null) 会把 “null” 当文字插进去：没有的项先过滤掉
    now.append(...[flag(type, nm(cur), 'open', 0, cur.icon), el('span', { class: 'nm', text: nm(cur) }), cur.unread ? paintWorkspaceBadge(el('span', { class: 'now-unread', text: badgeText(cur.unread) + ' 条未读' }), cur.key) : null,
      type === 'chrome' ? el('span', { class: 'pill local', text: LOCAL_NOTE }) : type === 'ads' ? el('span', { class: 'pill ads', text: 'AdsPower' + (cur.serial ? ' 编号 ' + cur.serial : '') }) : type === 'bit' ? el('span', { class: 'pill bit', text: '比特浏览器' + (cur.seq ? ' 编号 ' + cur.seq : '') }) : (KIND[type]?.label || '外部窗口') !== nm(cur) ? el('span', { class: 'pill ext', text: KIND[type]?.label || '外部窗口' }) : null].filter(Boolean));
  } else now.append(el('span', { class: 'nm', text: '首页' }));
  }

  // AdsPower 客户端窗口有最小宽度：切到它时自动收起侧栏，切走时恢复
  const curType = cur ? cur.type : null;
  if (curType !== lastType) { if (curType === 'adsui') setRail(true, true); else if (lastType === 'adsui' && railAuto) setRail(store.get('cmd:rail', false)); lastType = curType; }

  applyTheme(s.theme);
  const showing = s.activeId != null;
  $('home').hidden = showing;
  host.classList.toggle('busy', showing);
  host.classList.toggle('signal-embedded',showing && curType==='signalDesktop');
  // 浏览器已经露出来了：撤掉垫在下面的“窗口载入中”（点进网页、最小化再还原时浏览器换窗口的那一两帧，不再闪出加载动画）
  host.classList.toggle('shown', showing && s.shownId != null && s.shownId === s.activeId);
  if (!showing) renderHome(s);
  // 点了别的窗口（布局编号变了）：马上报位置，浏览器等着它才显示；只是未读数之类变了：下一帧再报，不在这里强制排版
  hostLayout.update(s);
}

// 分组可以折叠（记在本机，下次打开还是折叠的）
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
// #include workspace/sidebar-groups.js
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
function setRail(on, auto = false) {
  if (!auto) store.set('cmd:rail', !!on);
  document.body.classList.toggle('rail', on); railAuto = on && auto;
  $('btnRail').title = on ? '展开侧栏' : '收起侧栏'; $('btnRail').setAttribute('aria-label', $('btnRail').title);
  sendRect();
}
// #include workspace/site-choices.js
// #include workspace/home.js
// #include workspace/api-keys.js
// #include workspace/local-model.js
const stat = (n, label, cls = '') => el('span', { class: 'stat' + (cls ? ' ' + cls : '') }, el('b', { text: String(n) }), el('span', { text: label }));
// 信号强度：按对数算（128 条和 3 条都看得出长短）
function signalBar(n, max) {
  const i = el('i'); i.style.setProperty('--p', String(Math.max(.04, Math.log1p(n) / Math.log1p(Math.max(1, max)))));
  return el('span', { class: 'ui-bar', 'aria-hidden': 'true' }, i);
}

// ---------- 首页声呐：每个窗口一个目标点。外圈黄铜刻度上刻着分组名；有未读的发红光，运行中的发青光，关着的是暗点
// #include workspace/scope.js
const renderScope = createWorkspaceScope({ $, el, nm, openOrSelect });
// #include workspace/workspace-menu.js

// #include workspace/display.js

// ---------- 弹窗（打开时暂时隐藏嵌入的浏览器，否则会被它挡住）
// #include workspace/dialogs.js
const dialogs = bindWorkspaceDialogs($, api);
function openModal(...args) { return dialogs.openModal(...args); }
function closeModal(value) { dialogs.closeModal(value); }
const btn = (text, onclick, kind) => el('button', { class: 'btn' + (kind ? ' ' + kind : ''), text, onclick });
const confirmBox = (title, body, okText, danger = false) =>
  openModal(title, body, [btn('取消', () => closeModal(false)), btn(okText, () => closeModal(true), danger ? 'danger' : 'primary')]);

function confirmGreenSwitch(name) {
  return confirmBox('切换绿色模式并刷新？', [
    el('p',{text:(name ? '「'+name+'」' : '所有窗口')+'中模式发生变化的网页将刷新。未发送的文字和附件可能丢失，请先保存。'}),
    el('p',{text:'开启后仅保留窗口管理，翻译和中文发送保护都会关闭。关闭绿色模式后请等发送保护就绪。'})
  ],'确认并刷新');
}

const badName = v => (!v ? '请填写名称' : v.length > 60 ? '名称太长了' : /[<>:"/\\|?*]/.test(v) ? '不能包含 \\ / : * ? " < > | 这些字符' : /[. ]$/.test(v) ? '结尾不能是空格或点' : '');
function field(label, value = '', placeholder = '') {
  const input = el('input', { type: 'text', value, placeholder, spellcheck: 'false', 'aria-label': label });
  return { input, node: el('label', { class: 'field' }, el('span', { text: label }), input) };
}

// #include workspace/add-workspace.js
// #include workspace/managed-browsers.js

// #include workspace/workspace-icons.js

// #include workspace/workspace-actions.js
// #include workspace/general-settings.js
// #include workspace/welcome.js

// #include workspace/signal-settings.js
// #include workspace/settings-layout.js
// #include workspace/translation-settings.js
// #include workspace/settings.js
const defaultCommanderName = '出海指挥舱';
function showCommanderName(value) {
  const name = (typeof value === 'string' && value.trim()) || defaultCommanderName;
  $('commanderName').textContent = name;
  $('lockTitle').textContent = name + '已锁定';
  document.title = name;
  api.syncCommanderName?.(name);
  $('btnHome').title = name + ' · 回到首页（右键改名）';
}
async function editCommanderName() {
  const saved = store.get('cmd:displayName', '');
  const f = field('指挥舱名称', saved, defaultCommanderName);
  f.input.maxLength = 40;
  f.input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); closeModal(f.input.value); }
  });
  const value = await openModal('修改指挥舱名称', [f.node, el('p', {text:'应用到指挥舱、桌面快捷方式、任务栏和托盘。清空并保存即可恢复默认名称。'})], [
    btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value), 'primary')
  ]);
  if (typeof value !== 'string') return;
  const name = value.trim();
  try { localStorage.setItem('cmd:displayName', JSON.stringify(name)); }
  catch { status('名称未保存，请检查本机存储空间。', 'warn'); return; }
  showCommanderName(name);
}
showCommanderName(store.get('cmd:displayName', ''));
$('btnHome').oncontextmenu = e => { e.preventDefault(); void editCommanderName(); };
$('btnHome').onclick = () => api.select(null);
$('dkUnread').onclick = () => api.select(null);   // 点总未读：回首页看待处理
$('dkUnread').onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); api.select(null); } };
$('btnAdsUi').onclick = () => {
  // 用 ADS 的打开 AdsPower；只用比特的打开比特浏览器（只用谷歌的看不到这个按钮）
  if (!relevance(S).ads && relevance(S).bit) { status('正在打开比特浏览器…'); return api.bitEditor(); }
  status(S?.external.some(x => x.type === 'adsui' && x.id === S.activeId) ? '正在重新收进 AdsPower 窗口…' : '正在找 AdsPower 客户端窗口…'); api.adsEditor();
};
// 左下角按钮跟着用户群体变：ADS 设置 / 比特设置 / 不显示
function paintClientButton(s) {
  const b = $('btnAdsUi'), rel = relevance(s), label = rel.ads ? 'ADS 设置' : rel.bit ? '比特设置' : '';
  b.hidden = true;   // R51：按你的要求去掉侧栏左下角这个按钮（AdsPower / 比特浏览器直接在它们自己的程序里打开）
  if (!label || b.dataset.label === label) return;
  b.dataset.label = label;
  const text = [...b.childNodes].reverse().find(n => n.nodeType === 3 && n.textContent.trim());
  if (text) text.textContent = label;
  b.title = rel.ads ? '打开 AdsPower 客户端，在里面改代理和指纹' : '打开比特浏览器，在里面改代理和指纹';
}
$('btnCapture').onclick = capture;
$('signalRow').onclick = signalSettings;
$('btnSettings').onclick = settings;
$('btnTheme').onclick = () => requestTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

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
function clearWorkspaceSearch() {
  const input = $('search');
  input.value = '';
  if (S) renderSidebar(S, true);
  input.focus();
}
$('search').addEventListener('input', () => { if (S) renderSidebar(S, true); });
$('search').addEventListener('keydown', ev => {
  if (!S || S.locked || !$('modalRoot').hidden || !ev.target.value.trim() || ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
  if (ev.key === 'Escape') { ev.preventDefault(); clearWorkspaceSearch(); return; }
  if (ev.key !== 'ArrowDown' && ev.key !== 'Enter') return;
  const rows = $('list').querySelectorAll('.ws');
  if (ev.key === 'ArrowDown' && rows.length) { ev.preventDefault(); rows[0].focus(); }
  if (ev.key === 'Enter' && rows.length === 1) { ev.preventDefault(); rows[0].click(); }
});
$('wMin').onclick = () => api.win('min');
$('wMax').onclick = () => api.win('max');
$('wClose').onclick = askQuit;
document.querySelector('.titlebar').addEventListener('dblclick', ev => { if (ev.target.closest('input, button, form, .winctl')) return; api.win('max'); });
api.on('state', st => { document.body.classList.toggle('no-round', st?.roundWindow === false); document.body.classList.toggle('g-compat', st?.compatDisplayOn === true); render(st); });
api.on('selection', delta => {
  if (S && delta.layoutEpoch < S.layoutEpoch) return;
  const id = delta.activeId;
  if (!S || S.locked || (id != null && !S.workspaces.some(w => w.tabId === id) && !S.external.some(w => w.id === id))) {
    api.requestState(); return;
  }
  // The host acknowledges placement separately. With the same account,
  // geometry and navbar, only the loading indicator can have changed.
  if (id != null && id === S.activeId && delta.layoutEpoch === S.layoutEpoch && delta.navMode === S.navMode) {
    S = { ...S, shownId: delta.shownId };
    host.classList.toggle('shown', delta.shownId === id);
    return;
  }
  render({ ...S, activeId: id, navMode: delta.navMode, layoutEpoch: delta.layoutEpoch, shownId: delta.shownId }, true);
});
api.on('toast', t => status(t.text, t.kind));
api.on('maximized', m => {
  document.body.classList.toggle('win-max', !!m);   // R51：最大化时不画外圈玻璃边、四角也是直的
  $('wMax').innerHTML = m ? '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y="2.5" width="7" height="7"/><path d="M2.5 2.5V.5h7v7h-2"/></svg>' : '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9"/></svg>';
  $('wMax').title = m ? '还原指挥舱' : '最大化指挥舱';
  $('wMax').setAttribute('aria-label', $('wMax').title);
});
api.on('askQuit', askQuit);
api.state().then(s => {
  if (!s) return;
  document.body.classList.toggle('no-round', s.roundWindow === false);
  document.body.classList.toggle('g-compat', s.compatDisplayOn === true);
  render(s);
  sendRect();
  window.chrome?.webview?.postMessage?.({c:'__uiReady'});
});


// ---------- 任务栏角标：主进程报总未读数，这里画一个红色圆形数字，交回去显示在任务栏图标上
function drawBadge(n) {
  if (!n) return null;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#e5484d'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.stroke();
  const t = n > 99 ? '99+' : String(n);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${t.length > 2 ? 12 : t.length > 1 ? 16 : 19}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
  g.fillText(t, 16, 17);
  return c.toDataURL('image/png');
}
// R59b：浏览器换成独立窗口 / 拖动、缩放指挥舱的那一下，显示区盖上加载动画；画出来以后告诉主进程可以换了
api.on('imeCover', c => {
  const n = $('imeCover');
  if (!c) { n.hidden = true; return; }
  if (!n.firstChild) n.append(el('div', { class: 'g-load', 'aria-hidden': 'true' },
    el('div', { class: 'g-bar' }, el('i'), el('i'), el('i'), el('b')),
    el('div', { class: 'g-lines' }, el('span'), el('span'), el('span'), el('span'), el('span'))));
  n.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => api.coverShown(c.id)));
});
api.on('themeCommit', payload => {
  if(!payload||!Number.isSafeInteger(payload.token))return;
  if(payload.state)render(payload.state);else applyTheme(payload.theme);
  requestAnimationFrame(()=>{
    // Finish only CSS transitions under the loading page, so the sidebar and
    // shared caption do not keep fading independently after it is removed.
    if(typeof CSSTransition==='function')for(const animation of document.getAnimations?.()||[]){
      if(animation instanceof CSSTransition)try{animation.finish();}catch{}
    }
    requestAnimationFrame(()=>api.themePainted(payload.token));
  });
});
$('btnRail2').onclick = () => $('btnRail').click();
api.on('unreadTotal', n => { api.setBadge(drawBadge(n), n); });


// #include workspace/context-menu.js
const {ctxMenu, closeMenu} = bindContextMenu({api, el, svg, I});

// #include workspace/navigation.js

// #include workspace/updates.js

// ── 顶栏时间：每个浏览器分别设置显示哪个时区 ──
// #include workspace/nav-clock.js
const paintNavClock = bindNavClock({
  $, store, svg, ctxMenu,
  browserKey: () => S?.navMode && !S.locked && S.activeId != null
    ? S.workspaces.find(x => x.tabId === S.activeId)?.key : null
});
