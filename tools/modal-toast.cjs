const fs = require('node:fs');
const path = require('node:path');

// 设置等弹窗开着时，指挥舱的提示（“绿色模式已开启……”之类）原来只写在弹窗后面的状态栏里，看不见，像是点了没反应。
// 现在弹窗开着时，提示同时浮在弹窗上面（底部居中），8 秒后消失。
const MARK = 'BT_MODAL_TOAST_V1';
module.exports = function modalToast(uiDir) {
  const file = path.join(uiDir, 'app.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (!s.includes(MARK)) {
    const from = "function status(text, kind = 'info') {\n";
    if (s.split(from).length !== 2) throw Error('modal-toast: 找不到 status()');
    s = s.replace(from, () => from +
      "  // " + MARK + "：弹窗开着时提示浮在弹窗上面\n" +
      "  const mr = document.getElementById('modalRoot');\n" +
      "  if (mr && mr.hidden === false && text) {\n" +
      "    let f = document.getElementById('modalToast');\n" +
      "    if (!f) { f = document.createElement('div'); f.id = 'modalToast'; f.setAttribute('role', 'status'); document.body.append(f); }\n" +
      "    f.textContent = text; f.className = 'modal-toast ' + kind; f.hidden = false;\n" +
      "    clearTimeout(f._t); f._t = setTimeout(() => { f.hidden = true; }, 8000);\n" +
      "  }\n");
    fs.writeFileSync(file, s);
  }
  const css = path.join(uiDir, 'app.css');
  let c = fs.readFileSync(css, 'utf8');
  if (!c.includes(MARK)) {
    c += '\n/* ' + MARK + ' */\n' +
      '.modal-toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 70; max-width: min(560px, calc(100vw - 48px)); padding: 10px 16px; border-radius: 12px; ' +
      'background: var(--ds-text, #1f2329); color: var(--ds-surface, #fff); font-size: 13px; line-height: 1.5; box-shadow: 0 8px 28px rgba(0,0,0,.22); pointer-events: none; }\n' +
      '.modal-toast[hidden] { display: none; }\n.modal-toast.warn { background: #b3261e; color: #fff; }\n';
    fs.writeFileSync(css, c);
  }
};
