const fs = require('node:fs');
const path = require('node:path');

// 桌宠可以调得更大：大小滑块上限从 144 提到 240（大屏幕上桌宠太小，用户要求）。
// 主程序 CommanderPet.cs 同步放宽到 240，窗口宽度跟着桌宠变宽。
module.exports = function preparePetSize(appDir) {
  const file = path.join(appDir, 'ui', 'personalize.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of [
    ["['size',36,144]", "['size',36,240]"],
    ["slider('大小','size',36,144)", "slider('大小','size',36,240)"],
  ]) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error('personalize.js changed shape; update tools/prepare-pet-size.cjs: ' + from);
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
};
