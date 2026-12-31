const savedCollapsed = store.get('cmd:collapsed', []);
const collapsed = new Set(Array.isArray(savedCollapsed) ? savedCollapsed.filter(id => typeof id === 'string') : []);
function group(id, title, count, unread, opts = {}) {
  const searching = !!$('search').value.trim(), shut = !opts.flat && collapsed.has(id) && !searching;   // 搜索时全部展开
  const sec = el(opts.flat ? 'div' : 'section', { 'data-section': id, class: (opts.flat ? 'flat-accounts' : 'group') + (shut ? ' collapsed' : '') + (opts.custom ? ' custom' : '') });
  const head = opts.flat ? null : el('button', { class: 'group-head', 'aria-expanded': String(!shut), title: (shut ? '展开' : '收起') + (opts.fixed ? '' : '（拖动分组标题可以调整顺序，或右键 → 上移 / 下移分组）'), draggable: opts.fixed ? null : 'true',
    ondragstart: ev => { if (opts.fixed) return ev.preventDefault(); startSidebarDrag(ev, 'section', id); }, ondragend: endSidebarDrag,
    onclick: () => { collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id); store.set('cmd:collapsed', [...collapsed]); renderSidebar(currentWorkspace()); },
    oncontextmenu: ev => { ev.preventDefault(); if (!opts.fixed) groupMenu(id, opts.custom); } },
    svg(...I.chev), el('span', { class: 'gname', text: title }), el('span', { class: 'count', text: String(count) }),
    unread > 0 ? el('span', { class: 'group-unread', title: `${unread} 条未读`, text: badgeText(unread) }) : null);
  if (head) sec.append(head);
  function target(ev) {
    if (!sidebarDrag) return null;
    const { kind, key } = sidebarDrag;
    if (kind === 'section') {
      if (opts.flat || opts.fixed || key === id) return null;
      return { bucket: 'sections', node: head, anchor: id, edge: dropEdge(ev, head) };
    }
    const type = key.split(':')[0];
    if (!opts.custom && opts.accept !== type) return null;
    const row = ev.target.closest?.('[data-workspace]');
    if (row?.dataset.workspace === key) return null;
    return row
      ? { bucket: id, node: row, anchor: row.dataset.workspace, edge: dropEdge(ev, row) }
      : { bucket: id, node: sec, anchor: null, edge: 'end' };
  }
  sec.addEventListener('dragover', ev => {
    if (ev.defaultPrevented) return;   // R55：里面的小节（未分组里的谷歌 / ADS / 比特）已经处理了
    const dest = target(ev);
    markDrop(dest);
    if (dest) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; }
  });
  sec.addEventListener('dragleave', ev => { if (!sec.contains(ev.relatedTarget)) markDrop(null); });
  sec.addEventListener('drop', ev => {
    if (ev.defaultPrevented) return;
    const dest = target(ev), source = sidebarDrag?.key;
    if (dest) { ev.preventDefault(); moveInSidebar(dest.bucket, source, dest.anchor, dest.edge); }
    endSidebarDrag();
  });
  return sec;
}
let sidebarDrag = null, dropMark = null;
function dropEdge(ev, node) {
  const rect = node.getBoundingClientRect();
  return ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}
function markDrop(dest) {
  if (dropMark?.node === dest?.node && dropMark?.edge === dest?.edge) return;
  if (dropMark) delete dropMark.node.dataset.dropEdge;
  dropMark = dest;
  if (dest) dest.node.dataset.dropEdge = dest.edge;
}
function startSidebarDrag(ev, kind, key) {
  sidebarDrag = { kind, key, node: ev.currentTarget };
  ev.currentTarget.classList.add('dragging');
  ev.dataTransfer.effectAllowed = 'move';
  ev.dataTransfer.setData('text/plain', key);
}
function endSidebarDrag() {
  if (!sidebarDrag) return;
  sidebarDrag.node.classList.remove('dragging');
  sidebarDrag = null;
  markDrop(null);
  if (currentWorkspace()) render(currentWorkspace());
}
async function moveInSidebar(bucket, key, anchor, edge) {
  try { await api.moveSidebar(bucket, key, anchor, edge); }
  catch (e) { status('排序未保存：' + e.message, 'warn'); }
}
async function newGroup(moveKey) {
  const f = field('分组名称', '', '比如：不常用、欧洲客户、展会线索');
  const err = el('div', { class: 'err' });
  const ok = () => { const v = f.input.value.trim(); if (!v) { err.textContent = '请填写分组名称'; return; } if ((currentWorkspace().groups || []).some(g => g.name === v)) { err.textContent = `已经有叫「${v}」的分组了`; return; } closeModal(v); };
  f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) ok(); });
  const name = await openModal('新建分组', [f.node, el('p', { class: 'hint', text: '谷歌分身和 ADS 环境都能放进去。不常用的分组可以收起来，收起来时仍然显示未读数。' }), err],
    [btn('取消', () => closeModal(null)), btn('新建', ok, 'primary')]);
  if (!name) return;
  const id = await api.addGroup(name);
  if (id && moveKey) await api.setGroup(moveKey, id);
  if (id) status(`已新建分组「${name}」。` + (moveKey ? '' : '把窗口拖进去，或者右键窗口 → 移到分组。'), 'ok');
}
async function groupMenu(section, g) {
  const list = SidebarOrder.ordered((currentWorkspace().groups || []).map(g => 'g:' + g.id), currentWorkspace().sidebarOrder?.sections, id => id);
  const i = list.indexOf(section);
  const items = [{ id: 'up', icon: I.up, label: '上移分组', enabled: i > 0 }, { id: 'down', icon: I.down, label: '下移分组', enabled: i >= 0 && i < list.length - 1 }];
  if (g) items.push({ sep: true }, { id: 'rename', icon: I.edit, label: '重命名…' }, { id: 'del', icon: I.trash, label: '删除分组…', danger: true });
  const id = await ctxMenu(items);
  if (id === 'rename') {
    const f = field('分组名称', g.name);
    f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) closeModal(f.input.value.trim()); });
    const v = await openModal('重命名分组', [f.node], [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value.trim()), 'primary')]);
    if (v) await api.renameGroup(g.id, v);
  } else if (id === 'up' || id === 'down') moveInSidebar('sections', section, list[i + (id === 'up' ? -1 : 1)], id === 'up' ? 'before' : 'after');
  else if (id === 'del') {
    const ok = await confirmBox(`删除分组「${g.name}」？`, [el('p', { text: '只删除这个分组。里面的窗口会显示在未分组的账号列表中，窗口和资料都不受影响。' })], '删除分组', true);
    if (ok) await api.delGroup(g.id);
  }
}
