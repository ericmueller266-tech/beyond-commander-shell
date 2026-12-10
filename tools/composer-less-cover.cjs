const fs = require('node:fs');
const path = require('node:path');

// 客户反馈（WhatsApp）：回车翻译后，输入框上面同时出现“已替换，再按 Enter 发送；Ctrl+Z 撤销”提示条和“中文回翻”框，
// 回翻是好几行的整段中文，把最近的几条消息挡住了（“遮挡太严重，反应快的看不习惯”）。
// 1）中文回翻只占一行（放不下的用省略号），鼠标移上去才展开全文
// 2）“已替换，再按 Enter 发送”只在头 3 次提示（知道怎么用以后不再弹）；“发送前再确认”模式、写入有问题时照旧每次都提示
module.exports = function composerLessCover(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8');
  const cssOld = '#bt-strip .bt-strip-line > span { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.55; }';
  const cssAdd = '\n#bt-strip #ct-reverse { align-items: center; padding: 3px 6px 3px 10px; max-height: none; overflow: hidden; }' +
    '\n#bt-strip #ct-reverse > b { padding-top: 0; }' +
    '\n#bt-strip #ct-reverse > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; line-height: 1.5; }' +
    '\n#bt-strip #ct-reverse:hover { align-items: flex-start; max-height: 132px; overflow: auto; }' +
    '\n#bt-strip #ct-reverse:hover > span { white-space: pre-wrap; overflow-wrap: anywhere; }';
  if (!s.includes('#bt-strip #ct-reverse > span {')) {
    if (!s.includes(cssOld)) throw Error('wbx-translate.js strip CSS changed shape; update tools/composer-less-cover.cjs');
    s = s.replace(cssOld, cssOld + cssAdd);
  }
  const hintOld = "else notify((cfg.sendMode === 'strict' ? '已替换，请核对输入框；按 Ctrl+Z 可撤销' : '已替换，再按 Enter 发送；Ctrl+Z 撤销') + fallbackNote);";
  const hintNew = "else if (cfg.sendMode === 'strict' || fallbackNote || (cfg.replacedHints || 0) < 3) {" +
    " if (cfg.sendMode !== 'strict' && !fallbackNote) { cfg.replacedHints = (cfg.replacedHints || 0) + 1; save(); }" +
    " notify((cfg.sendMode === 'strict' ? '已替换，请核对输入框；按 Ctrl+Z 可撤销' : '已替换，再按 Enter 发送；Ctrl+Z 撤销') + fallbackNote); }";
  if (!s.includes('cfg.replacedHints')) {
    if (!s.includes(hintOld)) throw Error('wbx-translate.js replaced-hint changed shape; update tools/composer-less-cover.cjs');
    s = s.replace(hintOld, hintNew);
  }
  fs.writeFileSync(file, s);
};
