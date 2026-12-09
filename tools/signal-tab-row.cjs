const fs = require('node:fs');
const path = require('node:path');

// 信号（本地 Signal 聊天只有一个标签页时）以前藏掉了标签页那一行，「+」挪到地址栏旁边。
// 用户要求和其他网页一样：标签页那一行照常显示，「+」也回到标签页行里（地址栏旁边那个复制出来的不再显示）。
module.exports = function signalTabRow(appDir) {
  const file = path.join(appDir, 'ui', 'personalize.css');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const line of [
    'html[data-wallpaper] body.single-signal #navRow { display:none }\n',
    'html[data-wallpaper] body.single-signal #signalPlus { display:inline-flex }\n',
  ]) {
    if (!s.includes(line)) { if (s.includes('body.single-signal #navRow') || s.includes('body.single-signal #signalPlus')) throw Error('personalize.css changed shape; update tools/signal-tab-row.cjs'); continue; }
    s = s.replace(line, '');
  }
  fs.writeFileSync(file, s);
};
