/* Beyond Translator MAIN-world text send guard v2.
 * Site DOM heuristics are layered protection, not network interception.
 * No API keys, chat text, or storage are sent over the bridge.
 */
(() => {
'use strict';
// R31：页面里已经有一份在跑就不再跑（后台补装脚本时不会装重）
// R48：不再往网页里写全局变量（window.__btSendGuardV2）和 <html> 上的标记（data-bt-guard），网页脚本看不到守卫。
// 改成“问一声”：发一个可取消的事件，已经在跑的守卫会把它取消；后台看门狗也这样问守卫在不在。
const BT_GUARD_PING = 'bt-guard-ping-v4';
if (!document.dispatchEvent(new Event(BT_GUARD_PING, { cancelable: true }))) return;
document.addEventListener(BT_GUARD_PING, e => e.preventDefault(), true);
// BT_COMPOSER_ADAPTER_V2 - identical in MAIN and ISOLATED worlds.
function createBTComposerAdapter() {
    const editSelector = '[contenteditable]:not([contenteditable="false"]),textarea';
    const buttonSelector = 'button,[role="button"],input[type="submit"]';
    const scopeSelector = '[role="dialog"],#main,[role="main"],main';
    const node = x => x?.nodeType === 1 ? x : x?.parentElement;
    const owned = x => !!node(x)?.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
    const active = () => location.protocol === 'https:' && (
        location.hostname === 'web.whatsapp.com' || location.hostname === 'www.messenger.com' ||
        (location.hostname === 'www.facebook.com' && location.pathname.startsWith('/messages/')) ||
        (['www.instagram.com', 'instagram.com'].includes(location.hostname) && location.pathname.startsWith('/direct/')) ||
        (location.hostname === 'voice.google.com' && location.pathname.includes('/messages')) ||
        (location.hostname === 'www.textnow.com' && location.pathname.startsWith('/messaging')) ||
        location.hostname === 'web.snapchat.com' || (location.hostname === 'www.snapchat.com' && location.pathname.startsWith('/web')) ||
        ['www.pof.com', 'pof.com'].includes(location.hostname)
    );
    // Google Voice / TextNow / Snapchat (beta): generic composer rules.
    const extraSite = /^(?:voice\.google\.com|www\.textnow\.com|web\.snapchat\.com|www\.snapchat\.com|www\.pof\.com|pof\.com)$/.test(location.hostname);
    // POF（R29）：聊天页消息列表下面的输入框就是回复框。它的提示文字不一定带 message / chat，页面也不一定有 main，
    // 以前这种情况认不出回复框：输入翻译、拦中文、消息翻译（要以回复框定位消息那一栏）全都不工作。
    const pofSite = /^(?:www\.)?pof\.com$/.test(location.hostname);
    const pofReplyBox = el => {
        const list = document.querySelector('#conversation-message-list, ul[title="message list"]');
        if (!list || !(list.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const a = list.getBoundingClientRect(), b = el.getBoundingClientRect();
        return b.right > a.left && b.left < a.right;
    };
    const text = el => String(el && ('value' in el ? el.value : el.innerText || el.textContent) || '').trim();
    const visible = el => !!el?.isConnected && el.getClientRects().length > 0 &&
        !el.closest('[hidden],[aria-hidden="true"],[inert]') &&
        getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
    const hint = el => ['aria-label','title','data-placeholder','placeholder','data-testid'].map(k => el.getAttribute(k) || '').join(' ');
    function editors() {
        if (!active()) return [];
        return [...document.querySelectorAll(editSelector)].filter(el => {
            if (!visible(el) || owned(el) || el.disabled || el.readOnly || el.parentElement?.closest(editSelector)) return false;
            if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]')) return false;
            if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(hint(el))) return false;
            // Do not include profile fields, file inputs, filename labels or page navigation.
            return !!el.closest(scopeSelector + ',footer,[data-testid*="compose"]') || /message|caption|消息|訊息|说明|說明/i.test(hint(el)) ||
                (extraSite && (/chat|text|聊天|短信/i.test(hint(el)) || !!el.closest('gv-message-entry,[class*="composer" i],[class*="message-input" i],[class*="chat-input" i]'))) ||
                (pofSite && pofReplyBox(el));
        });
    }
    function editorAt(target) {
        const el = node(target)?.closest(editSelector);
        return el && editors().includes(el) ? el : null;
    }
    const sendLabel = /^(?:send|send message|send now|send photo|send photos|send video|send attachment|send voice message|send audio|发送|发送消息|发送图片|发送语音|傳送|傳送訊息|送信|送信する|전송|보내기|enviar|envoyer|senden|invia|отправить)$/i;
    const sendIcon = /^(?:send|send-light|send-filled|wds-ic-send-filled|compose-btn-send|send-button|send_message|send-message|ptt-send)$/i;
    function sendButton(target) {
        if (!active()) return null;
        const b = node(target)?.closest(buttonSelector);
        if (!b || owned(b) || !visible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return null;
        if (b.closest('.message-in,.message-out,[data-message-id]')) return null;
        // 按钮上显示的文字。不能用 text()：<button> 也有 value 属性（默认空字符串），text() 会读到空，
        // 认不出只写着“Send”、没有 aria-label 的发送按钮 —— 点它时中文保护就拦不住。
        const labels = [b.getAttribute('aria-label'), b.getAttribute('title'), String(b.innerText || b.textContent || '').trim()];
        // IG commonly labels the nested SVG instead of its role=button parent.
        for (const child of b.querySelectorAll('svg[aria-label],svg title,[data-icon],[data-testid]')) {
            labels.push(child.getAttribute('aria-label'), child.tagName.toLowerCase() === 'title' ? text(child) : '');
            if (sendIcon.test(child.getAttribute('data-icon') || '') || sendIcon.test(child.getAttribute('data-testid') || '')) return b;
        }
        if (extraSite && (/(?:^|[-_])send(?:[-_]|$)|^send/i.test(b.id || '') || /(?:^|[-_ ])send(?:[-_ ]?(?:button|btn|message))?(?:$|[-_ ])/i.test(String(b.getAttribute('class') || '')))) return b;
        if (labels.some(s => sendLabel.test((s || '').trim())) ||
            sendIcon.test(b.getAttribute('data-icon') || '') || sendIcon.test(b.getAttribute('data-testid') || '')) return b;
        // Any integrated platform may label the send control "按 Enter 键发送" / "Press Enter to send"
        // (Messenger, and others after a redesign) instead of a bare "发送"; accept that phrasing everywhere.
        if (labels.some(s => /(?:press\s+)?enter(?:\s+key)?\s+to\s+send|按[\s\u00a0]*enter[\s\u00a0]*键?[\s\u00a0]*(?:发送|傳送)|回车发送|送信する?|傳送訊息/i.test((s || '').trim()))) return b;
        return null;
    }
    function voiceButton(b) {
        // Explicit voice-send controls never use the text-draft workflow.
        return /^(?:send voice message|send audio|发送语音|发送语音消息|傳送語音)$/i.test((b.getAttribute('aria-label') || b.getAttribute('title') || '').trim()) ||
            b.matches('[data-testid="ptt-send"],[data-icon="ptt-send"]') || !!b.querySelector('[data-testid="ptt-send"],[data-icon="ptt-send"]');
    }
    function route(target) {
        const b = sendButton(target);
        if (!b) return null;
        if (voiceButton(b)) return { kind: 'media', button: b, editors: [] };
        const dialog = b.closest('[role="dialog"]');
        const list = editors().filter(el => el.closest('[role="dialog"]') === dialog);
        const boundary = b.closest(scopeSelector);
        // Associate only a local composer, never the previously focused draft.
        for (let root = b.parentElement, depth = 0; root && root !== document.body && depth < 12; root = root.parentElement, depth++) {
            if (root !== boundary && root.querySelector('[data-testid="ptt-preview"],[data-testid="ptt-recording"],[data-icon="ptt-stop"],[data-icon="ptt-pause"],[aria-label="Pause recording"],[aria-label="Stop recording"]')) {
                return { kind: 'media', button: b, editors: [] };
            }
            const local = list.filter(el => root.contains(el));
            if (local.length) {
                if (local.length !== 1) return { kind: 'ambiguous', button: b, editors: local };
                return { kind: 'text', button: b, editor: local[0], editors: local };
            }
            if (root === boundary) break;
        }
        // Voice, attachment-only and other non-text sends must keep native behavior.
        return { kind: 'media', button: b, editors: [] };
    }
    function buttonFor(el) {
        const boundary = el?.closest(scopeSelector);
        for (let root = el?.parentElement, depth = 0; root && root !== document.body && depth < 12; root = root.parentElement, depth++) {
            const buttons = [...root.querySelectorAll(buttonSelector)].filter(b => {
                const r = route(b);
                return r?.kind === 'text' && r.editor === el;
            });
            if (buttons.length === 1) return buttons[0];
            if (buttons.length > 1 || root === boundary) return null;
        }
        return null;
    }
    return { active, editors, editorAt, sendButton, route, buttonFor, text, owned };
}

const adapter = createBTComposerAdapter();
const forbidden = /[\p{Script=Han}\u2E80-\u2FDF\u3001-\u3003\u3005-\u3011\u3014-\u301F\u3030\u303D\u3100-\u312F\u31A0-\u31BF\u31C0-\u31EF\uFE10-\uFE1F\uFE30-\uFE6F\uFF01-\uFF60]/u;
// No persistent DOM switch can authorize another message.
const chinese = el => forbidden.test(adapter.text(el)) && el.dispatchEvent(new Event('bt-confirmed-ja-draft',{bubbles:true,cancelable:true}));
let timer;
function notice(message = '已阻止中文原文发送；翻译模块尚未响应，请检查翻译工具是否已加载。') {
    if (!document.body) return;
    let n = document.getElementById('bt-main-guard-alert');
    if (!n) {
        n = document.createElement('div'); n.id = 'bt-main-guard-alert';
        n.setAttribute('data-tr-owned', 'true'); n.setAttribute('role', 'status');
        n.style.cssText = 'position:fixed;bottom:92px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#8b1d27;color:white;padding:11px 16px;border-radius:9px;font:14px sans-serif;max-width:90vw';
        document.body.appendChild(n);
    }
    n.textContent = message; n.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => n.hidden = true, 5000);
}
function block(e, preserveDefault = false) {
    if (!preserveDefault && e.cancelable) e.preventDefault();
    e.stopImmediatePropagation();
}
function translate(el) {
    if (!el || !chinese(el)) return;
    const unhandled = el.dispatchEvent(new Event('bt-request-draft-translation-v2', { bubbles: true, cancelable: true }));
    if (unhandled) notice();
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
window.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const el = adapter.editorAt(e.target);
    if (!el || !chinese(el)) return;
    const editing = e.isComposing || e.keyCode === 229;
    const newline = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    block(e, editing || newline);
    if (editing || newline || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return notice('普通 Enter 翻译或确认发送，Shift+Enter 换行');
    translate(el);
}, true);
window.addEventListener('keyup', e => {
    if (e.key === 'Enter' && chinese(adapter.editorAt(e.target))) e.stopImmediatePropagation();
}, true);
window.addEventListener('click', e => {
    const route = adapter.route(e.target);
    if (route?.kind === 'text' && chinese(route.editor)) {
        block(e);
        if (e.detail <= 1) translate(route.editor);
    } else if (route?.kind === 'ambiguous' && route.editors.some(chinese)) {
        block(e); notice('当前发送区有多个文字输入框，请先逐个翻译中文后再发送');
    }
}, true);
// R34：有的网站不是在“点击”时发送，而是在按下 / 抬起鼠标的那一刻就发了（pointerdown / mousedown / pointerup / mouseup / 触摸）。
// 以前只拦“点击”和回车，这种按钮会把中文直接发出去。现在这几个更早的动作也一并拦下；翻译仍由随后的“点击”触发。
for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend']) {
    window.addEventListener(type, e => {
        if (!e.isTrusted) return;
        const route = adapter.route(e.target);
        const pop = popupRoute(e.target);
        const candidates = pop.length ? pop : route?.kind==='text' ? [route.editor] : route?.editors || [];
        if (candidates.some(chinese)) { block(e); return; }
        // Let the final click handle single-use quoted-message confirmation.
        if (candidates.some(el=>quoteInfo(el).chinese)) { block(e); return; }
        if (!candidates.length && scSendLike(e.target) && [...document.querySelectorAll(SC_EDIT)].map(scBox).filter(Boolean).some(chinese)) block(e);
    }, true);
}
window.addEventListener('submit', e => {
    if (!adapter.active() || !e.target?.contains) return;
    const submitted = e.submitter && adapter.route(e.submitter);
    if (submitted?.kind === 'media') return;
    const list = submitted?.kind === 'text' ? [submitted.editor] : adapter.editors().filter(el => e.target.contains(el));
    if (!list.some(chinese)) { for(const editor of list) if(quoteGate(editor,e)) break; return; }
    block(e);
    if (list.length === 1) translate(list[0]);
    else notice('当前表单有多个输入框，请先逐个翻译中文后再发送');
}, true);
/* BEYOND GUARD EXT v1: 存活标记 + 聊天小窗 + 引用块检查
 * 追加在 MAIN 世界守卫的闭包内，复用 adapter / chinese / notice / block。
 * 站点 DOM 启发式是分层防护，不是网络层拦截。 */
// A quoted Chinese message requires an explicit, single-use confirmation.

// ---- 1. 存活标记：R48 改成回应 bt-guard-ping-v4 事件（见文件开头），不再在 <html> 上写心跳

// ---- 2. 聊天小窗：Facebook 动态页、Instagram 非 /direct/ 页面里的私信小窗 ----
const POPUP_HOSTS = ['www.facebook.com', 'www.instagram.com', 'instagram.com'];
const POPUP_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea';
const POPUP_MSG = '小窗里不能发送中文：请打开完整私信页（Facebook 的 /messages，Instagram 的 /direct）翻译后再发送，或把内容改成外语。';
const popupSurface = () => location.protocol === 'https:' && POPUP_HOSTS.includes(location.hostname) && !adapter.active();
const popupHintOk = el => {
    const h = ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title'].map(k => el.getAttribute(k) || '').join(' ');
    return /message|消息|訊息|信息|メッセージ|메시지|mensaje|mensagem|nachricht/i.test(h) &&
        !/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人/i.test(h);
};
function popupEditorAt(target) {
    if (!popupSurface()) return null;
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const el = n?.closest(POPUP_EDIT);
    if (!el || el.closest('[data-tr-owned]') || el.disabled || el.readOnly) return null;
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
const QUOTE_UI = /^(?:关闭|關閉|取消|取消回复|取消回覆|你|您|我|引用|回复|回覆)$/;
let quoteArmed = { key: '', until: 0 };
// 按文本节点分段（不依赖 innerText 的换行：作者名和正文即使是并排的行内元素也能分开）
function textSegments(c) {
    const out = [];
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = (n.nodeValue || '').trim();
        if (!t || QUOTE_UI.test(t)) continue;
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
        if (!segs.length || (segs.length === 1 && REPLY_HEAD.test(segs[0]))) continue;
        const body = segs.length >= 2 ? segs.slice(1) : segs; // 第一段通常是作者名/“正在回复”，不算正文
        out.nodes.push(c.outerHTML.slice(0, 400));
        if (!out.chinese && body.some(l => forbidden.test(l))) { out.chinese = true; out.key = body.join('|'); }
    }
    return out;
}
function quoteSignature(editor,q){return JSON.stringify([q.key,adapter.text(editor),location.href,document.querySelector('#main header')?.textContent || document.querySelector('[role=main] h1,[role=main] h2')?.textContent || '']);}
window.addEventListener('input',()=>{quoteArmed={key:'',until:0};},true);
document.addEventListener('visibilitychange',()=>{quoteArmed={key:'',until:0};});
let approvedFormSubmit = null;
function quoteGate(editor, e) {
    if (!editor) return false;
    const q=quoteInfo(editor);if(!q.chinese)return false;
    const signature=quoteSignature(editor,q);
    if(e.type==='submit' && approvedFormSubmit?.editor===editor && approvedFormSubmit.signature===signature) {
        approvedFormSubmit=null;return false;
    }
    if(quoteArmed.editor===editor&&quoteArmed.key===signature&&Date.now()<quoteArmed.until&&!e.repeat){
        quoteArmed={key:'',until:0};
        if(e.type!=='submit'){
            const approval={editor,signature};
            approvedFormSubmit=approval;
            setTimeout(()=>{if(approvedFormSubmit===approval)approvedFormSubmit=null;},0);
        }
        return false;
    }
    block(e);
    notice('引用消息含中文。若确实要发送，请先点下方确认，再点击原发送按钮；连续按回车不会放行。');
    const box=document.getElementById('bt-main-guard-alert');
    if(box){
        const confirm=document.createElement('button');confirm.type='button';confirm.textContent='确认本次引用包含中文';confirm.style.cssText='display:block;margin-top:8px;padding:7px 10px;border:0;border-radius:5px;cursor:pointer';
        confirm.addEventListener('click',event=>{
            event.stopPropagation();if(event.isTrusted===false)return;
            const current=quoteInfo(editor);
            if(!editor.isConnected||!current.chinese||quoteSignature(editor,current)!==signature){quoteArmed={key:'',until:0};notice('消息或会话已改变，请重新核对后发送');return;}
            quoteArmed={key:signature,editor,until:Date.now()+15000};
            notice('已确认本次引用，请在 15 秒内点击原发送按钮。仅放行一次。');
        });box.append(confirm);clearTimeout(timer);timer=setTimeout(()=>{box.hidden=true;},20000);
    }
    return true;
}

// ---- 事件挂接（注册在原有监听器之后；原有监听器已拦下的事件不会到这里） ----
const plainEnter = e => e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) && !e.isComposing && e.keyCode !== 229;
window.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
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
    if (e.key === 'Enter' && chinese(popupEditorAt(e.target))) e.stopImmediatePropagation();
}, true);
window.addEventListener('click', e => {
    const list = popupRoute(e.target);
    if (list.length) {
        if (list.some(chinese)) { block(e); if (e.detail <= 1) notice(POPUP_MSG); return; }
        if (list.length === 1) quoteGate(list[0], e);
        return;
    }
    // 完整页面：翻译脚本确认后会用程序点击发送按钮，最终都会落到这里。
    const r = adapter.route(e.target);
    if (r?.kind === 'text' && !chinese(r.editor)) quoteGate(r.editor, e);
}, true);

// ---- 调试探针：在页面控制台执行 localStorage['bt-guard-debug']='1' 后刷新，再用 __btGuardProbe() ----
try {
    if (localStorage.getItem('bt-guard-debug') === '1') {
        window.__btGuardProbe = () => {
            const ae = document.activeElement;
            const ed = adapter.editorAt(ae) || popupEditorAt(ae);
            const q = ed ? quoteInfo(ed) : null;
            const out = { host: location.hostname, path: location.pathname, surface: adapter.active() ? 'full' : popupSurface() ? 'popup' : 'none',
                editor: ed ? ed.outerHTML.slice(0, 300) : null, quote: q };
            console.log('[BT-GUARD-PROBE]', out);
            return out;
        };
    }
} catch {}
/* /BEYOND GUARD EXT v1 */

/* BEYOND GUARD EXT v2 (UI 5.12): 网站改版保护——聊天输入框没被翻译识别时，禁止把中文原文发出去 */
const SC_HOSTS = /^(?:web\.whatsapp\.com|www\.messenger\.com|www\.facebook\.com|www\.instagram\.com|instagram\.com|voice\.google\.com|www\.textnow\.com|web\.snapchat\.com|www\.snapchat\.com)$/;
const SC_EDIT = '[contenteditable]:not([contenteditable="false"]),textarea';
const SC_MSG = '已禁止发送：翻译没有识别到这个聊天输入框，可能是网站改版了。为防止中文原文直接发给客户，请先更新翻译器到最新版本。';
const scHint = el => ['aria-label', 'aria-placeholder', 'placeholder', 'data-placeholder', 'title', 'data-testid', 'name'].map(k => el.getAttribute(k) || '').join(' ');
function scBox(target) {
    if (location.protocol !== 'https:' || !SC_HOSTS.test(location.hostname)) return null;
    if (location.hostname === 'www.facebook.com' && !location.pathname.startsWith('/messages/')) return null;
    if (popupSurface()) return null; // Facebook / Instagram 小窗由 EXT v1 处理
    const n = target?.nodeType === 1 ? target : target?.parentElement;
    const el = n?.closest(SC_EDIT);
    if (!el || el.closest('[data-tr-owned]') || el.disabled || el.readOnly || el.parentElement?.closest(SC_EDIT)) return null;
    if (adapter.editorAt(el)) return null; // 已被翻译接管，正常流程
    if (!el.isConnected || !el.getClientRects().length) return null;
    if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"],nav')) return null;
    const h = scHint(el);
    if (/search|搜索|搜尋|comment|评论|評論|feedback|反馈|反饋|recipient|收件人|subject|主题|e-?mail|password|密码/i.test(h)) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 120) return null;
    return /message|消息|訊息|信息|chat|text|reply|回复|メッセージ|메시지|mensaje|mensagem|nachricht|type/i.test(h) || r.top > innerHeight * 0.55 ? el : null;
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
window.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const el = scBox(e.target);
    if (!el || !chinese(el)) return;
    const keep = e.isComposing || e.keyCode === 229 || (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
    block(e, keep);
    if (!keep && !e.repeat) scReport(el, 'enter');
}, true);
window.addEventListener('keyup', e => { if (e.key === 'Enter' && chinese(scBox(e.target))) e.stopImmediatePropagation(); }, true);
window.addEventListener('click', e => {
    const known = adapter.route(e.target);
    if (known?.kind === 'text' || known?.kind === 'ambiguous' || !scSendLike(e.target)) return;
    const boxes = [...document.querySelectorAll(SC_EDIT)].map(scBox).filter(el => el && chinese(el));
    if (!boxes.length) return;
    block(e);
    if (e.detail <= 1) scReport(boxes[0], 'click');
}, true);
window.addEventListener('submit', e => {
    if (!e.target?.querySelectorAll) return;
    const boxes = [...e.target.querySelectorAll(SC_EDIT)].map(scBox).filter(el => el && chinese(el));
    if (boxes.length) { block(e); scReport(boxes[0], 'submit'); }
}, true);
document.addEventListener('input', e => {
    const el = scBox(e.target);
    if (el && chinese(el) && Date.now() - scLast > 10000) scReport(el, 'typing');
}, true);
/* /BEYOND GUARD EXT v2 */
})();
