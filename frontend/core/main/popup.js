const POPUP_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea';
const POPUP_MSG = '小窗里不能发送中文：请打开完整私信页（Facebook 的 /messages，Instagram 的 /direct）翻译后再发送，或把内容改成外语。';
const popupSurface = () => location.protocol === 'https:' && btSite.popup && !adapter.active();
const popupHintOk = el => {
    const h = ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title'].map(k => el.getAttribute(k) || '').join(' ');
    return /message|消息|訊息|信息|メッセージ|메시지|mensaje|mensagem|nachricht/i.test(h) &&
        !/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(h);
};
function popupEditorAt(target) {
    if (!popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const el = n?.closest(POPUP_EDIT);
    if (!el || nonChat(el) || contactControl(el) || el.closest('[data-tr-owned]') || el.disabled || el.readOnly) return null;
    if (el.parentElement?.closest(POPUP_EDIT)) return null;
    if (!el.isConnected || el.getClientRects().length === 0) return null;
    return popupHintOk(el) ? el : null;
}
const POPUP_SEND = /^(?:send|send message|send now|press enter to send|发送|发送消息|傳送|傳送訊息|送信|送信する|전송|보내기|enviar|envoyer|senden|invia|отправить)$/i;
function popupRoute(target) {
    if (!popupSurface()) return [];
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const b = n?.closest('button,[role="button"]');
    if (!b || b.closest('[data-tr-owned]') || b.getAttribute('aria-disabled') === 'true') return [];
    const labels = [b.getAttribute('aria-label'), b.getAttribute('title'), String(b.innerText || '').trim()];
    for (const c of b.querySelectorAll('svg[aria-label]')) labels.push(c.getAttribute('aria-label'));
    if (!labels.some(s => POPUP_SEND.test(String(s || '').trim()))) return [];
    for (let root = b.parentElement, d = 0; root && root !== document.body && d < 10; root = root.parentElement, d++) {
        const list = [...new Set([...root.querySelectorAll(POPUP_EDIT)].map(popupEditorAt).filter(Boolean))];
        if (list.length) return list;
    }
    return [];
}

// 手动确认仅支持纯文字。引用是否存在只影响手动入口，不参与正文语言判断。
const QUOTE_SEL = '[data-testid*="quote" i],[data-testid*="reply" i],[aria-label*="repl" i],[aria-label*="回复"],[aria-label*="回覆"],[aria-label*="返信"]';
const QUOTE_SKIP = '.message-in,.message-out,[data-message-id],[role="row"],[role="log"],[data-testid="conversation-panel-messages"],[data-tr-owned]';
const REPLY_HEAD = /^(?:replying to|reply to|正在回复|回复|回覆|正在回覆|返信先|返信中|responder a|respondiendo a|répondre à|antworten)/i;
function hasQuote(editor) {
    const er = editor.getBoundingClientRect();
    let root = editor.closest('footer');
    if (!root) { root = editor; for (let i = 0; i < 7 && root.parentElement && root.parentElement !== document.body; i++) root = root.parentElement; }
    const cands = new Set(root.querySelectorAll(QUOTE_SEL));
    for (const el of root.querySelectorAll('div,span,p')) {
        if (el.childElementCount || !el.parentElement) continue;
        const t = (el.textContent || '').trim();
        if (t && t.length < 80 && REPLY_HEAD.test(t)) cands.add(el.parentElement);
    }
    for (const c of cands) {
        if (c.contains(editor) || editor.contains(c) || c.closest(QUOTE_SKIP) || c.matches('button,[role="button"],input,svg')) continue;
        const r = c.getBoundingClientRect();
        // 引用框紧贴在输入框正上方；聊天记录里的引用不算。
        if (!r.width || !r.height || r.bottom > er.top + 8 || er.top - r.bottom > 200 || r.right <= er.left || r.left >= er.right) continue;
        return true;
    }
    return false;
}

// ---- 事件挂接（注册在原有监听器之后；原有监听器已拦下的事件不会到这里） ----
const plainEnter = e => e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) && !e.isComposing && e.keyCode !== 229;
window.addEventListener('keydown', e => {
    if (acceptedEvents.has(e) || e.key !== 'Enter') return;
    const pop = popupEditorAt(e.target);
    if (pop) {
        const editing = e.isComposing || e.keyCode === 229;
        const newline = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
        if (chinese(pop)) { block(e, editing || newline); if (!editing && !newline && !e.repeat) notice(POPUP_MSG); return; }
    }
}, true);
window.addEventListener('keyup', e => {
    if (e.key === 'Enter' && !editingField(e) && chinese(popupEditorAt(e.target))) e.stopImmediatePropagation();
}, true);
window.addEventListener('click', e => {
    if (acceptedEvents.has(e)) return;
    const list = popupRoute(e.target);
    if (list.length) {
        if (list.some(chinese)) { block(e); if (e.detail <= 1) notice(POPUP_MSG); return; }
    }
}, true);

// ---- 调试探针：在页面控制台执行 localStorage['bt-guard-debug']='1' 后刷新，再用 __btGuardProbe() ----
try {
    if (localStorage.getItem('bt-guard-debug') === '1') {
        window.__btGuardProbe = () => {
            const ae = document.activeElement;
            const ed = adapter.editorAt(ae) || popupEditorAt(ae);
            const q = ed ? hasQuote(ed) : null;
            const out = { host: location.hostname, surface: adapter.active() ? 'full' : popupSurface() ? 'popup' : 'none',
                editor: ed ? ed.tagName : null, quote: !!q };
            console.log('[BT-GUARD-PROBE]', out);
            return out;
        };
    }
} catch {}
/* /BEYOND GUARD EXT v1 */
