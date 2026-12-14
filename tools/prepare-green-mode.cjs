const fs = require('node:fs');
const path = require('node:path');

// 绿色模式（只多开，不往网页里放任何指挥舱脚本）的界面：
// - 设置 → 窗口：全局开关「绿色模式（只多开）」
// - 右键账号 → 绿色模式：跟随全局 / 开 / 关（单个窗口例外）
// - 首页卡片：绿色模式的窗口标一个「绿色」小标签
// 指挥舱那边见 src/Core/Core.R2_Inject.cs（greenFor / applyGreen）和 M_Ipc.cs（setGreenMode）。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(mark || to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-green-mode.cjs: ' + from.slice(0, 80));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareGreenMode(appDir) {
  const ui = path.join(appDir, 'ui');
  edit(path.join(ui, 'app.js'), [
    // 首页卡片的小标签
    ["// R56：首页标出“随指挥舱启动”的窗口（右键窗口 → 随指挥舱启动 可以改）\nfunction autoTag(w) {",
     "// 绿色模式：单独设置过的按单独设置，否则跟随全局\nfunction greenOf(w) { const o = S?.greenOverrides; return o && Object.prototype.hasOwnProperty.call(o, w.key) ? o[w.key] === true : S?.greenMode === true; }\n" +
     "function greenTag(w) {\n  if (!['chrome', 'ads', 'bit', 'signal', 'signalDesktop'].includes(w.type) || !greenOf(w)) return null;\n" +
     "  return el('span', { class: 'bg-tag green-mode', text: '绿色', title: '绿色模式：只多开，网页里不放翻译、发送前检查等指挥舱功能（右键窗口可以改）' });\n}\n" +
     "// R56：首页标出“随指挥舱启动”的窗口（右键窗口 → 随指挥舱启动 可以改）\nfunction autoTag(w) {", 'function greenOf(w)'],
    ["on ? bgTag(w) : null,autoTag(w))", "on ? bgTag(w) : null,autoTag(w),greenTag(w))"],
    ["s.bgModes?.[w.key], s.bgLevels?.[w.key], s.autoLaunch?.[w.key]];", "s.bgModes?.[w.key], s.bgLevels?.[w.key], s.autoLaunch?.[w.key], greenOf(w)];"],
    // 右键菜单
    ["    ['chrome', 'ads', 'bit', 'signal'].includes(w.type) ? { id: 'autoLaunch', icon: I.gear, label: '随指挥舱启动', checked: !!S.autoLaunch?.[w.key] } : null,\n",
     "    ['chrome', 'ads', 'bit', 'signal'].includes(w.type) ? { id: 'autoLaunch', icon: I.gear, label: '随指挥舱启动', checked: !!S.autoLaunch?.[w.key] } : null,\n" +
     "    // 绿色模式（只多开）：这个窗口单独设置，或跟随设置里的全局开关\n" +
     "    ['chrome', 'ads', 'bit', 'signal', 'signalDesktop'].includes(w.type) ? (() => { const own = !!S.greenOverrides && Object.prototype.hasOwnProperty.call(S.greenOverrides, w.key); return { icon: I.gear, label: '绿色模式：' + (greenOf(w) ? '开' : '关') + (own ? '' : '（跟随全局）'), sub: [\n" +
     "      { id: 'green:follow', label: '跟随全局设置（现在' + (S.greenMode ? '开' : '关') + '）', checked: !own },\n" +
     "      { id: 'green:on', label: '开：只多开，网页里不放任何指挥舱功能', checked: own && S.greenOverrides[w.key] === true },\n" +
     "      { id: 'green:off', label: '关：照常带翻译、发送前检查、客户跟进', checked: own && S.greenOverrides[w.key] === false },\n" +
     "    ] }; })() : null,\n", "id: 'green:follow'"],
    ["  else if (id === 'autoLaunch') await api.setAutoLaunch(w.key, !S.autoLaunch?.[w.key]);\n",
     "  else if (id && id.startsWith('green:')) await api.setGreenMode({ key: w.key, value: id === 'green:on' ? true : id === 'green:off' ? false : null });\n" +
     "  else if (id === 'autoLaunch') await api.setAutoLaunch(w.key, !S.autoLaunch?.[w.key]);\n", "id.startsWith('green:')"],
    // 设置 → 窗口：全局开关
    ["  restore.addEventListener('change', () => api.setRestore(restore.checked));\n",
     "  restore.addEventListener('change', () => api.setRestore(restore.checked));\n" +
     "  const green = el('input', { type: 'checkbox', checked: S?.greenMode === true, 'aria-label': '绿色模式（只多开）' });\n" +
     "  green.addEventListener('change', () => api.setGreenMode({ global: green.checked }));\n", "const green = el('input'"],
    ["el('small', { text: '自动启动上次的分身保持在线，不自动切换当前页面。' })),\n",
     "el('small', { text: '自动启动上次的分身保持在线，不自动切换当前页面。' })),\n" +
     "      el('label', { class: 'setrow' }, el('b', { text: '绿色模式（只多开）' }), green, el('small', { text: '打开后，浏览器网页里不放指挥舱的任何脚本：没有翻译、发送前中文检查、客户跟进、语音转写和指挥舱通知，只保留多开和窗口管理。这个开关管所有窗口（会清掉以前单独设置过的）；之后个别窗口想例外，右键窗口 → 绿色模式 单独设置。新网页立即生效。已打开的网页请保存草稿后手动刷新。' })),\n",
     "text: '绿色模式（只多开）' }), green"],
  ]);
  edit(path.join(ui, 'glass.css'), [
    [".tile .t-sub .bg-tag.auto-launch { color: #9a5b00; background: rgba(240, 160, 30, .15); }\n",
     ".tile .t-sub .bg-tag.auto-launch { color: #9a5b00; background: rgba(240, 160, 30, .15); }\n" +
     ".tile .t-sub .bg-tag.green-mode { color: #0b7a3b; background: rgba(30, 170, 90, .14); }\n" +
     ":root[data-theme=\"dark\"] .tile .t-sub .bg-tag.green-mode { color: #6ee7a0; background: rgba(40, 200, 110, .16); }\n", '.bg-tag.green-mode'],
  ]);
};
