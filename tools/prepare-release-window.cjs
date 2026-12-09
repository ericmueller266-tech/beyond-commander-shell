const fs = require('node:fs');
const path = require('node:path');

// 右键「释放窗口」/「收回指挥舱」（见 src/Core/Core.W4_Release.cs）
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-release-window.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareReleaseWindow(ui) {
  edit(path.join(ui, 'app.js'), [
    // 左侧图标右下角：释放出去的显示一个空心小圈
    ["    : state === 'open' ? el('span', { class: 'state' }) : state === 'starting' ? el('span', { class: 'state starting' }) : null;",
     "    : state === 'open' ? el('span', { class: 'state' }) : state === 'starting' ? el('span', { class: 'state starting' }) : state === 'released' ? el('span', { class: 'state released', title: '已释放成独立窗口' }) : null;"],
    ["    open ? { id: 'close', icon: I.close, label: '关闭窗口…' } : null,\n",
     "    open ? { id: 'close', icon: I.close, label: '关闭窗口…' } : null,\n" +
     "    open && ['chrome', 'ads', 'bit'].includes(w.type) && !w.ordinary ? { id: 'release', icon: I.go, label: '释放成独立窗口…' } : null,\n" +
     "    w.state === 'released' ? { id: 'reclaim', icon: I.go, label: '收回指挥舱' } : null,\n"],
    ["  else if (id === 'shortcut') await createChromeShortcut(w);\n",
     "  else if (id === 'shortcut') await createChromeShortcut(w);\n" +
     "  else if (id === 'release') await releaseWindow(w);\n" +
     "  else if (id === 'reclaim') { status('正在收回「' + nm(w) + '」…'); await api.reclaimWs(w.key); }\n"],
    ["async function createChromeShortcut(w) {",
     `async function releaseWindow(w) {
  const go = await openModal('释放成独立窗口', [
    el('p', { text: '「' + nm(w) + '」会从指挥舱里拿出来，变成桌面上一个普通的浏览器窗口，登录状态都在。' }),
    el('p', { text: '独立窗口里没有翻译、中文发送保护和客户跟进。要用时在左侧点它（或右键「收回指挥舱」），会先关掉外面那个窗口再收回来，补丁全部恢复，客户跟进等资料都还在。' }),
  ], [btn('取消', () => closeModal(false)), btn('释放', () => closeModal(true), 'primary')]);
  if (!go) return;
  status('正在释放「' + nm(w) + '」…');
  try { await api.releaseWs(w.key); } catch {}
}
async function createChromeShortcut(w) {`],
  ]);
  const css = path.join(ui, 'app.css');
  if (!fs.readFileSync(css, 'utf8').includes('.state.released')) fs.appendFileSync(css, `
/* 释放成独立窗口的：图标右下角空心小圈 */
.flag .state.released, .side .ws .flag .state.released { right: -2px; bottom: -2px; width: 11px; height: 11px; border-radius: 50%; border: 2px solid var(--ds-secondary, #8a94a6); background: var(--side, #fff); box-shadow: none; }
.ws.released .name { opacity: .75; }
`);
};
