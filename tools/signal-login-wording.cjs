const fs = require('node:fs');
const path = require('node:path');

// Signal 打开页（login.html）：这是 Signal 启动、同步时的过渡页，已登录的账号准备好就自动进聊天；只有没登录过的账号才在这里出二维码。
// 以前不管哪种情况都写着「连接你的 Signal / 扫描二维码」，打开已有账号也像是让你重新扫码。改成：
//   等待时：「正在打开 Signal」+ 正在启动并同步，完成后自动进入聊天；
//   真的出二维码（或要确认设备名）时：才显示「连接你的 Signal」和扫码说明；
//   等了 45 秒还没进去：提示点右下角托盘里带编号的 Signal 图标，打开官方窗口看看。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-login-wording.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function signalLoginWording(app) {
  const pub = path.join(app, 'public');
  const html = path.join(pub, 'login.html');
  let h = fs.readFileSync(html, 'utf8');
  h = h.replace(/<title>[^<]*<\/title>/, '<title>出海指挥舱 · Signal</title>');
  fs.writeFileSync(html, h);
  edit(html, [
    ['<h1>连接你的 Signal</h1><p>在手机 Signal 中打开「设置 → 已关联设备」，扫描下方二维码。</p>',
     '<h1 id="loginTitle">正在打开 Signal</h1><p id="loginLead">Signal 正在启动并同步消息，完成后自动进入聊天。</p>'],
    ['<p class="hint">扫码后如出现设备名称或同步选项，请在此页确认。完成后自动进入聊天。</p>',
     '<p class="hint" id="loginHint" hidden>扫码后如出现设备名称或同步选项，请在此页确认。完成后自动进入聊天。</p>'],
  ]);
  edit(path.join(pub, 'login.js'), [
    ["  $('status').textContent = data.stage === 'qr' ? '请用手机扫码' : data.stage === 'linking' ? '请完成下方 Signal 登录步骤' : '正在启动或同步，请稍候…';",
     "  const linking = data.stage === 'qr' || data.stage === 'linking';\n" +
     "  if (!linking && !waitingSince) waitingSince = Date.now();\n" +
     "  if (linking) waitingSince = 0;\n" +
     "  const slow = !linking && Date.now() - waitingSince > 45000;\n" +
     "  $('loginTitle').textContent = linking ? '连接你的 Signal' : '正在打开 Signal';\n" +
     "  $('loginLead').textContent = linking ? '在手机 Signal 中打开「设置 → 已关联设备」，扫描下方二维码。'\n" +
     "    : slow ? '等了比较久还没进去：点屏幕右下角托盘里带编号的 Signal 图标，打开官方窗口看看是不是卡在登录或更新界面。'\n" +
     "    : 'Signal 正在启动并同步消息，完成后自动进入聊天。';\n" +
     "  $('loginHint').hidden = !linking;\n" +
     "  document.title = linking ? '出海指挥舱 · Signal 扫码' : '出海指挥舱 · Signal';\n" +
     "  $('status').textContent = data.stage === 'qr' ? '请用手机扫码' : data.stage === 'linking' ? '请完成下方 Signal 登录步骤' : '正在启动或同步，请稍候…';"],
    ["let timer, disposed = false, busy = false, signature = '', failures = 0, reading = false;",
     "let timer, disposed = false, busy = false, signature = '', failures = 0, reading = false, waitingSince = 0;"],
  ]);
};
