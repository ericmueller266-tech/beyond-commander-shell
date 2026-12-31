document.addEventListener('bt-strict-send-guard-ready', e => e.preventDefault(), true);
function lockUnready(e) {
    const inserting=textEntry(e);
    if (!inserting && editingField(e)) return;
    if (window !== window.top && window.frameElement && !eventTarget(e).closest?.('footer,form,[role=dialog],[data-testid*=compose],[class*=composer i]') && !adapter.editorAt(eventTarget(e)) && !scSendLike(eventTarget(e))) return;
    if (!inserting && e.type.startsWith('key') && e.key !== 'Enter') return;
    const target = eventTarget(e);
    if (nonChat(target) || contactControl(target) || adapter.owned(target) || translatorReady() || (!adapter.active() && !popupSurface()) || scLoginPage(target)) return;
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
