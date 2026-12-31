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
// #include workspace/deck.js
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
// #include workspace/render-rest.js

// 分组可以折叠（记在本机，下次打开还是折叠的）
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
// #include workspace/sidebar-groups.js
// #include workspace/theme.js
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
// #include workspace/commander-name.js
// #include workspace/client-launch.js

// #include workspace/side-width.js
// #include workspace/search-events.js
// #include workspace/window-events.js


// #include workspace/badge.js
// #include workspace/capture-events.js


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
