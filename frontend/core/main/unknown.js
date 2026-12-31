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
    if (associated.some(chinese)) {
        block(e); if (e.type === 'click') notice('发送正文含汉字或无法核对，已拦截。');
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
    if (editors.some(chinese)) block(e);
}, true);
for (const key of ['keypress','keyup']) {
    window.addEventListener(key, e => {
        if (!plainEnter(e)) return;
        const el = chatEditor(eventTarget(e));
        if (el && chinese(el)) block(e);
    },true);
}
