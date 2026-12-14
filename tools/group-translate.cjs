const fs = require('node:fs');
const path = require('node:path');

// 群聊消息翻译开关（借鉴另一款工作台）：群聊消息多、翻译费额度，关掉后 WhatsApp 群聊里的消息不自动翻译，私聊照常。
// 只认 WhatsApp（它的聊天编号能明确看出是不是群：@g.us）；其他网站认不准，开关对它们不起作用。
// 翻译侧栏「偏好」里有开关；设置 → 翻译设置 里也能一次统一到所有浏览器。
const MARK = 'BT_GROUP_TRANSLATE_V1';
module.exports = function groupTranslate(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const swap = (from, to, what) => {
    if (s.split(from).length !== 2) throw Error('group-translate: 找不到 ' + what);
    s = s.replace(from, () => to);
  };
  swap("    let scanRound = 0;\n    function scan() {\n        if (cfg.bubble === 'off' || document.hidden) return;\n",
    "    // " + MARK + "：当前是不是 WhatsApp 群聊（问页面世界当前聊天编号，1 秒内复用）\n" +
    "    let groupSeen = { at: 0, group: false };\n" +
    "    function inGroupChat() {\n" +
    "        if (location.hostname !== 'web.whatsapp.com') return false;\n" +
    "        if (Date.now() - groupSeen.at < 1000) return groupSeen.group;\n" +
    "        let id = '';\n" +
    "        const take = e => { if (!id && typeof e.detail === 'string') id = e.detail; };\n" +
    "        document.addEventListener('bt-wa-active-chat', take);\n" +
    "        try { document.dispatchEvent(new Event('bt-wa-active-chat-ask')); } finally { document.removeEventListener('bt-wa-active-chat', take); }\n" +
    "        groupSeen = { at: Date.now(), group: /@g\\.us(?:\\||$)/.test(id) };\n" +
    "        return groupSeen.group;\n" +
    "    }\n" +
    "    let scanRound = 0;\n    function scan() {\n        if (cfg.bubble === 'off' || document.hidden) return;\n" +
    "        if (cfg.groupTranslate === false && inGroupChat()) return;\n",
    '消息扫描');
  swap("        check('livePreview', '边打边翻译', '停止输入约半秒后预览译文，按当前设置的翻译键使用。', true, () => { clearPreview(); schedulePreview(); });\n",
    "        check('livePreview', '边打边翻译', '停止输入约半秒后预览译文，按当前设置的翻译键使用。', true, () => { clearPreview(); schedulePreview(); });\n" +
    "        check('groupTranslate', '群聊消息翻译', '关掉后，WhatsApp 群聊里的消息不自动翻译（私聊照常），省翻译额度。', true, () => { groupSeen.at = 0; scan(); });\n",
    '偏好开关');
  fs.writeFileSync(file, s);
};
