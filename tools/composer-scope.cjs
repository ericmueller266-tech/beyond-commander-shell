// A composer inside its own dialog is legitimate. Only another visible modal blocks it.
function modalBlocks(input) {
  return [...document.querySelectorAll('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.dlg-overlay,.gif-overlay')]
    .some(n => !n.contains(input) && !n.closest('[hidden],[aria-hidden="true"]') &&
      n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
}

function watchComposer(input) {
  const area = input.closest('footer,.CompositionArea,.module-composition-area,[data-testid="conversation-compose-box"],[class*="composer" i],form') || input.parentElement;
  const selector = '.module-quote,[data-testid*="quoted" i],[data-testid*="reply-context" i],[data-testid*="reply-preview" i],[data-quoted-message-id],[data-reply-to],[class*="reply-preview" i],[aria-label^="Replying to" i],[aria-label^="正在回复"]';
  const quote = () => area?.querySelector(selector) || null;
  const signature = node => node && JSON.stringify([node.dataset.quotedMessageId,node.dataset.replyTo,node.dataset.id,node.dataset.messageId,node.textContent]);
  const original = quote(), before = signature(original);
  // One observer per composer, including changes which were reverted before
  // translation completed. Drain pending records during synchronous rechecks.
  const history = watchComposer.history ??= new WeakMap();
  let entry=history.get(area);
  if (!entry && area && typeof MutationObserver==='function') {
    const update=records=>{
      for (const r of records) {
        const target=r.target.nodeType===1?r.target:r.target.parentElement;
        if (target?.closest(selector) || [...r.addedNodes,...r.removedNodes].some(n=>n.matches?.(selector)||n.querySelector?.(selector))) {
          entry.version++;
          return;
        }
      }
    };
    const observer=new MutationObserver(update);
    entry={version:0,read:()=>{update(observer.takeRecords());return entry.version;}};
    observer.observe(area,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['data-quoted-message-id','data-reply-to','data-id','data-message-id']});
    history.set(area,entry);
  }
  const version=entry?.read();
  return () => version===entry?.read() && original === quote() && signature(original) === before && !modalBlocks(input) &&
    (!globalThis.__sdGate || !!globalThis.__sdGate.thread());
}

function signalScope(state, input) {
  const quote = state.replyTo, id = quote?.messageId, editing = state.editing, messageId = editing?.messageId, original = input.value;
  const chat = state.activeId, revision=state.replyRevision, files = [...(state.pendingAttachments || [])];
  // Only the user's new gesture can adopt a different quote. A translation,
  // in-flight authorization or caption must still match the original quote.
  return (expected=original, freshQuote=false) => input.isConnected && !state.threadLoading && input.value === expected &&
    chat === state.activeId && (freshQuote || revision===state.replyRevision && quote === state.replyTo && id === state.replyTo?.messageId) &&
    files.length === (state.pendingAttachments?.length || 0) && files.every((file,i)=>state.pendingAttachments[i]===file) &&
    editing === state.editing && messageId === state.editing?.messageId && !modalBlocks(input);
}

function replace(source, changes) {
  for (const [from,to] of changes) {
    if (source.split(from).length !== 2) throw Error('Composer guard anchor changed: '+from);
    source = source.replace(from,to);
  }
  return source;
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
module.exports={signal,watchComposer,signalScope,modalBlocks};
