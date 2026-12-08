const fs = require('node:fs');
const path = require('node:path');

// 首页右上角的 AdsPower、比特浏览器两个状态可以点：点开直接填接口地址 / API Key（和设置里的同一个窗口）。
const OLD_ADS = "...(rel.ads ? [eng('AdsPower', e.ads, e.ads ? '已连接，随指挥舱启动和退出' : '没连上，点 ADS 环境会自动启动；或打开并登录后在设置里点“重新检测”')] : []),";
const OLD_BIT = "...(rel.bit ? [eng('比特浏览器', e.bit, e.bit ? '已连接，随指挥舱启动和退出' : '没连上，点比特环境会自动启动；或打开并登录后在设置里点“重新检测”')] : []),";
const NEW_ADS = "...(rel.ads ? [engButton('AdsPower', e.ads, (e.ads ? '已连接，随指挥舱启动和退出' : '没连上，点 ADS 环境会自动启动') + '。点一下填写 API Key' + (s.hasKey ? '（已填写）' : ''), setKey)] : []),";
const NEW_BIT = "...(rel.bit ? [engButton('比特浏览器', e.bit, (e.bit ? '已连接，随指挥舱启动和退出' : '没连上，点比特环境会自动启动') + '。点一下填写本地接口和 API Key', bitSettings)] : []),";
const HELPER_AFTER = "  const eng = (name, ok, text, stateLabel) =>";
const HELPER = "  const engButton = (name, ok, text, onclick) => el('button', { type: 'button', class: 'engine engine-btn' + (ok ? ' ok' : ''), title: name + '：' + text, onclick },\n" +
  "    el('i'), el('b', { text: name }), ok ? null : el('span', { text: '未连接' }));\n";

module.exports = function prepareEngineChips(ui) {
  const file = path.join(ui, 'app.js');
  let source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (source.includes('const engButton =')) return;
  for (const anchor of [OLD_ADS, OLD_BIT, HELPER_AFTER])
    if (source.split(anchor).length !== 2) throw Error('Home engine row changed shape; update tools/prepare-engine-chips.cjs: ' + anchor.slice(0, 40));
  source = source.replace(HELPER_AFTER, HELPER + HELPER_AFTER).replace(OLD_ADS, NEW_ADS).replace(OLD_BIT, NEW_BIT);
  fs.writeFileSync(file, source);
};
