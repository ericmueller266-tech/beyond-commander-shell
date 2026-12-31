function clearWorkspaceSearch() {
  const input = $('search');
  input.value = '';
  if (S) renderSidebar(S, true);
  input.focus();
}
$('search').addEventListener('input', () => { if (S) renderSidebar(S, true); });
$('search').addEventListener('keydown', ev => {
  if (!S || S.locked || !$('modalRoot').hidden || !ev.target.value.trim() || ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
  if (ev.key === 'Escape') { ev.preventDefault(); clearWorkspaceSearch(); return; }
  if (ev.key !== 'ArrowDown' && ev.key !== 'Enter') return;
  const rows = $('list').querySelectorAll('.ws');
  if (ev.key === 'ArrowDown' && rows.length) { ev.preventDefault(); rows[0].focus(); }
  if (ev.key === 'Enter' && rows.length === 1) { ev.preventDefault(); rows[0].click(); }
});
$('wMin').onclick = () => api.win('min');
$('wMax').onclick = () => api.win('max');
$('wClose').onclick = askQuit;
document.querySelector('.titlebar').addEventListener('dblclick', ev => { if (ev.target.closest('input, button, form, .winctl')) return; api.win('max'); });
api.on('state', st => { document.body.classList.toggle('no-round', st?.roundWindow === false); document.body.classList.toggle('g-compat', st?.compatDisplayOn === true); render(st); });
api.on('selection', delta => {
  if (S && delta.layoutEpoch < S.layoutEpoch) return;
  const id = delta.activeId;
  if (!S || S.locked || (id != null && !S.workspaces.some(w => w.tabId === id) && !S.external.some(w => w.id === id))) {
    api.requestState(); return;
  }
