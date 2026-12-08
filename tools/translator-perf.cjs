const fs = require('node:fs');
const path = require('node:path');

// 翻译扫描减负（2026-12 用户反馈 WhatsApp 用起来很卡）。
// 网页一有变化（对方正在输入、已读对勾、时间戳）就会在 0.35 秒内扫一次。以前每次扫描都把聊天里“所有已经翻过的消息”
// 重新读一遍文字（innerText 要算排版；消息里插着译文时还要整个克隆一份再读），长聊天里几百条，一秒好几次。
// 现在：不在屏幕附近、译文还在、设置没变的已翻译消息，这一轮跳过；它们滚回屏幕附近时 IntersectionObserver 会马上触发补扫，
// 那时再核对文字有没有变。已经不在页面里的照样当场清掉。
const OLD = "        for (const [el, r] of records) {\n            const src = el.isConnected ? original(el) : null;";
const NEW = "        for (const [el, r] of records) {\n" +
  "            if (io && ioTargets.has(el) && el.isConnected && !ioNear.has(el) && r.row.isConnected && r.sig === configRev) continue;   // 不在屏幕附近：不读文字\n" +
  "            const src = el.isConnected ? original(el) : null;";

function apply(source) {
  if (source.includes(NEW)) return source;
  if (source.split(OLD).length !== 2) throw Error('Translator scan changed shape; update tools/translator-perf.cjs');
  return source.replace(OLD, NEW);
}
module.exports = function translatorPerf(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  fs.writeFileSync(file, apply(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')));
};
module.exports.apply = apply;
