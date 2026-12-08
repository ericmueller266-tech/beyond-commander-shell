const fs = require('node:fs');
const path = require('node:path');

// 聊天网页里补丁弹的提示（发送保护没就绪、已拦下中文、网站改版）以前是三种不同的深红色块，和指挥舱的界面不搭。
// 统一成指挥舱的提示样式：深色卡片、圆角、左边一条颜色（等待 = 琥珀色，需要处理 = 红色），字体和指挥舱一样，底部居中。
const BASE = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;max-width:min(560px,calc(100vw - 32px));' +
  'background:rgba(24,28,38,.96);color:#f5f7fb;border-radius:12px;border-left:4px solid ACCENT;box-shadow:0 10px 30px rgba(0,0,0,.28);' +
  'font:13.5px/1.6 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;padding:11px 16px;';
const WAIT = BASE.replace('ACCENT', '#f5a524'), ALERT = BASE.replace('ACCENT', '#f0525f');
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/patch-notice-style.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function patchNoticeStyle(patch) {
  const cs = path.join(patch, 'contentscript');
  edit(path.join(cs, 'wbx-input-lock.js'), [[
    "note.style.cssText = 'position:fixed;bottom:24px;left:20px;background:#8b1d27;color:white;padding:12px;z-index:2147483647;pointer-events:none';",
    "note.style.cssText = '" + WAIT + "bottom:24px;pointer-events:none';"]]);
  edit(path.join(cs, 'wbx-main-send-guard.js'), [[
    "n.style.cssText = 'position:fixed;bottom:92px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#8b1d27;color:white;padding:11px 16px;border-radius:9px;font:14px sans-serif;max-width:90vw';",
    "n.style.cssText = '" + WAIT + "bottom:92px';"]]);
  const tr = path.join(cs, 'wbx-translate.js');
  let s = fs.readFileSync(tr, 'utf8').replace(/\r\n/g, '\n');
  const m = s.match(/n\.id = 'bt-site-changed'; n\.dataset\.trOwned = '1'; n\.setAttribute\('role', 'alert'\);\n\s*n\.style\.cssText = '([^']*)';/);
  if (!m) { if (!s.includes(ALERT)) throw Error('wbx-translate.js changed shape; update tools/patch-notice-style.cjs (site changed notice)'); }
  else s = s.replace(m[0], m[0].replace(m[1], ALERT + 'bottom:96px;z-index:2147483646;padding:14px 16px'));
  s = s.replace("b.style.cssText = 'border:1px solid rgba(255,255,255,.55);background:transparent;color:#fff;border-radius:8px;",
    "b.style.cssText = 'border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#fff;border-radius:8px;");
  fs.writeFileSync(tr, s);
};
