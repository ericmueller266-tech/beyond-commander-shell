/* BEYOND GUARD EXT v2 (UI 5.12): 网站改版保护——聊天输入框没被翻译识别时，禁止把中文原文发出去 */
const SC_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"],input:not([type]),input[type="text"]';
const SC_MSG = '已禁止发送：翻译没有识别到这个聊天输入框，可能是网站改版了。为防止中文原文直接发给客户，请先更新翻译器到最新版本。';
const scHint = el => ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title', 'data-testid', 'name'].map(k => el.getAttribute(k) || '').join(' ');
// 登录和关联设备页面允许正常输入。独立的密码表单不改变其他聊天区的保护状态。
const SC_AUTH_PATH = /^\/(?:login|accounts\/login|signup|register|checkpoint|two_factor|recover|link|landing|code)(?:[/?#]|$)/i;

function scLoginPage(target) {
    if (SC_AUTH_PATH.test(location.pathname)) return true;
    if (passwordForm(target,el=>el.getClientRects().length && !adapter.owned(el))) return true;
    return !!btSite.loginPage?.(adapter.owned);
}
// 手机号、验证码这种框（任何网站）：聊天输入框不会是这样
const SC_AUTH = /phone|手机|手機|电话|電話|telephone|\btel\b|mobile number|verification|验证码|驗證碼|one[- ]time|passcode/i;

function scAuthField(el) {
    if (contactControl(el)) return true;
    const mode = (el.getAttribute('inputmode') || '').toLowerCase(), auto = (el.getAttribute('autocomplete') || '').toLowerCase();
    return mode === 'tel' || mode === 'numeric' || /(?:^|\s)(?:tel|one-time-code)/.test(auto) || SC_AUTH.test(scHint(el));
}
function scBox(target) {
    if (!adapter.active() && !popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const el = n?.closest(SC_EDIT);
    if (!el || nonChat(el) || contactControl(el) || el.closest('[data-tr-owned]') || el.disabled || el.readOnly || el.parentElement?.closest(SC_EDIT)) return null;
    if (adapter.editorAt(el) || popupEditorAt(el)) return null; // 已被翻译接管，正常流程
    if (btSite.ignoreField?.(el)) return null;
    if (adapter.editors().length && !el.closest('[role="dialog"]') && !chatInputArea(el)) return null;
    if (!el.isConnected || !el.getClientRects().length) return null;
    if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"],nav')) return null;
    if (scAuthField(el) || scLoginPage(el)) return null;
    const h = scHint(el);
    if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人|subject|主题|e-?mail|password|密码/i.test(h)) return null;
    if (popupSurface() && !el.closest('[role="dialog"]')) return null;

    return el;
}
const scSendLike = target => {
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const b = n?.closest('button,[role="button"],input[type="submit"]');
    if (!b || b.closest('[data-tr-owned]')) return null;
    const labels = [b.getAttribute('aria-label'), b.getAttribute('title'), String(b.innerText || b.value || '').trim()];
    for (const c of b.querySelectorAll('svg[aria-label],[data-icon],[data-testid]')) labels.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'));
    labels.push(b.getAttribute('data-icon'), b.getAttribute('data-testid'));
    return labels.some(s => POPUP_SEND.test(String(s || '').trim()) || /(?:^|[-_ ])send(?:$|[-_ ])/i.test(String(s || ''))) ? b : null;
};
let scLast = 0;
function scReport(el, why) {
    const info = JSON.stringify({ why, host: location.hostname, path: location.pathname.slice(0, 80), tag: el.tagName.toLowerCase(), hint: scHint(el).slice(0, 160), cls: String(el.className || '').slice(0, 120), parent: String(el.parentElement?.className || '').slice(0, 120) });
    const unhandled = document.dispatchEvent(new CustomEvent('bt-site-changed-v1', { detail: info, cancelable: true }));
    if (unhandled && (why !== 'typing' || Date.now() - scLast > 10000)) notice(SC_MSG);
    scLast = Date.now();
}
