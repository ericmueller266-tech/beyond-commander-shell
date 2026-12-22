// Editors, buttons and events are opaque identities here. Only the world that
// observed an input may vouch for its draft or acknowledge its dispatch.
function createSendGate({
    now, clearTimer, onCancel, exact, beginRead, verifyDraft, recheckRequired,
    usable, current, blocked, buttonFor, enterOnly, triggerSend,
    manualSnapshot, routeChanged, needsReview, confirmDraft, language, manualAllowed,
    disabled, unobstructed, afterSend, notify
}) {
    let revision = 0;
    let state = {phase: 'idle'};
    let composing = null, committed = null, imeUntil = 0, lastEnter = -Infinity;
    const accepted = new WeakSet();
    const verifying = () => state.phase === 'verifying' || state.phase === 'dispatching';
    const held = () => state.phase === 'holding' ? state.press : null;
    const ticket = () => state.phase === 'dispatching' ? state.ticket : null;

    function cancel(reason) {
        revision++;
        clearTimer(held()?.timer);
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
        committed = el;
        imeUntil = now() + 100;
    }
    function blur(el) {
        if (composing === el) composing = null;
        if (held()?.el === el) cancel();
    }
    function hold(press) {
        if (state.phase !== 'idle') return false;
        state = {phase: 'holding', press};
        return true;
    }
    function keyUp(el, trusted) {
        const press = held();
        if (!press || press.el !== el || !trusted) return;
        clearTimer(press.timer);
        state = {phase: 'idle'};
        if (now() - lastEnter >= 450) return cancel('长按回车已取消发送，草稿已保留');
        return press;
    }

    async function verify(el, text, language, stage = 'write', final) {
        // Even a failed local read needs the host read to classify hidden nodes.
        const matched = exact(el, text);
        const read = beginRead(el);
        try {
            const decision = await verifyDraft({tag: read.tag, text, language, stage}, 2200);
            if (final && recheckRequired(el)) final.check = read.recheck;
            return matched && (decision === 'ok' || decision === 'review') &&
                read.current() && exact(el, text);
        } finally {
            read.clear();
        }
    }

    async function release(el, button, manual = false) {
        const draft = manual ? manualSnapshot(el) : current();
        const seq = revision;
        let identity;
        try { identity = JSON.parse(draft.mark); }
        catch { return cancel('无法识别当前会话，未发送'); }
        if (!Array.isArray(identity)) return cancel('无法识别当前会话，未发送');
        if (!routeReady(el, button)) return routeChanged();
        if (verifying() || held() || !usable(draft) || draft.el !== el || needsReview() ||
            !startVerification()) return cancel('草稿或保护状态已改变，未发送');
        try {
            if (!confirmDraft(draft, button, manual, identity)) return;
            const final = {};
            if (revision !== seq || !usable(draft) ||
                !await verify(el, draft.text, language(), manual ? 'confirmed' : 'send', final) ||
                revision !== seq || !usable(draft) || !routeReady(el, button, disabled) ||
                manual && !manualAllowed() || !draftAllowed(draft, manual) || final.check && !final.check()) {
                return cancel('输入框、编辑器草稿、会话或保护状态不一致，未发送');
            }
            if (button && !unobstructed(button)) return notify('发送按钮被遮挡，请先关闭浮层或滚动到按钮后再发送');
            try { dispatch(draft, button, manual, seq); }
            finally { afterSend(el, draft.text); }
        } catch {
            cancel('指挥舱未确认编辑器草稿，已停止发送。请检查连接或刷新页面。');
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
        return manual || (current() === draft && !blocked(draft.text));
    }
    function routeReady(el, button, disabled = () => false) {
        return button ? button === buttonFor(el) && !disabled(button) : enterOnly(el);
    }
    function dispatch(draft, button, manual, seq) {
        if (state.phase !== 'verifying' || seq !== revision) return false;
        try {
            triggerSend(draft.el, button, event => {
                state = {
                    phase: 'dispatching',
                    ticket: {state: draft, button, manual, seq, [button ? 'click' : 'enter']: event, until: now() + 300}
                };
            });
            return true;
        } finally {
            // Revocation is synchronous. Neither a microtask nor a later click can
            // reuse this permit, even while the 300 ms upper bound is still open.
            state = {phase: 'verifying'};
        }
    }
    function matches(button) {
        const t = ticket();
        return !!t && t.button === button && t.until >= now() && t.seq === revision &&
            usable(t.state) && buttonFor(t.state.el) === button && draftAllowed(t.state, t.manual);
    }
    function acceptEnter(event, target, field, desktop) {
        const t = ticket();
        if (t?.enter !== event || target !== t.state.el || field !== target ||
            !matches(null) || !enterOnly(field)) return false;
        t.enter = null;
        if (!desktop) {
            t.captured = event;
            accepted.add(event);
        }
        return true;
    }
    function acceptButton(event, button, routedEditor, el, submit, formMatches) {
        const t = ticket();
        if (!t || !button || !matches(button)) return false;
        if (event === t.click && !t.clicked && routedEditor === el) t.clicked = true;
        else if (submit && t.clicked && !t.submitted && formMatches() && el === t.state.el) t.submitted = true;
        else return false;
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
            if (!['click','submit'].includes(kind) || t[kind + 'Checked'] || !matches(target)) return false;
            t[kind + 'Checked'] = true;
        }
        return true;
    }

    return {
        get phase() { return state.phase; },
        get sequence() { return revision; },
        get held() { return held(); },
        get verifying() { return verifying(); },
        get approved() { return ticket(); },
        get ime() { return composing; },
        justCommitted: el => el === committed && now() < imeUntil,
        rapidEnter: () => now() - lastEnter < 250,
        markEnter() { lastEnter = now(); },
        startComposition, endComposition, blur, hold, keyUp, cancel,
        release, verify,
        accepted, acceptEnter, acceptButton, acknowledge
    };
}
