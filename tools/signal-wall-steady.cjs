const fs = require('node:fs');
const path = require('node:path');

// 切回 Signal 窗口时壁纸被竖着拉伸一下：多传一个“显示区域的高/宽”，Signal 页面里壁纸全部按页面宽度换算（见 Core.SignalWallpaper.cs）。
module.exports = function signalWallSteady(ui) {
  const file = path.join(ui, 'personalize.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const from = 'const geometry=[p.surface,w/box.width,h/box.height,box.left/box.width,box.top/box.height];';
  const to = 'const geometry=[p.surface,w/box.width,h/box.height,box.left/box.width,box.top/box.height,box.height/box.width];';
  if (s.includes(to)) return;
  if (s.split(from).length !== 2) throw Error('personalize.js changed shape; update tools/signal-wall-steady.cjs');
  fs.writeFileSync(file, s.replace(from, to));
};
