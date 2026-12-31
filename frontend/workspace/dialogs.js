// Keep the promise resolver private. Async work checks its original dialog
// before changing the contents of a newer one.
function bindWorkspaceDialogs($, api) {
  let modalResolve = null, owner = null;
  function openModal(title, body, actions, wide = false) {
    if (modalResolve) { closeModal(null); if(modalResolve)return Promise.resolve(null); }
    api.overlay(true);
    if(title instanceof Node)$('modalTitle').replaceChildren(title);else $('modalTitle').textContent=title;
    $('modalBody').replaceChildren(...[].concat(body).filter(Boolean));
    $('modalActions').replaceChildren(...actions.filter(Boolean));
    $('modalRoot').querySelector('.modal').classList.toggle('wide', wide);
    $('modalRoot').hidden = false;
    owner = {};
    return new Promise(r => { modalResolve = r; setTimeout(() => modalResolve === r && !$('modalRoot').contains(document.activeElement) && ($('modalBody').querySelector('input:not([type=radio]):not([type=checkbox]),.choice:not(:disabled)') || $('modalActions').querySelector('.primary,.danger') || $('modalActions').querySelector('button'))?.focus(), 0); });
  }
  function closeModal(value) {
    if(modalResolve&&$('modalActions').querySelector('button.primary')?.guardTranslation?.())return;
    $('modalRoot').hidden = true; api.overlay(false);
    const r = modalResolve; modalResolve = owner = null; r?.(value);
  }
  $('modalRoot').addEventListener('mousedown', ev => { if (ev.target === $('modalRoot')) closeModal(null); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !ev.isComposing && !$('modalRoot').hidden && !(CSS.supports('selector(select:open)') && document.querySelector('#modalBody select:open'))) closeModal(null); });
  return { openModal, closeModal, get owner() { return owner; } };
}
