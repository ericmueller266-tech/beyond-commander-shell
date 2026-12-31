// Requests and editor writes have different lifetimes. Aborting a request does
// not release an editor still being verified by the host.
function createTranslationSlot() {
    let active = null;
    return {
        get busy() { return active !== null; },
        owns(job) { return !!job && active === job; },
        track(job) { active = job; },
        finish(job) { if (active === job) active = null; },
        cancel() {
            const previous = active;
            active = null;
            previous?.cancel();
        }
    };
}

function createEditorWrites() {
    let writer = null;
    return {
        get busy() { return writer !== null; },
        get target() { return writer?.target ?? null; },
        begin() {
            if (writer) throw Error('正在核对输入框，请稍后重试');
            const lease = {
                target: null,
                close() { if (writer === lease) writer = null; }
            };
            writer = lease;
            return lease;
        },
        expect(target) {
            if (!writer) throw Error('输入状态已变化，请重试');
            writer.target = target;
            return writer;
        }
    };
}

// Store the two sides together. Undo and Chinese-target checks must consult
// the same pair, including when the original is an intentionally empty draft.
function createDraftHistory() {
    let original = null, result = null;
    return {
        get original() { return original; },
        get result() { return result; },
        remember(before, after) { original = before; result = after; },
        clear() { original = result = null; },
        forgetOriginal() { original = null; }
    };
}

// Explicit confirmation expires. A verified safe-composer handoff supplies
// its own proof, but never grants permission for a different draft.
function createDraftConfirmation(valid, hide) {
    let pending = null, timer;
    function cancel() {
        pending = null;
        clearTimeout(timer);
        timer = undefined;
        hide();
    }
    function matches() {
        const current = pending;
        return !!current && valid(current) && pending === current;
    }
    return {
        matches,
        cancel,
        invalidateChanged() { if (pending && !matches()) cancel(); },
        acceptWritten(snapshot) { pending = snapshot; },
        prompt(snapshot) {
            pending = snapshot;
            clearTimeout(timer);
            const id = setTimeout(() => { if (timer === id) cancel(); }, 5000);
            timer = id;
        }
    };
}
