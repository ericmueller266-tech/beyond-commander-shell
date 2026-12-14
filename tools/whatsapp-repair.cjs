const fs = require('node:fs');
const path = require('node:path');

// 右键浏览器窗口「修复 WhatsApp 加载」（借鉴另一款工作台）：WhatsApp 网页一直转圈 / 白屏时，
// 只清它自己的后台服务（Service Worker）和网页缓存，登录资料不动，不用重新扫码；清完刷新当前标签页。
// 真正的清理在指挥舱主程序（Core.D_Nav.cs 的 repairWa），这里只加菜单和确认。
const MARK = 'BT_WA_REPAIR_V1';
module.exports = function whatsappRepair(uiDir) {
  const file = path.join(uiDir, 'app.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const swap = (from, to, what) => {
    if (s.split(from).length !== 2) throw Error('whatsapp-repair: 找不到 ' + what);
    s = s.replace(from, () => to);
  };
  swap("    open && !w.ordinary && ['chrome','ads','bit'].includes(w.type) ? { id:'reloadPatch',icon:I.gear,label:'重新载入补丁' } : null,\n",
    "    open && !w.ordinary && ['chrome','ads','bit'].includes(w.type) ? { id:'reloadPatch',icon:I.gear,label:'重新载入补丁' } : null,\n" +
    "    open && ['chrome','ads','bit'].includes(w.type) ? { id:'repairWa',icon:I.gear,label:'修复 WhatsApp 加载（不用重新扫码）…' } : null,   // " + MARK + "\n",
    '右键菜单');
  swap("  else if (id === 'reloadPatch') {\n",
    "  else if (id === 'repairWa') {\n" +
    "    const target=navState?.active;\n" +
    "    if(!target || S.activeId!==w.tabId || navState.tabId!==w.tabId){status('请先切换到这个窗口，并打开 WhatsApp 网页再修复。');return;}\n" +
    "    if(!await confirmBox('修复 WhatsApp 加载？',[el('p',{text:'适用于 WhatsApp 网页一直转圈、白屏、停在加载界面。'}),el('p',{text:'会清理「'+nm(w)+'」里 WhatsApp 网页自己的后台服务和缓存，然后刷新。登录不受影响，不用重新扫码；聊天记录在手机上，也不受影响。未发送的文字请先保存。'})],'修复'))return;\n" +
    "    try{ if(!await api.nav('repairWa',{tabId:w.tabId,target})) status('没能修复：请确认当前标签页是 WhatsApp 网页。','warn'); }catch{ status('没能修复，请刷新网页后重试。','warn'); }\n" +
    "  }\n" +
    "  else if (id === 'reloadPatch') {\n",
    '菜单处理');
  fs.writeFileSync(file, s);
};
