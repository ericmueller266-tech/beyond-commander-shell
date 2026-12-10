const fs = require('node:fs');
const path = require('node:path');

// 聊天页右边翻译侧栏加「录音」：录电脑放出来的声音（主程序做，不碰网页），转成文字，再翻成中文。
// 用法：点「开始录制」→ 在聊天里播放语音 → 放完 5 秒自动停（或点「停止」）→ 显示原文和中文，可以复制。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, what] of pairs) {
    if (s.includes(to)) continue;
    if (!s.includes(from)) throw Error(path.basename(file) + ' changed shape (' + what + '); update tools/prepare-listen.cjs');
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareListen(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  const pane = fs.readFileSync(path.join(__dirname, 'assets', 'listen-pane.js'), 'utf8');
  edit(file, [
    ["    const DOCK_TABS = { translate: '翻译设置', replies: '快捷回复' };", "    const DOCK_TABS = { translate: '翻译设置', replies: '快捷回复', listen: '录音转写' };", 'dock tab'],
    ["    if (!['translate', 'replies'].includes(cfg.dockTab)) cfg.dockTab = 'translate';", "    if (!['translate', 'replies', 'listen'].includes(cfg.dockTab)) cfg.dockTab = 'translate';", 'dock tab check'],
    ["    const BT_ICONS = {", "    const BT_ICONS = {\n        mic: ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M19 11a7 7 0 0 1-14 0', 'M12 18v3', 'M8.5 21h7'],", 'icon'],
    ["        railButton('tools', '术语', 'book',", "        railButton('listen', '录音', 'mic', () => openDock('listen'), '录电脑放出来的声音，转成文字并翻成中文（先点开始，再播放语音）');\n        railButton('tools', '术语', 'book',", 'rail button'],
    ["        else { paintMetrics(); if (opts.focus) setTimeout(() => barRefs.draft?.sel.focus(), 0); }",
     "        else if (tabId === 'listen') renderListenPane();\n        else { paintMetrics(); if (opts.focus) setTimeout(() => barRefs.draft?.sel.focus(), 0); }", 'open pane'],
    ["    function closeDock() {", pane + "    function closeDock() {", 'pane code'],
    ["#bt-strip[hidden] { display: none !important; }", "#bt-strip[hidden] { display: none !important; }\n" + fs.readFileSync(path.join(__dirname, 'assets', 'listen-pane.css'), 'utf8').trim(), 'css'],
  ]);
};
