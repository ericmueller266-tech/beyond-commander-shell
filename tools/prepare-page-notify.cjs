const fs = require('node:fs');
const path = require('node:path');

// 网页通知改由指挥舱弹出：
//   contentscript/bt-notify-main.js（网页环境）接住网页的 Notification，发 bt-page-notify；
//   inject/bt-runtime.js（隔离环境）把它交给指挥舱（op: notify，见 src/Core/Core.W5_Notify.cs）；
//   指挥舱在右下角弹自己的通知，点了切到这个窗口，再发 bt-page-notify-click 让网页打开对应聊天。
const SITES = ['https://web.whatsapp.com/*', 'https://www.messenger.com/*', 'https://www.facebook.com/*', 'https://www.instagram.com/*', 'https://instagram.com/*',
  'https://voice.google.com/*', 'https://www.textnow.com/*', 'https://web.snapchat.com/*', 'https://www.snapchat.com/web*', 'https://www.pof.com/*', 'https://pof.com/*',
  'http://127.0.0.1/*'];
module.exports = function preparePageNotify(patch) {
  fs.copyFileSync(path.join(__dirname, 'assets', 'patch-js', 'bt-notify-main.js'), path.join(patch, 'contentscript', 'bt-notify-main.js'));
  const mf = path.join(patch, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (!m.content_scripts.some(g => (g.js || []).includes('contentscript/bt-notify-main.js'))) {
    m.content_scripts.push({ matches: SITES, js: ['contentscript/bt-notify-main.js'], run_at: 'document_start', world: 'MAIN', all_frames: false });
    fs.writeFileSync(mf, JSON.stringify(m, null, 2) + '\n');
  }
  const rt = path.join(patch, 'inject', 'bt-runtime.js');
  let s = fs.readFileSync(rt, 'utf8').replace(/\r\n/g, '\n');
  const mark = '// 网页通知交给指挥舱弹';
  if (!s.includes(mark)) {
    const at = '// ---------- chrome.runtime.lastError ----------';
    if (s.split(at).length !== 2) throw Error('bt-runtime.js changed shape; update tools/prepare-page-notify.cjs');
    s = s.replace(at, mark + "（contentscript/bt-notify-main.js 发出；只认最上层页面）\n" +
      "if (TOP) document.addEventListener('bt-page-notify', e => {\n" +
      "  let d; try { d = JSON.parse(e.detail); } catch { return; }\n" +
      "  if (d && typeof d.id === 'number' && typeof d.title === 'string') host('notify', d, 10000).catch(() => {});\n" +
      "});\n\n" + at);
    fs.writeFileSync(rt, s);
  }
};
