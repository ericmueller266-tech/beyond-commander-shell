const fs = require('node:fs');
const path = require('node:path');

// 发送保护误拦：
// 1. 聊天网站上认不出的输入框（群名、个人简介、备注、对话内搜索……）以前一律锁死：打字、粘贴都不行，按回车还弹“可能改版了”。
//    改成：随便打字、粘贴；只有框里有中文、而且要发出去（回车、点发送、提交）的那一下才拦并提示。
// 2. 发送保护还没加载好的那几秒，以前整页点什么、按什么都锁。改成：只拦输入框里按回车、点发送按钮、提交表单，其余照常。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/send-guard-relax.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function sendGuardRelax(patch) {
  const cs = path.join(patch, 'contentscript');
  edit(path.join(cs, 'wbx-main-send-guard.js'), [
    ["function unknownFields(root) {\n    return [...root.querySelectorAll(SC_EDIT)].map(scBox).filter(Boolean);\n}",
     "// 认不出的输入框：只有里面有中文时才算危险（没中文的群名、简介、搜索随便用）\nfunction unknownFields(root) {\n    return [...root.querySelectorAll(SC_EDIT)].map(scBox).filter(el => el && chinese(el));\n}",
     "map(scBox).filter(el => el && chinese(el))"],
    ["function lockUnknown(e) {\n    if (e.type.startsWith('key') && e.key !== 'Enter') return;\n    const el = scBox(eventTarget(e));\n    if (!el) return;\n",
     "function lockUnknown(e) {\n    // 只管回车（要发出去的那一下）；打字、粘贴、拖放都不拦\n    if (!e.type.startsWith('key') || e.key !== 'Enter' || (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey)) return;\n    const el = scBox(eventTarget(e));\n    if (!el || !chinese(el)) return;\n",
     "// 只管回车（要发出去的那一下）；打字、粘贴、拖放都不拦"],
    // 聊天输入框认得出来（网站没改版）时，别处的框（资料、设置、群名、搜索）不是聊天框；WhatsApp 的左右抽屉、聊天列表也不是
    ["    if (adapter.editorAt(el) || popupEditorAt(el)) return null; // 已被翻译接管，正常流程\n",
     "    if (adapter.editorAt(el) || popupEditorAt(el)) return null; // 已被翻译接管，正常流程\n" +
     "    if (location.hostname === 'web.whatsapp.com' && el.closest('[data-testid^=\"drawer-\"],[data-testid=\"chatlist-header\"],#side,#pane-side')) return null;\n" +
     "    if (adapter.editors().length && !el.closest('footer,[data-testid*=\"compose\"],[role=\"dialog\"]')) return null;\n",
     "if (adapter.editors().length && !el.closest('footer,[data-testid*=\"compose\"],[role=\"dialog\"]')) return null;"],
  ]);
  edit(path.join(cs, 'wbx-input-lock.js'), [
    ["    function ready(name) {",
     "    // 保护没就绪时只拦“会把内容发出去”的操作：输入框里按回车、点发送按钮、提交表单\n" +
     "    const SEND_WORDS = /send|发送|傳送|送信|enviar|envoyer|senden|invia|보내기|전송/i;\n" +
     "    function sendLike(target) {\n" +
     "        const b = target?.closest?.('button,[role=\"button\"],input[type=\"submit\"]');\n" +
     "        if (!b) return false;\n" +
     "        const words = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-icon'), b.getAttribute('data-testid'), b.value, b.textContent];\n" +
     "        for (const c of b.querySelectorAll('[aria-label],[data-icon],[data-testid],title')) words.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'), c.tagName === 'title' ? c.textContent : '');\n" +
     "        return b.matches('input[type=\"submit\"],button[type=\"submit\"]') || words.some(w => SEND_WORDS.test(String(w || '').slice(0, 80)));\n" +
     "    }\n" +
     "    function risky(e, target) {\n" +
     "        if (e.type === 'submit') return true;\n" +
     "        if (e.type.startsWith('key')) return e.key === 'Enter' && !(e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) && !!target?.closest?.('[contenteditable]:not([contenteditable=\"false\"]),textarea,input,[role=\"textbox\"]');\n" +
     "        if (/^(?:pointer|mouse|touch|click)/.test(e.type)) return sendLike(target);\n" +
     "        return false;\n" +
     "    }\n" +
     "    function ready(name) {", "function risky(e, target)"],
    ["        if (e.cancelable) e.preventDefault();\n        e.stopImmediatePropagation();\n        const lockText",
     "        if (!risky(e, target)) return;\n        if (e.cancelable) e.preventDefault();\n        e.stopImmediatePropagation();\n        const lockText", "if (!risky(e, target)) return;"],
    ["        const lockText = hostOk ? '发送保护尚未就绪，聊天操作已锁住。请等待加载或刷新此页。'",
     "        const lockText = hostOk ? '发送保护还在加载，这条先没发出去（打字不受影响）。稍等几秒再发；一直这样就刷新此页。'", "这条先没发出去"],
    ["'与指挥舱的连接断开了，聊天操作已锁住，防止中文误发。",
     "'与指挥舱的连接断开了，这条先没发出去，防止中文误发。", "这条先没发出去，防止中文误发"],
  ]);
};
