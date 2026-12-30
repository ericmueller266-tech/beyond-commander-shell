// Editors, buttons and events are opaque identities here. Only the world that
// observed an input may vouch for its draft or acknowledge its dispatch.
function createSendGate({
    now, onCancel, exact, beginRead, verifyDraft, recheckRequired,
    usable, current, blocked, buttonFor, enterOnly, triggerSend,
    manualSnapshot, routeChanged, needsReview, confirmDraft, language, manualAllowed,
    disabled, unobstructed, afterSend, notify
}) {
    let revision = 0;
    let state = {phase: 'idle'};
    // The IME marker must not keep an abandoned editor's DOM alive.
    let composing = null, committed = new WeakSet(), imeUntil = 0;
    const accepted = new WeakSet();
    const verifying = () => state.phase === 'verifying' || state.phase === 'dispatching';
    const ticket = () => state.phase === 'dispatching' ? state.ticket : null;

    function cancel(reason) {
        revision++;
        // An in-flight host read still owns the lock until its finally block.
        // Revocation must invalidate its result even if the text is unchanged.
        state = {phase: verifying() ? 'verifying' : 'idle'};
        onCancel(reason);
    }

    function startComposition(el) {
        if (!el) return;
        composing = el;
        cancel();
    }
    function endComposition(el) {
        composing = null;
        committed = new WeakSet(el ? [el] : []);
        imeUntil = now() + 100;
    }
    function blur(el) {
        if (composing === el) composing = null;
    }

    async function verify(el, text, language, stage = 'write', final) {
        // Even a failed local read needs the host read to classify hidden nodes.
        const control = final && (final.button || el);
        const matched = exact(el, text, stage, control);
        const read = beginRead(el, control);
        try {
            const request = {tag: read.tag, text, language, stage};
            if (final?.requireModel) request.requireModel = true;
            if (final?.commitProof) request.commitProof = true;
            const decision = await verifyDraft(request, 2200);
            if (final && (final.requireModel || stage==='media' || stage==='voice' || recheckRequired(el))) final.check = read.recheck;
            return matched && (decision === 'ok' || decision === 'review') &&
                read.current() && exact(el, text, stage, control);
        } finally {
            read.clear();
        }
    }

    async function release(el, button, manual = false) {
        if (verifying()) return;
        const draft = manual ? manualSnapshot(el) : current();
        const seq = revision;
        let identity = [];
        if (manual) try { identity = JSON.parse(draft.mark) || []; } catch { /* 仅用于显示 */ }
        if (!routeReady(el, button)) return routeChanged();
        if (!usable(draft) || draft.el !== el || needsReview() ||
            !startVerification()) return cancel('草稿或保护状态已改变，未发送');
        try {
            if (!confirmDraft(draft, button, manual, identity)) return;
            const final = {button, requireModel:draft.requireModel, commitProof:draft.commitProof};
            const stage=manual || draft.targetHan && language()==='zh-CN' ? 'confirmed' : 'send';
            let verified=false;
            while (revision === seq && usable(draft)) {
                if (!await verify(el, draft.text, language(), stage, final)) break;
                // Clearing the native editor on click can take focus from the
                // next IME candidate. After it commits, acquire a fresh check.
                const composingNext=draft.waitForComposition?.();
                if (!composingNext) { verified=true; break; }
                await composingNext;
            }
            if (!verified || revision !== seq || !usable(draft) || !routeReady(el, button, disabled) ||
                manual && !manualAllowed() || !draftAllowed(draft, manual) || final.check && !final.check()) {
                return cancel('输入框、编辑器草稿或保护状态不一致，未发送');
            }
            if (button && !unobstructed(button)) return notify('发送按钮被遮挡，请先关闭浮层或滚动到按钮后再发送');
            let sent=false;
            try { sent=dispatch(draft, button, manual, seq, final.check); return sent; }
            finally { afterSend(el, draft.text, draft, sent); }
        } catch {
            cancel('指挥舱未确认编辑器草稿，已停止发送。请检查连接或刷新页面。');
        } finally {
            finishVerification();
        }
    }
    async function releaseMedia(el, button, currentSurface, voiceText = '', handoff) {
        const seq = revision;
        if (!currentSurface() || !startVerification()) return;
        try {
            const final = {button};
            if (voiceText && blocked(voiceText) ||
                !await verify(el, voiceText, language(), voiceText ? 'voice' : 'media', final) || seq !== revision ||
                !currentSurface() || !(button ? unobstructed(button) : enterOnly(el,handoff)) || !final.check()) {
                return cancel(voiceText ? '无法核对语音旁的草稿，未发送' : '无法确认附件说明为空，未发送');
            }
            dispatch({el, currentSurface, handoff}, button, false, seq, final.check);
        } catch {
            cancel(voiceText ? '语音发送核对失败，未发送' : '附件说明核对失败，未发送');
        } finally {
            finishVerification();
        }
    }
    function startVerification() {
        if (state.phase !== 'idle') return false;
        state = {phase: 'verifying'};
        return true;
    }
    function finishVerification() {
        state = {phase: 'idle'};
    }
    function draftAllowed(draft, manual) {
        return manual || (current() === draft && !blocked(draft.text,draft));
    }
    function routeReady(el, button, disabled = () => false) {
        return button ? button === buttonFor(el, button) && !disabled(button) : enterOnly(el);
    }
    function dispatch(draft, button, manual, seq, recheck) {
        if (state.phase !== 'verifying' || seq !== revision) return false;
        try {
            return triggerSend(draft.el, button, event => {
                state = {
                    phase: 'dispatching',
                    ticket: {state: draft, button, manual, seq, recheck, [button ? 'click' : 'enter']: event, until: now() + 300}
                };
            }, draft.handoff) === true;
        } finally {
            // Revocation is synchronous. Neither a microtask nor a later click can
            // reuse this permit, even while the 300 ms upper bound is still open.
            state = {phase: 'verifying'};
        }
    }
    function matches(button, admitted = false) {
        const t = ticket();
        return !!t && t.button === button && (admitted || t.until >= now()) && t.seq === revision &&
            (t.state.currentSurface ? t.state.currentSurface() :
              usable(t.state) && exact(t.state.el, t.state.text, 'send', button || t.state.el) &&
              buttonFor(t.state.el, button) === button && draftAllowed(t.state, t.manual));
    }
    function acceptEnter(event, target, field, desktop) {
        const t = ticket();
        if (t?.enter !== event || target !== t.state.el || field !== target ||
            !matches(null) || !enterOnly(field)) return false;
        t.enter = null;
        if (desktop) t.admitted = event;
        else {
            t.captured = event;
            accepted.add(event);
        }
        return true;
    }
    function acceptButton(event, button, routedEditor, el, submit, formMatches) {
        const t = ticket();
        if (!t || !button || !matches(button)) return false;
        if (event === t.click && !t.clicked && routedEditor === el && el === t.state.el) t.clicked = true;
        else if (submit && t.clicked && !t.submitted && formMatches() && el === t.state.el) t.submitted = true;
        else return false;
        t.admitted = event;
        accepted.add(event);
        return true;
    }
    function acknowledge(kind, target, capturing) {
        const t = ticket();
        if (!t) return false;
        if (kind === 'enter') {
            const event = t.captured;
            if (!event || !capturing(event) || !accepted.has(event) ||
                !matches(null) || !enterOnly(target)) return false;
            t.captured = null;
        } else {
            if (!['click','submit'].includes(kind) || !(kind==='click' ? t.clicked : t.submitted) ||
                t[kind + 'Checked'] || !matches(target)) return false;
            t[kind + 'Checked'] = true;
        }
        return true;
    }

    function finalModel(kind, button, event) {
        const t = ticket();
        // Admission has a deadline. Once inside that exact capture, a slow
        // model read cannot change the event identity or yield to another task.
        const admitted = !!event && t?.admitted === event && event.eventPhase === 1;
        return !!t && (kind==='enter' ? t.enter===null : t[kind+'Checked']) &&
            matches(button, admitted) && t.recheck?.('-'+kind) && matches(button, admitted);
    }

    return {
        get phase() { return state.phase; },
        get sequence() { return revision; },
        get verifying() { return verifying(); },
        get approved() { return ticket(); },
        get ime() { return composing; },
        justCommitted: el => committed.has(el) && now() < imeUntil,
        startComposition, endComposition, blur, cancel,
        release, releaseMedia, verify,
        accepted, acceptEnter, acceptButton, acknowledge, finalModel
    };
}
