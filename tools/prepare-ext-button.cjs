const fs = require('node:fs');
const path = require('node:path');

// 指挥舱顶栏的「扩展」按钮（拼图）：列出这个浏览器装的扩展，点名字弹出扩展自己的弹窗；弹不出来就显示原生顶栏。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-ext-button.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
const PUZZLE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h2.2a1.3 1.3 0 1 1 2.6 0H13v3.2a1.3 1.3 0 1 0 0 2.6V13.5H9.8a1.3 1.3 0 1 0-2.6 0H3V9.8a1.3 1.3 0 1 1 0-2.6V4.5a2 2 0 0 1 2-2z"/></svg>';
module.exports = function prepareExtButton(ui) {
  edit(path.join(ui, 'index.html'), [[
    '<button class="nav-btn nav-native" id="navNative"',
    '<button class="nav-btn nav-ext" id="navExt" title="扩展程序" aria-label="扩展程序">' + PUZZLE + '</button>\n        <button class="nav-btn nav-native" id="navNative"',
    'id="navExt"']]);
  edit(path.join(ui, 'app.js'), [
    ["  $('navNew').disabled = !v.supported;\n",
     "  $('navNew').disabled = !v.supported;\n  if ($('navExt')) $('navExt').disabled = !v.supported;\n", "$('navExt').disabled"],
    ["$('navNative').onclick = () => api.nav('native',{tabId:S.activeId});\n",
     `$('navNative').onclick = () => api.nav('native',{tabId:S.activeId});
// 扩展按钮：菜单开在按钮下面
let extBusy = false;
$('navExt').onclick = async () => {
  const tabId = S.activeId; if (extBusy || !navState || navState.tabId !== tabId) return;
  extBusy = true;
  try {
    let list = null;
    try { list = await api.nav('extensions', {tabId}); } catch {}
    if (S.activeId !== tabId) return;
    const r = $('navExt').getBoundingClientRect();
    ctxPoint = { x: Math.round(r.left), y: Math.round(r.bottom + 2) };
    // 开着的在前、能点；关着的灰着标“已关闭”（到“管理扩展程序”里打开）
    const items = Array.isArray(list) && list.length
      ? list.map(x => x.off ? { id: 'off:' + x.id, label: x.name + '（已关闭）', enabled: false } : { id: 'ext:' + x.id, label: x.name })
      : [{ id: 'none', label: Array.isArray(list) ? '这个浏览器没有装带按钮的扩展' : '读不到扩展列表', enabled: false }];
    const pick = await ctxMenu([...items, { sep: true }, { id: 'manage', icon: I.gear, label: '管理扩展程序（打开 / 关闭扩展）' },
      { id: 'native', icon: I.gear, label: navState?.nativeBar ? '藏起原生顶栏' : '显示原生顶栏（在原生的拼图里操作）' }]);
    if (pick === 'manage') return api.nav('extManage', {tabId});
    if (pick === 'native') return api.nav('native', {tabId});
    if (!pick || !pick.startsWith('ext:') || S.activeId !== tabId) return;
    const x = list.find(e => 'ext:' + e.id === pick);
    status('正在打开「' + x.name + '」…');
    const res = await api.nav('extOpen', {tabId, id: x.id, popup: x.popup || ''});
    if (res && res.ok) status('');
    else status('「' + x.name + '」不能从这里直接打开，已显示原生顶栏：点右上角的拼图图标找到它。', 'warn');
  } finally { extBusy = false; }
};
`, "$('navExt').onclick"],
  ]);
};
