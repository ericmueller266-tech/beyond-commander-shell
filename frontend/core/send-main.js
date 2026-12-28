const acceptedEvents = new WeakSet();

function translatorReady() {
    return !document.dispatchEvent(new Event('bt-strict-translator-ready', {cancelable:true}));
}
function manualContext(editor, button) {
    if (!translatorReady() || !editor?.isConnected || adapter.editors().length !== 1 ||
        adapter.route(button)?.editor !== editor || draftConflict(editor) || !chinese(editor)) return null;
    if (button.dispatchEvent(new Event('bt-verify-manual-intent',{bubbles:true,cancelable:true}))) return null;
    const scope = editor.closest('form,footer,[role="dialog"]') || editor.parentElement;
    if (quoteInfo(editor).nodes.length || scope?.querySelector('[data-testid*="attachment-preview" i],[data-testid*="media-preview" i]') ||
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
function block(e, preserveDefault = false) {
    if (editingField(e)) return;
    if (!preserveDefault && e.cancelable) e.preventDefault();
    e.stopImmediatePropagation();
}

// A candidate can still be Latin text. Some IMEs end composition before the
// Enter keyup or omit the flag on its keydown. Keep the default IME action.
let composingEditor = null, justCommitted = null, commitAt = 0, candidateKey = null;
const chatEditor = target => adapter.editorAt(target) || popupEditorAt(target) || scBox(target);
window.addEventListener('compositionstart', e => {
    composingEditor = chatEditor(e.target); justCommitted = null; candidateKey = null;
}, true);
window.addEventListener('compositionend', e => {
    justCommitted = chatEditor(e.target); commitAt = Date.now(); composingEditor = null;
}, true);
window.addEventListener('focusout', () => {
    composingEditor = justCommitted = candidateKey = null;
}, true);
window.addEventListener('input', e => {
    if (composingEditor && e.isComposing === false && e.inputType !== 'insertCompositionText') composingEditor = null;
}, true);
window.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (!e.isComposing && e.keyCode !== 229 && !composingEditor && !candidateKey && !justCommitted) return;
    const editor = chatEditor(e.target);
    if (!editor) return;
    if (e.isComposing || e.keyCode === 229 || editor === composingEditor ||
        (editor === justCommitted && Date.now() - commitAt < 80) || (e.repeat && editor === candidateKey)) {
        candidateKey = editor;
        if (!e.isComposing && e.keyCode !== 229) composingEditor = null;
        justCommitted = null;
        block(e, true);
    } else candidateKey = null;
}, true);
window.addEventListener('keyup', e => {
    if (e.key !== 'Enter' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (!e.isComposing && e.keyCode !== 229 && !composingEditor && !candidateKey && !justCommitted) return;
    const editor = chatEditor(e.target);
    if (editor && (editor === candidateKey || editor === composingEditor ||
        e.isComposing || e.keyCode === 229 || (editor === justCommitted && Date.now() - commitAt < 80))) block(e, true);
    candidateKey = justCommitted = null;
}, true);
function guardExtraEvents(e) {
    const target=eventTarget(e);
    if (acceptedEvents.has(e) || adapter.owned(target) || nonChat(target) || contactControl(target) ||
        !adapter.active() && !popupSurface()) return;
    const key=e.type.startsWith('key'), paragraph=e.type==='beforeinput';
    if (paragraph && !/^insert(Paragraph|LineBreak)$/.test(e.inputType)) return;
    const enter=e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter';
    if (key && !enter && e.key!==' ') return;
    if (choosingMention(e)) { block(e); return; }
    if (e.type==='click' && !e.isTrusted && target.matches?.('[role=option]') &&
        !adapter.sendButton(target) && !unknownSend(target) && adapter.editors().some(el=>activeMention(el)===target) &&
        !target.dispatchEvent(new Event('bt-final-mention',{bubbles:true,cancelable:true}))) {
        acceptedEvents.add(e);
        return;
    }
    const submit=e.type==='submit';
    const action=adapter.nativeAction(submit?e.submitter:target,submit?target:null);
    if (action!==null) {
        const sameMedia=action && adapter.watchMedia(action.button);
        if (action && translatorReady() && (e.type==='click' || submit) &&
            !action.button.dispatchEvent(new Event('bt-final-'+e.type,{bubbles:true,cancelable:true}))) {
            const final=adapter.nativeAction(action.button,submit?target:null);
            if (final?.editor===action.editor && final.button===action.button && final.text===action.text && sameMedia() &&
                readSendEditor(final.editor,'media',final.button)===(action.text ?? '')) {
                acceptedEvents.add(e);
                return;
            }
        }
        block(e);
        return;
    }
    if (unknownSend(target) && !(btSite.captionControl?.(target) && adapter.route(target)?.editor)) {
        block(e);
        if(e.type==='click'||e.type==='keydown')notice('发送控件已变化，无法核实本次发送。');
        return;
    }
    const field=(key||paragraph)&&chatEditor(target);
    if (field && key && !enter) return;
    if (field && editingGesture(e)) {
        // Let the editor and React root handle candidate selection, but keep
        // document-level Enter shortcuts from treating it as a send.
        if (key && (e.isComposing || e.keyCode===229))
            document.body?.addEventListener(e.type,event=>{if(event===e)event.stopPropagation();},{once:true});
        return;
    }
    const route=adapter.route(submit?e.submitter:target);
    const fields=field?[field]:submit?adapter.formFields(target):
        route?.editors?.length?route.editors:popupRoute(target);
    // Authentication forms can contain an unlabeled account or phone input.
    // Keep hidden chat fields and external send controls in the submit check.
    if (submit && !route && fields.length && scLoginPage() && fields.every(n=>n.matches('input') && !chatEditor(n))) return;
    const el=fields[0];
    if (!el) {
        if (submit && readSendEditor(target,'form')!=='') return block(e);
        const area=target.closest?.('footer,[class*="composer" i],[data-testid*="compose"],[data-testid*="caption"],[role=dialog]');
        const b=route?.button || scSendLike(target);
        if (area && (b||submit) && !scLoginPage() && !area.closest('[data-testid^="drawer-"]') &&
            !area.querySelector('[data-testid*="ptt-"],[data-icon*="ptt-"],[data-testid*="attachment-preview"],[data-testid*="media-preview"]') &&
            !/voice|audio|语音|語音/i.test(b?.getAttribute('aria-label')||'') &&
            ![...area.querySelectorAll(FB_EDIT)].some(nonChat)) {
            block(e);
            if (e.type==='click'||submit) notice('无法确认聊天输入框，未发送。请检查网站是否改版。');
            return;
        }
        if (key && fbRiskyButton(target)) block(e);
        return;
    }
    // The isolated window listener must already have consumed the exact
    // KeyboardEvent. Re-read the page's React model before reaching the site.
    if (e.type==='keydown' && !e.isTrusted && e.key==='Enter' && target===el &&
        adapter.isEnterOnly(el) && translatorReady() && !chinese(el)) {
        const expected=readSendEditor(el,undefined,el);
        if (expected!=null && !el.dispatchEvent(new Event('bt-final-enter',{bubbles:true,cancelable:true})) &&
            adapter.isEnterOnly(el) && readSendEditor(el,undefined,el)===expected) return;
    }
    const before=route?.editor===el && (submit || e.type==='click') ? readSendEditor(el,undefined,route.button) : null;
    if (before!=null && fields.length===1 && translatorReady() && !route.button.dispatchEvent(new Event('bt-final-'+e.type,{bubbles:true,cancelable:true})) &&
        readSendEditor(el,undefined,route.button)===before && adapter.route(route.button)?.editor===el &&
        (!submit || route.button.form===target && adapter.formFields(target).length===1)) {
        acceptedEvents.add(e);
        return;
    }
    block(e);
    if (e.type==='click'||e.type==='keydown'&&!e.repeat||submit) {
        if (scBox(el)) scReport(el,'unrecognized');
        else if (popupSurface()) notice('小窗无法核实发送，请打开完整私信页翻译后发送。');
        else notice(!translatorReady()?'发送保护尚未就绪，已阻止发送。请刷新页面。':'未核实本次发送或编辑器状态，已保留草稿。');
    }
}
for (const type of ['keydown','keypress','keyup','beforeinput','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) window.addEventListener(type,guardExtraEvents,{capture:true,passive:false});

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

// ---- 3. 引用块检查：被引用的消息含中文时，对方会在引用框里看到它 ----
const QUOTE_SEL = '[data-testid*="quote" i],[data-testid*="reply" i],[aria-label*="repl" i],[aria-label*="回复"],[aria-label*="回覆"],[aria-label*="返信"]';
const QUOTE_SKIP = '.message-in,.message-out,[data-message-id],[role="row"],[role="log"],[data-testid="conversation-panel-messages"],[data-tr-owned]';
const REPLY_HEAD = /^(?:replying to|reply to|正在回复|回复|回覆|正在回覆|返信先|返信中|responder a|respondiendo a|répondre à|antworten)/i;
// 按文本节点分段（不依赖 innerText 的换行：作者名和正文即使是并排的行内元素也能分开）
function textSegments(c) {
    const out = [];
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = (n.nodeValue || '').trim();
        if (!t) continue;
        const pe = n.parentElement;
        if (!pe || pe.closest('button,[role="button"],svg,script,style,[data-tr-owned]')) continue;
        out.push(t);
    }
    return out;
}
function quoteInfo(editor) {
    const er = editor.getBoundingClientRect();
    let root = editor.closest('footer');
    if (!root) { root = editor; for (let i = 0; i < 7 && root.parentElement && root.parentElement !== document.body; i++) root = root.parentElement; }
    const cands = new Set(root.querySelectorAll(QUOTE_SEL));
    for (const el of root.querySelectorAll('div,span,p')) {
        if (el.childElementCount || !el.parentElement) continue;
        const t = (el.textContent || '').trim();
        if (t && t.length < 80 && REPLY_HEAD.test(t)) cands.add(el.parentElement);
    }
    const out = { chinese: false, key: '', nodes: [] };
    for (const c of cands) {
        if (c.contains(editor) || editor.contains(c) || c.closest(QUOTE_SKIP) || c.matches('button,[role="button"],input,svg')) continue;
        const r = c.getBoundingClientRect();
        // 引用框紧贴在输入框正上方；聊天记录里的引用不算。
        if (!r.width || !r.height || r.bottom > er.top + 8 || er.top - r.bottom > 200 || r.right <= er.left || r.left >= er.right) continue;
        const segs = textSegments(c);
        const body = segs;
        out.nodes.push(c.outerHTML.slice(0, 400));
        if (!out.chinese && body.some(l => forbidden.test(l))) { out.chinese = true; out.key = body.join('|'); }
    }
    return out;
}
// R81：不再因为引用里有中文而拦。被引用的是对方（或自己已经发出）的消息，对方本来就看得到，
// 拦了反而没法单独回复对方发来的中文消息。只检查自己要发出去的文字。
function quoteGate(editor, e) {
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
        if (plainEnter(e)) quoteGate(pop, e);
        return;
    }
    if (!plainEnter(e)) return;
    const el = adapter.editorAt(e.target);
    if (el && !chinese(el)) quoteGate(el, e);
}, true);
window.addEventListener('keyup', e => {
    if (e.key === 'Enter' && !editingField(e) && chinese(popupEditorAt(e.target))) e.stopImmediatePropagation();
}, true);
window.addEventListener('click', e => {
    if (acceptedEvents.has(e)) return;
    const list = popupRoute(e.target);
    if (list.length) {
        if (list.some(chinese)) { block(e); if (e.detail <= 1) notice(POPUP_MSG); return; }
        list.some(el => quoteGate(el, e));
        return;
    }
    // 完整页面：翻译脚本确认后会用程序点击发送按钮，最终都会落到这里。
    const r = adapter.route(e.target);
    if (r?.kind === 'text') quoteGate(r.editor, e);
    else r?.editors.some(el => quoteGate(el, e));
}, true);

// ---- 调试探针：在页面控制台执行 localStorage['bt-guard-debug']='1' 后刷新，再用 __btGuardProbe() ----
try {
    if (localStorage.getItem('bt-guard-debug') === '1') {
        window.__btGuardProbe = () => {
            const ae = document.activeElement;
            const ed = adapter.editorAt(ae) || popupEditorAt(ae);
            const q = ed ? quoteInfo(ed) : null;
            const out = { host: location.hostname, surface: adapter.active() ? 'full' : popupSurface() ? 'popup' : 'none',
                editor: ed ? ed.tagName : null, quote: !!q };
            console.log('[BT-GUARD-PROBE]', out);
            return out;
        };
    }
} catch {}
/* /BEYOND GUARD EXT v1 */

/* BEYOND GUARD EXT v2 (UI 5.12): 网站改版保护——聊天输入框没被翻译识别时，禁止把中文原文发出去 */
const SC_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"],input:not([type]),input[type="text"]';
const SC_MSG = '已禁止发送：翻译没有识别到这个聊天输入框，可能是网站改版了。为防止中文原文直接发给客户，请先更新翻译器到最新版本。';
const scHint = el => ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title', 'data-testid', 'name'].map(k => el.getAttribute(k) || '').join(' ');
// 登录 / 验证 / 关联设备的页面（扫码、输入手机号、输入验证码）上没有聊天，只有手机号、验证码这种框。以前把这种框当成
// “认不出的聊天输入框”整个锁住：WhatsApp 手机号打不进去、Next 点不了，还弹“可能改版了”“聊天保护尚未就绪”。
// 所有接入的网站一样认（和单独的发送保护扩展同一套规则）：登录 / 注册 / 验证相关的网址，或页面上露着密码框；
// WhatsApp 还有：页面上聊天界面一样都没有（聊天列表、打开的聊天、可编辑的输入区；指挥舱自己的面板不算）。
// 网站改版、聊天页上认不出聊天输入框时照样拦：聊天页上总有聊天列表或可编辑的输入区，也不会露着密码框。
const SC_AUTH_PATH = /^\/(?:login|accounts\/login|signup|register|checkpoint|two_factor|recover|link|landing|code)(?:[/?#]|$)/i;

function scLoginPage() {
    if (SC_AUTH_PATH.test(location.pathname)) return true;
    for (const el of document.querySelectorAll('input[type="password"]')) if (el.getClientRects().length && !adapter.owned(el)) return true;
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
    if (scAuthField(el) || scLoginPage()) return null;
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
// 网站仍可能从历史草稿还原文字，提交时也要查。
function unknownFields(root) {
    return [...root.querySelectorAll(SC_EDIT)].map(scBox).filter(el => el && chinese(el));
}
function eventTarget(e) { return e.composedPath?.()[0] || e.target; }
function lockUnknown(e) {
    if (acceptedEvents.has(e)) return;
    const inserting=textEntry(e);
    if (!inserting && (!e.type.startsWith('key') || e.key !== 'Enter' || (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey))) return;
    if(inserting && !chatInputArea(eventTarget(e)?.closest?.(SC_EDIT)))return;
    const el = scBox(eventTarget(e));
    if (!el || !inserting && !chinese(el)) return;
    if(inserting)pauseTextEntry(e,el);
    else block(e);
    if (!e.repeat && Date.now() - scLast > 1500) scReport(el, inserting?'typing':'unrecognized');
}
for (const type of ['compositionstart','beforeinput','paste','drop','keydown','keypress','keyup']) {
    window.addEventListener(type, lockUnknown, true);
}
function protectControl(e) {
    if (btSite.exemptButton?.(eventTarget(e)?.closest?.('button'))) return;
    if (acceptedEvents.has(e)) return;
    const target = eventTarget(e);
    const b = target?.closest?.('button,[role="button"],input[type="submit"]');
    if (!b || nonChat(b) || contactControl(b) || adapter.owned(b)) return;
    const route = adapter.route(b);
    const form = b.closest('form');
    const explicitControl = (b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText || '').trim();
    if (!route && !scSendLike(b) && explicitControl && !b.matches('input[type="submit"],button[type="submit"]')) return;
    const container = form || b.closest('footer,[role="dialog"],[class*="composer" i]') || b.parentElement;
    const fields = container ? unknownFields(container) : [];
    if (fields.length) { block(e); if (e.type === 'click') scReport(fields[0], 'click'); return; }
    // Media buttons, including icon-only submits, may share a caption or quote with a form.
    const associated = form ? adapter.editors().filter(el => form.contains(el) && !contactControl(el)) :
        route?.kind === 'media' ? adapter.editors().filter(el => el.closest('[role="dialog"],footer')?.contains(b)) : [];
    if (associated.some(chinese) || associated.some(el => quoteInfo(el).chinese)) {
        block(e); if (e.type === 'click') notice('发送区的文字或引用含汉字，已拦截。');
    }
}
for (const type of ['pointerdown','mousedown','pointerup','mouseup','touchstart','touchend','click']) {
    window.addEventListener(type, protectControl, true);
}
window.addEventListener('submit', e => {
    if (acceptedEvents.has(e)) return;
    if (!e.target?.querySelectorAll) return;
    const fields = unknownFields(e.target);
    if (fields.length) { block(e); scReport(fields[0], 'submit'); return; }
    const editors = adapter.editors().filter(el => e.target.contains(el) && !contactControl(el));
    if (editors.some(chinese) || editors.some(el => quoteInfo(el).chinese)) block(e);
}, true);
for (const key of ['keypress','keyup']) {
    window.addEventListener(key, e => {
        if (!plainEnter(e)) return;
        const el = chatEditor(eventTarget(e));
        if (el && (chinese(el) || quoteInfo(el).chinese)) block(e);
    },true);
}
document.addEventListener('bt-strict-send-guard-ready', e => e.preventDefault(), true);
function lockUnready(e) {
    const inserting=textEntry(e);
    if (!inserting && editingField(e)) return;
    if (window !== window.top && window.frameElement && !eventTarget(e).closest?.('footer,form,[role=dialog],[data-testid*=compose],[class*=composer i]') && !adapter.editorAt(eventTarget(e)) && !scSendLike(eventTarget(e))) return;
    if (!inserting && e.type.startsWith('key') && e.key !== 'Enter') return;
    const target = eventTarget(e);
    if (nonChat(target) || contactControl(target) || adapter.owned(target) || translatorReady() || (!adapter.active() && !popupSurface()) || scLoginPage()) return;
    const field = chatEditor(target);
    const send = !field && (adapter.sendButton(target) || popupRoute(target).length || (adapter.active() && scSendLike(target)));
    const form = e.type === 'submit' && target?.querySelectorAll &&
        [...target.querySelectorAll(SC_EDIT)].some(el => chatEditor(el));
    if (!field && !send && !form) return;
    if(inserting && field)pauseTextEntry(e,field);
    else block(e);
    if (!e.repeat) notice('聊天保护尚未就绪，输入和发送已锁住。请刷新聊天页。');
}
for (const event of ['compositionstart','beforeinput','paste','drop','keydown','keypress','keyup','click','submit','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend']) {
    window.addEventListener(event, lockUnready, true);
}
/* BEYOND GUARD FALLBACK v1：网站改版时，未知按钮可能直接发送网页里残留的正文。
 * 聊天输入区有内容（包括表情）就要检查未知按钮。明确的辅助控件由站点适配器识别。 */
const FB_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"],input:not([type]),input[type="text"]';
const FB_SKIP_AREA = '[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"],nav,[role="navigation"],[role="banner"]';
const FB_SKIP_HINT = /search|搜索|搜尋|查找|filter|筛选|recipient|收件人|to:|subject|标题|name|名字|名称|email|phone|password|密码|comment|评论|評論|what's on your mind|在想什么|bio|简介|个性签名/i;
// Facebook / Instagram 非私信页：只看聊天小窗里的框，动态、评论区不管
const FB_POPUP_AREA = '[role="dialog"],[aria-label*="chat" i],[aria-label*="message" i],[aria-label*="聊天"],[aria-label*="消息"],[aria-label*="訊息"]';
const fbHint = el => ['aria-label','aria-placeholder','placeholder','data-placeholder','title','name','data-testid'].map(k => el.getAttribute?.(k) || '').join(' ');
const fbVisible = el => !!el?.isConnected && el.getClientRects().length > 0;
function fbEditorAt(target) {
    if (!adapter.active() && !popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    let el = n?.closest(FB_EDIT);
    while (el?.parentElement?.closest(FB_EDIT)) el = el.parentElement.closest(FB_EDIT);
    if (!el || nonChat(el) || contactControl(el) || adapter.owned(el) || el.disabled || el.readOnly || !fbVisible(el)) return null;
    if (el.closest(FB_SKIP_AREA) || FB_SKIP_HINT.test(fbHint(el)) || scAuthField(el) || scLoginPage()) return null;
    if (!adapter.active() && !el.closest(FB_POPUP_AREA)) return null;
    return el;
}
const fbChinese = el => !!el && forbidden.test(String(('value' in el && el.tagName !== 'DIV') ? el.value : (el.innerText || el.textContent) || ''));
const FB_NOT_SEND = /emoji|表情|sticker|贴纸|貼圖|gif|attach|附件|附加|clip|plus|添加|加号|media|照片|photo|image|图片|file|文件|camera|相机|voice|语音|mic|麦克风|record|录音|ptt|close|关闭|cancel|取消|back|返回|dismiss|format|bold|italic|格式|menu|菜单|more|更多|options|选项|reply|回复|react|回应|expand|展开|collapse|收起|scroll|滚动|translate|翻译/i;
function fbButtonLabels(b) {
    const out = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-icon'), b.getAttribute('data-testid'), String(b.innerText || '').trim()];
    for (const c of b.querySelectorAll('[aria-label],[data-icon],[data-testid],svg title')) out.push(c.getAttribute('aria-label'), c.getAttribute('data-icon'), c.getAttribute('data-testid'), c.tagName.toLowerCase() === 'title' ? c.textContent : '');
    return out.filter(Boolean).join(' ');
}
function fbRiskyButton(target) {
    if (!adapter.active() && !popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const b = n?.closest('button,[role="button"],input[type="submit"]');
    if (!b || nonChat(b) || contactControl(b) || adapter.owned(b) || b.closest('.message-in,.message-out,[data-message-id],[role="row"],' + FB_SKIP_AREA)) return null;
    if (btSite.exemptButton?.(b)) return null;
    if (adapter.sendButton(b) || popupRoute(b).length) return null;   // 认得出的发送按钮，原有逻辑已经在管
    const labels = fbButtonLabels(b);
    if (labels && FB_NOT_SEND.test(labels) && !scSendLike(b) && !/^(reply|回复|回覆)$/i.test(labels.trim())) return null;
    // 只看按钮“附近”的输入框：往上最多 6 层，找到含输入框的那层就停
    for (let root = b.parentElement, d = 0; root && root !== document.body && d < 6; root = root.parentElement, d++) {
        const list = [...root.querySelectorAll(FB_EDIT)].map(fbEditorAt).filter(Boolean);
        if (list.length) return list.some(el=>(el.closest('footer,[class*=composer i],[data-testid*=compose]') && adapter.text(el)) || fbChinese(el)) ? b : null;
    }
    return null;
}
const FB_MSG = '无法确认这个按钮是否用于发送，已保留草稿。';
// 认不出的输入框（按回车 / 打字）由上面的 EXT v2 lockUnknown 整个锁住，这里只补“认得出的输入框 + 认不出的按钮”。
for (const type of ['pointerdown','mousedown','pointerup','mouseup','touchstart','touchend','click']) {
    window.addEventListener(type, e => {
        if (acceptedEvents.has(e)) return;
        if (!fbRiskyButton(eventTarget(e))) return;
        block(e);
        if (type === 'click' && e.detail <= 1) notice(FB_MSG);
    }, true);
}
window.addEventListener('submit', e => {
    if (acceptedEvents.has(e) || nonChat(e.target) || contactControl(e.target) || (!adapter.active() && !popupSurface()) || !e.target?.querySelectorAll) return;
    if ([...e.target.querySelectorAll(FB_EDIT)].map(fbEditorAt).filter(Boolean).some(fbChinese)) { block(e); notice(FB_MSG); }
}, true);
/* /BEYOND GUARD FALLBACK v1 */
/* /BEYOND GUARD EXT v2 */
