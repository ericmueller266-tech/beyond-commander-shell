// A composer inside its own dialog is legitimate. Only another visible modal blocks it.
function modalBlocks(input) {
  return [...document.querySelectorAll('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.dlg-overlay,.gif-overlay')]
    .some(n => !n.contains(input) && !n.closest('[hidden],[aria-hidden="true"]') &&
      n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
}

function watchComposer(input) {
  const quote = () => {
    const area = input.closest('footer,.CompositionArea,.module-composition-area,[data-testid="conversation-compose-box"]') || input.parentElement;
    return area?.querySelector('.module-quote,[data-testid="quoted-message"],[data-testid="reply-context"],[data-quoted-message-id],[data-reply-to]') || null;
  };
  const signature = node => node && JSON.stringify([node.dataset.quotedMessageId,node.dataset.replyTo,node.dataset.id,node.textContent]);
  const original = quote(), before = signature(original);
  return () => original === quote() && signature(original) === before && !modalBlocks(input) &&
    (!globalThis.__sdGate || !!globalThis.__sdGate.thread());
}

function signalScope(state, input) {
  const quote = state.replyTo?.messageId, editing = state.editing, original = input.value;
  return () => input.isConnected && !state.threadLoading && input.value === original &&
    quote === state.replyTo?.messageId && editing === state.editing && !modalBlocks(input);
}

function replace(source, changes) {
  for (const [from,to] of changes) {
    if (source.split(from).length !== 2) throw Error('Composer guard anchor changed: '+from);
    source = source.replace(from,to);
  }
  return source;
}

function web(source) {
  return replace(source,[
    ['function snapshot(el = editor) { return { el, epoch,',modalBlocks+'\n    '+watchComposer+
      '\n    function snapshot(el = editor) { return { el, safe:el && watchComposer(el), epoch,'],
    ['return !!s && s.el === editor && visible(s.el)', 'return !!s && s.el === editor && visible(s.el) && s.safe()'],
    ['const owner = {epoch, config:configRev, mark:stamp(el)};', 'const safeWrite = watchComposer(el);\n        $&'],
    ['if (editor !== el || !el.isConnected || !visible(el) || epoch !== owner.epoch',
     "if (!safeWrite()) throw Object.assign(Error('引用或弹窗已变化，已停止写入'),{contextChanged:true});\n            $&"],
    // Remember the failed request while its own consent dialog is visible.
    // Retry only after that dialog closes and the original snapshot still matches.
    ['if (e?.consent) consentDraft = el;', ''],
    ['if (currentChat()) {', 'if (e?.consent) consentDraft = s;\n            if (currentChat()) {'],
    ['consentDraft = el;', 'consentDraft = s;'],
    ['const el = consentDraft; consentDraft = null;', 'const draft = consentDraft; consentDraft = null;'],
    ['if (el && el === editor && visible(el) && value(el)) translateDraft(el, false);',
     'if (draft && valid(draft)) translateDraft(draft.el, false);'],
    ['const currentChat = () => editor === el && visible(el)', '$& && s.safe()'],
    ['const owner = { input, mark: stamp(input), epoch,', 'const owner = { input, safe:watchComposer(input), mark: stamp(input), epoch,'],
    ['input === owner.input && epoch === owner.epoch', 'input === owner.input && owner.safe() && epoch === owner.epoch']
  ]);
}

function signal(source) {
  return modalBlocks+'\n'+signalScope+'\n'+replace(source,[
    ['async function translateDraft(){','let draftRequest=0;\n async function translateDraft(){'],
    ['const s=snap(),rev=configRev,requestedProvider=cfg.draft;if(!s.text.trim())return;busy=true;',
     "$&const canWrite=signalScope(state,input),ticket=++draftRequest;"],
    ['const busyGuard=setTimeout(()=>{if(busy){busy=false;', 'const busyGuard=setTimeout(()=>{if(busy&&ticket===draftRequest){draftRequest++;busy=false;'],
    ['if(!isSameDraft(s,snap())||rev!==configRev){',
     'if(ticket!==draftRequest)return;if(!isSameDraft(s,snap())||rev!==configRev||composing||!canWrite()||!out?.trim()){'],
    ['finally{clearTimeout(busyGuard);busy=false;}', 'finally{clearTimeout(busyGuard);if(ticket===draftRequest)busy=false;}'],
    ['const s=snap(),rev=configRev,generation=++replyGeneration,source=msg.text;',
     '$&const canWrite=signalScope(state,input);'],
    ['if(document.hidden||!current())return toast(', 'if(document.hidden||!current()||!canWrite())return toast(']
  ]);
}
module.exports={web,signal,watchComposer,signalScope,modalBlocks};
