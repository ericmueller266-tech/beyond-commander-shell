const fs = require('node:fs');
const path = require('node:path');

// 电脑安全（启动排查、Defender 状态、外部连接黑名单、远程桌面提醒）已从指挥舱移除：
// 设置页里对应的整段也拿掉，不再留下点了没反应的按钮。
module.exports = function removeSecurityUi(ui) {
  const file = path.join(ui, 'app.js');
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const section = /^    el\('div', \{ class: 'set-sec' \}, el\('h4', \{text:'电脑安全'\}\),\n[\s\S]*?(?=^    lockSection\(\),\n)/m;
  if (!section.test(source)) {
    if (source.includes("'电脑安全'") && source.includes('securityRow()')) throw Error('Settings security section changed shape; update tools/remove-security-ui.cjs');
    return;
  }
  const updated = source.replace(section, '');
  if (updated.includes('securityRow(),') || updated.includes("closeModal('network')")) throw Error('Security settings are still reachable');
  fs.writeFileSync(file, updated);
};
