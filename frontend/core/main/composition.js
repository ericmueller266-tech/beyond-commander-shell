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
