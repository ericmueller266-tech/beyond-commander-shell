const fs = require('node:fs');
const path = require('node:path');

// 导出页面结构：把消息编号（data-id）和语音相关属性也带上（数字打码），WhatsApp 改版后才能看出消息编号还在不在、语音消息长什么样。
// 文件开头再写一行：页面上有多少个带 data-id 的消息、多少个 conv-msg 消息行、多少个语音 / 音频元素。
module.exports = function structureExportIds(patch) {
  const file = path.join(patch, 'contentscript/wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const pairs = [
    ["            for (const k of ['role', 'dir', 'contenteditable', 'data-testid', 'data-pagelet', 'data-scope', 'aria-haspopup', 'data-icon', 'type']) {",
     "            for (const k of ['role', 'dir', 'contenteditable', 'data-testid', 'data-id', 'data-pagelet', 'data-scope', 'aria-haspopup', 'data-icon', 'type', 'aria-valuemax']) {"],
    ["'已识别消息：' + candidates().size + ' 条　已翻译：' + records.size + ' 条',",
     "'已识别消息：' + candidates().size + ' 条　已翻译：' + records.size + ' 条',\n            '消息编号：data-id ' + document.querySelectorAll('[data-id]').length + ' 个，conv-msg 行 ' + document.querySelectorAll('[data-testid^=\"conv-msg-\"]').length + ' 个；音频 ' + document.querySelectorAll('audio').length + ' 个，进度条 ' + document.querySelectorAll('[role=\"slider\"]').length + ' 个',"],
  ];
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error('wbx-translate.js changed shape; update tools/structure-export-ids.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
};
