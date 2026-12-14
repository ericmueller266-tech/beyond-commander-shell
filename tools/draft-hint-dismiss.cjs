const fs = require('node:fs');
const path = require('node:path');

// 「已替换，再按 Enter 发送；Ctrl+Z 撤销」这类提示：消息发出去（输入框清空）或换了聊天以后就收起，
// 不再在空输入框上方挂满 6 秒。
const MARK = 'BT_DRAFT_HINT_DISMISS_V1';
module.exports = function draftHintDismiss(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const anchor = " : '已替换，再按 Enter 发送；Ctrl+Z 撤销') + fallbackNote);\n";
  if (s.split(anchor).length !== 2) throw Error('draft-hint-dismiss: 找不到替换提示');
  const watch = "            { // " + MARK + "\n" +
    "                const hint=toast?.textContent,box=el;\n" +
    "                const tick=()=>{if(!toast||toast.hidden||toast.textContent!==hint)return;if(!box.isConnected||!value(box).trim()){toast.hidden=true;clearTimeout(toastTimer);return;}setTimeout(tick,250);};\n" +
    "                setTimeout(tick,250);\n" +
    "            }\n";
  const start = "            else notify((cfg.sendMode==='shortcut'?";
  const at = s.indexOf(start), end = s.indexOf(anchor);
  if (at < 0 || end < at || s.slice(at, end).includes('\n')) throw Error('draft-hint-dismiss: 提示那一行变了');
  const line = s.slice(at, end + anchor.length);
  // 只在真的弹了这条提示时才盯：改成 else { notify(...); 盯着输入框 }
  s = s.slice(0, at) + '            else {\n    ' + line.replace(/^ +else /, '            ') + watch + '            }\n' + s.slice(end + anchor.length);
  fs.writeFileSync(file, s);
};
