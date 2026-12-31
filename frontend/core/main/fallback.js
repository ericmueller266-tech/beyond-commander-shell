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
    if (el.closest(FB_SKIP_AREA) || FB_SKIP_HINT.test(fbHint(el)) || scAuthField(el) || scLoginPage(el)) return null;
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
