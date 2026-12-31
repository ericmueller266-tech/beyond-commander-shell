function translatorReady() {
    return !document.dispatchEvent(new Event('bt-strict-translator-ready', {cancelable:true}));
}
function manualContext(editor, button) {
    if (!translatorReady() || !editor?.isConnected || adapter.editors().length !== 1 ||
        adapter.route(button)?.editor !== editor || draftConflict(editor) || !chinese(editor)) return null;
    if (button.dispatchEvent(new Event('bt-verify-manual-intent',{bubbles:true,cancelable:true}))) return null;
    const scope = editor.closest('form,footer,[role="dialog"]') || editor.parentElement;
    if (hasQuote(editor) || scope?.querySelector('[data-testid*="attachment-preview" i],[data-testid*="media-preview" i]') ||
        [...(scope?.querySelectorAll('input[type="file"]') || [])].some(field => field.files?.length)) return null;
    return true;
}
document.addEventListener('bt-review-single-body', e => {
    const editor = adapter.editorAt(e.target), button = editor && adapter.buttonFor(editor);
    if (!button) return;
    const context = manualContext(editor,button);
    if (!context) return notice('无法核实正文或保护状态。手动发送仅支持纯文字。');
    e.preventDefault();
},true);
const forbidden = /[\p{Script=Han}\u2E80-\u2FDF\u3001-\u3003\u3005-\u3011\u3014-\u301F\u3030\u303D\u3100-\u312F\u31A0-\u31BF\u31C0-\u31EF\uFE10-\uFE1F\uFE30-\uFE6F\uFF01-\uFF60]/u;
// No persistent DOM switch can authorize another message.
// BT_CANTONESE_V1：汉字需逐次核对目标语言和正文，回车还须核对同一个按键事件。
const yueApproved = el => !el.dispatchEvent(new Event('bt-verify-translated-han', {bubbles:true, cancelable:true}));
function draftConflict(el) {
    // Use the same strict DOM and optional model checks as the host.
    return readSendEditor(el)==null;
}
const chinese = el => !!el && (draftConflict(el) || (forbidden.test(adapter.text(el)) && !yueApproved(el)));
let timer;
function notice(message = '已阻止中文原文发送；翻译模块尚未响应，请检查翻译工具是否已加载。') {
    if (!document.body) return;
    let n = document.getElementById('bt-main-guard-alert');
    if (!n) {
        n = document.createElement('div'); n.id = 'bt-main-guard-alert';
        n.setAttribute('data-tr-owned', 'true'); n.setAttribute('role', 'status');
        n.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;max-width:min(560px,calc(100vw - 32px));background:rgba(24,28,38,.96);color:#f5f7fb;border-radius:12px;border-left:4px solid #f5a524;box-shadow:0 10px 30px rgba(0,0,0,.28);font:13.5px/1.6 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;padding:11px 16px;bottom:92px';
        document.body.appendChild(n);
    }
    n.textContent = message; n.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => n.hidden = true, 5000);
}
