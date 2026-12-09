const fs = require('node:fs');
const path = require('node:path');

// Signal 面板（Signal-web/panel.html）：工作台「新建账号」打开 /?bind=new → 直接为这个浏览器添加新账号（显示扫码页）；
// /?bind=1 照旧列出账号让你选（工作台「打开已有账号」）。用法：node tools/signal-panel-entry.cjs <Signal-web 文件夹>
const dir = process.argv[2];
if (!dir) throw Error('usage: node tools/signal-panel-entry.cjs <Signal-web folder>');
const file = path.join(dir, 'panel.html');
const raw = fs.readFileSync(file, 'utf8');
const crlf = raw.includes('\r\n');
let s = raw.replace(/\r\n/g, '\n');
const from = "try{storageReady();if(new URLSearchParams(location.search).has('bind'))await choose();else await check();}";
const to = "try{storageReady();const bindMode=new URLSearchParams(location.search).get('bind');if(bindMode==='new'){localStorage.removeItem(key);await createFresh();}else if(bindMode!==null)await choose();else await check();}";
if (!s.includes(to)) {
  if (s.split(from).length !== 2) throw Error('panel.html changed shape; update tools/signal-panel-entry.cjs');
  s = s.replace(from, to);
  fs.writeFileSync(file, crlf ? s.replace(/\n/g, '\r\n') : s);
}
console.log('signal panel entry ready');
