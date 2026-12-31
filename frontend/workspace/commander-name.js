function showCommanderName(value) {
  const name = (typeof value === 'string' && value.trim()) || defaultCommanderName;
  $('commanderName').textContent = name;
  $('lockTitle').textContent = name + '已锁定';
  document.title = name;
  api.syncCommanderName?.(name);
  $('btnHome').title = name + ' · 回到首页（右键改名）';
}
async function editCommanderName() {
  const saved = store.get('cmd:displayName', '');
  const f = field('指挥舱名称', saved, defaultCommanderName);
  f.input.maxLength = 40;
  f.input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); closeModal(f.input.value); }
  });
  const value = await openModal('修改指挥舱名称', [f.node, el('p', {text:'应用到指挥舱、桌面快捷方式、任务栏和托盘。清空并保存即可恢复默认名称。'})], [
    btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value), 'primary')
  ]);
  if (typeof value !== 'string') return;
  const name = value.trim();
  try { localStorage.setItem('cmd:displayName', JSON.stringify(name)); }
  catch { status('名称未保存，请检查本机存储空间。', 'warn'); return; }
  showCommanderName(name);
}
showCommanderName(store.get('cmd:displayName', ''));
$('btnHome').oncontextmenu = e => { e.preventDefault(); void editCommanderName(); };
$('btnHome').onclick = () => api.select(null);
$('dkUnread').onclick = () => api.select(null);   // 点总未读：回首页看待处理
$('dkUnread').onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); api.select(null); } };
