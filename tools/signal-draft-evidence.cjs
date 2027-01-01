'use strict';

// Compare the native draft and caption with the values used by the send handler.
function signalValueMatches(field) {
    try {
        const proto=field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        return Object.getOwnPropertyDescriptor(proto,'value').get.call(field)===field.value;
    } catch { return false; }
}
function signalEdits(field,current,reset,adopt) {
    let editing;
    field.addEventListener('beforeinput',e=>{
        editing=null;
        if (!e.isTrusted || e.isComposing || document.activeElement!==field ||
            !/^(insertText|insertReplacementText|insertFromPaste|insertLineBreak|delete\w+)$/.test(e.inputType))return;
        const s=current();
        if (!s || s.rev!==configRev || !s.safe() || !signalValueMatches(field) ||
            field===input && needsReview() || chineseProblem(field.value))return;
        const action=editing={s};
        setTimeout(()=>{if(editing===action)editing=null;},0);
    },true);
    field.addEventListener('input',e=>{
        const s=editing?.s;
        editing=null;
        if(applyingDraft && field===input)return;
        const keep=s && e.isTrusted && !e.isComposing && s===current() &&
            s.rev===configRev && s.safe(field.value) && field.value.trim() &&
            !chineseProblem(field.value) && signalValueMatches(field);
        reset();
        if(keep)adopt({...s,text:field.value,safe:signalScope(state,field)});
    },true);
}
function trackPlain(field) {
    const snapshot = () => ({text:field.value,safe:signalScope(state,field),rev:configRev});
    let typed = snapshot(), trustedUntil = 0, lastReason = '';
    field.addEventListener('beforeinput', e => {
        if (e.isTrusted && !(field===input && applyingDraft)) trustedUntil = Date.now() + 80;
    }, true);
    field.addEventListener('compositionend', e => {
        if (e.isTrusted && !(field===input && applyingDraft)) typed = snapshot();
    }, true);
    field.addEventListener('input', e => {
        const trusted = (e.isTrusted || Date.now() <= trustedUntil) && !(field===input && applyingDraft);
        // The site's picker replaces the selection and emits a synthetic input.
        // Keep the trusted body only for an emoji-only delta in this composer.
        const prior=field===input && (confirmed || typed);
        const picked=!trusted && prior && !applyingDraft && prior.rev===configRev &&
            emojiOnlyEdit(prior.text,field.value) && prior.safe(field.value,true) && signalValueMatches(field);
        typed = trusted || picked ? snapshot() : null;
    },true);
    const check = (fresh=false) => {
        lastReason = '';
        const text=plainDraft(field.value);
        if (text===null) { lastReason = 'not-plain'; return null; }
        if (!typed) { lastReason = 'no-typed'; return null; }
        if (!typed.safe(undefined,fresh)) { lastReason = 'scope'; return null; }
        if (!fresh && typed.rev!==configRev) { lastReason = 'rev'; return null; }
        if (!signalValueMatches(field)) { lastReason = 'value-mismatch'; return null; }
        if (chineseProblem(text)) { lastReason = 'chinese'; return null; }
        if (text!==field.value) {
            field.value=text;
            if (!typed.safe(text,fresh) || !signalValueMatches(field)) { lastReason = 'punct-mismatch'; return null; }
            typed = snapshot();
        }
        return {...snapshot(),text};
    };
    check.clear = () => { typed = null; trustedUntil = 0; };
    check.afterAppend = () => typed && typed.rev===configRev && typed.safe() ? () => {typed=snapshot();} : null;
    check.reason = () => lastReason || 'unknown';
    return check;
}

// Send, edit and GIF buttons can keep the same icon as a translation arrives.
// Capture before the normal click callback, including the manual review route.
function bindSignalPress(button, field, blocked) {
    let press;
    button.addEventListener('pointerdown', e => {
        press = e.isTrusted && e.button===0 && !blocked() && signalValueMatches(field)
            ? {pointer:e.pointerId,rev:configRev,safe:signalScope(state,field)} : null;
    },true);
    button.addEventListener('pointercancel',()=>{press=null;},true);
    button.addEventListener('pointerleave',e=>{if(e.buttons)press=null;},true);
    button.addEventListener('click',e=>{
        const start=press;
        press=null;
        if(e.isTrusted && e.detail===1 && start && (e.pointerId==null || start.pointer===e.pointerId) &&
            start.rev===configRev && !blocked() && start.safe() && signalValueMatches(field))return;
        e.preventDefault();
        e.stopImmediatePropagation();
    },true);
}

module.exports = {signalValueMatches,signalEdits,trackPlain,bindSignalPress};
