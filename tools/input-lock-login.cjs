const fs = require('node:fs');
const path = require('node:path');

// WhatsApp 登录页（扫码 / 手机号登录）不是聊天页：以前只要页面上有任何输入框就算聊天页，
// 点“在此浏览器上保持登录状态”之类也会被锁住，弹红色的“发送保护尚未就绪，聊天操作已锁住”。
// 改成：看得到聊天列表或聊天窗口（#side / #pane-side / #main）才算聊天页；输入框都在它们里面。
const OLD = "if (host === 'web.whatsapp.com') return !!document.querySelector('#side,#pane-side,#main,[contenteditable=\"true\"],[role=\"textbox\"],textarea');";
const NEW = "if (host === 'web.whatsapp.com') return !!document.querySelector('#side,#pane-side,#main');";
module.exports = function inputLockLogin(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-input-lock.js');
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (source.includes(NEW)) return;
  if (source.split(OLD).length !== 2) throw Error('Input lock changed shape; update tools/input-lock-login.cjs');
  fs.writeFileSync(file, source.replace(OLD, NEW));
};
