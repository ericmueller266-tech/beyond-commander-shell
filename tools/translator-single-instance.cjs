const fs = require('node:fs');
const path = require('node:path');

// 同一个网页里只跑一份翻译。翻译脚本原来只在自己的隔离环境里防重复（globalThis.__btLoaded），
// 另一个隔离环境（没搬完数据的旧扩展、后台补装）再放一份时两份都会跑：每条消息翻两遍（两排、译文还略有不同），
// 两份都拦回车和发送按钮、互相等，结果怎么都发不出去（POF 2026-12 用户反馈）。
// 改成和中文发送守卫一样“问一声”：发一个可取消的 DOM 事件（DOM 事件各个隔离环境都收得到），已经在跑的那份把它取消。
const PING = 'bt-translator-ping-v1';
const PROLOGUE =
  "if (!document.dispatchEvent(new Event('" + PING + "', { cancelable: true }))) return;\n" +
  "document.addEventListener('" + PING + "', e => { if (globalThis.__btLoaded?.translate !== 'failed') e.preventDefault(); }, true);\n";
const ANCHOR = "if ((globalThis.__btLoaded ||= {}).translate && globalThis.__btLoaded.translate !== 'failed') return;\n";

function apply(source) {
  if (source.includes(PING)) return source;
  if (source.split(ANCHOR).length !== 2) throw Error('Translator start changed shape; update tools/translator-single-instance.cjs');
  return source.replace(ANCHOR, ANCHOR + PROLOGUE);
}

module.exports = function translatorSingleInstance(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  fs.writeFileSync(file, apply(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')));
};
module.exports.apply = apply;
module.exports.PING = PING;
