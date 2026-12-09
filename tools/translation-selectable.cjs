const fs = require('node:fs');
const path = require('node:path');

// 气泡里的译文以前整行 pointer-events:none（点击穿透到网站），鼠标选不中、复制不了。
// 只让译文文字本身能选中（按钮照旧），网站其他行为不变。
module.exports = function translationSelectable(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8');
  const old = '.ct-row > span { display: block; }';
  const now = '.ct-row > span { display: block; pointer-events: auto; cursor: text; -webkit-user-select: text; user-select: text; }';
  if (s.includes(now)) return;
  if (!s.includes(old)) throw Error('wbx-translate.js changed shape; update tools/translation-selectable.cjs');
  s = s.replace(old, now);
  fs.writeFileSync(file, s);
};
