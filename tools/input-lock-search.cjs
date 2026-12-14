const fs = require('node:fs');
const path = require('node:path');

// 发送保护还没就绪（或和指挥舱断开）时会先锁住“会发出去的操作”。以前连搜索框里按 Enter 也锁，
// 搜聊天、搜消息都用不了。搜索框、聊天列表里的输入框不会发消息，放行。
const MARK = 'BT_INPUT_LOCK_SEARCH_V1';
module.exports = function inputLockSearch(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-input-lock.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const from = `&& !!target?.closest?.('[contenteditable]:not([contenteditable="false"]),textarea,input,[role="textbox"]');`;
  if (s.split(from).length !== 2) throw Error('input-lock-search: 找不到回车判断');
  s = s.replace(from, () => `&& !!target?.closest?.('[contenteditable]:not([contenteditable="false"]),textarea,input,[role="textbox"]') &&
            // ${MARK}：搜索框不算
            !target.closest('[role="search"],#side,#pane-side,input[type="search"],[aria-label*="search" i],[aria-label*="搜索"],[aria-label*="搜尋"],[placeholder*="search" i],[placeholder*="搜索"],[placeholder*="搜尋"],[data-testid*="search" i]');`);
  fs.writeFileSync(file, s);
};
