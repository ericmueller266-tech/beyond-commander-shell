function clearWorkspaceSearch() {
  const input = $('search');
  input.value = '';
  if (currentWorkspace()) renderSidebar(currentWorkspace(), true);
  input.focus();
}
$('search').addEventListener('input', () => { if (currentWorkspace()) renderSidebar(currentWorkspace(), true); });
$('search').addEventListener('keydown', ev => {
  if (!currentWorkspace() || currentWorkspace().locked || !$('modalRoot').hidden || !ev.target.value.trim() || ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
  if (ev.key === 'Escape') { ev.preventDefault(); clearWorkspaceSearch(); return; }
  if (ev.key !== 'ArrowDown' && ev.key !== 'Enter') return;
  const rows = $('list').querySelectorAll('.ws');
  if (ev.key === 'ArrowDown' && rows.length) { ev.preventDefault(); rows[0].focus(); }
  if (ev.key === 'Enter' && rows.length === 1) { ev.preventDefault(); rows[0].click(); }
});
