const fs = require('node:fs');
const path = require('node:path');

// 谷歌分身右键「创建桌面快捷方式」：桌面上多一个图标，直接用 Chrome 打开这个分身（不经过指挥舱，卸载指挥舱后保留资料也能用）
module.exports = function prepareChromeShortcut(ui) {
  const file = path.join(ui, 'app.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes("id: 'shortcut'")) return;
  const pairs = [
    ["    w.type === 'chrome' && w.ordinary ? { id: 'setupPatch', icon: I.gear, label: '手动装翻译补丁…' } : null,\n",
     "    w.type === 'chrome' && w.ordinary ? { id: 'setupPatch', icon: I.gear, label: '手动装翻译补丁…' } : null,\n    w.type === 'chrome' ? { id: 'shortcut', icon: I.go, label: '创建桌面快捷方式' } : null,\n"],
    ["  else if (id === 'setupPatch') await setupChromePatch(w.key);\n",
     "  else if (id === 'setupPatch') await setupChromePatch(w.key);\n  else if (id === 'shortcut') await createChromeShortcut(w);\n"],
    ["async function confirmDeleteChrome(w) {",
     `async function createChromeShortcut(w) {
  let r = null;
  try { r = await api.chromeShortcut(w.name); } catch {}
  if (!r || !r.ok) { status((r && r.error) || '没能创建快捷方式。', 'warn'); return; }
  await openModal('已创建桌面快捷方式', [
    el('p', { text: '桌面上的「' + r.file.replace(/\\.lnk$/i, '') + '」会直接用 Chrome 打开这个分身，登录状态都在。' }),
    el('p', { text: '卸载指挥舱时选择保留资料，这个快捷方式照样能用。从快捷方式打开时没有指挥舱的翻译和客户跟进。' }),
    r.open ? el('p', { class: 'warnbox', text: '这个分身现在正在指挥舱里打开着。同一个分身同时只能开一份：要用快捷方式时，先在指挥舱里关掉它。' }) : null,
  ].filter(Boolean), [btn('知道了', () => closeModal(true), 'primary')]);
}
async function confirmDeleteChrome(w) {`],
  ];
  for (const [from, to] of pairs) {
    if (s.split(from).length !== 2) throw Error('app.js changed shape; update tools/prepare-chrome-shortcut.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
};
