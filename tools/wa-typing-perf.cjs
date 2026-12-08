const fs = require('node:fs');
const path = require('node:path');

// 打字卡（WhatsApp 最明显，其他网站一样）：每按一个键，翻译补丁都会
// 1. 重新在整页找一遍输入框、对每个候选框算样式（getComputedStyle 会逼浏览器重算样式）；
// 2. 把输入框里的字变化当成“聊天内容变了”，350 毫秒后把所有气泡扫一遍。
// 改成：还在同一个聊天、同一个输入框里打字时直接用已知的输入框（换聊天、换输入框照旧重新找）；输入框自己的变化不触发扫气泡。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/wa-typing-perf.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function waTypingPerf(patch) {
  edit(path.join(patch, 'contentscript/wbx-translate.js'), [
    ["    document.addEventListener('input', e => {\n        if (own(e.target) || writing) return;\n        const el = sync(e.target);\n",
     "    document.addEventListener('input', e => {\n        if (own(e.target) || writing) return;\n        // 同一个聊天、同一个输入框里继续打字：不用整页重新找输入框\n        const el = editor?.isConnected && editor.contains(e.target) && stamp(editor) === context ? editor : sync(e.target);\n",
     "editor?.isConnected && editor.contains(e.target) && stamp(editor) === context ? editor : sync(e.target)"],
    ["                if (own(m.target) || churnOnly(m.target)) return false;\n",
     "                if (own(m.target) || churnOnly(m.target)) return false;\n                if (editor && editor.contains(m.target)) return false;   // 输入框里打字不是新消息，不用扫气泡\n",
     "if (editor && editor.contains(m.target)) return false;"],
  ]);
};
