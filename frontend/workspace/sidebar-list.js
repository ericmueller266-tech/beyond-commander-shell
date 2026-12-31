function createSidebar() {
  // 侧栏只在显示的内容真的变了才重建（以前每次状态推送——包括切换窗口、来一条新消息——都整表拆掉重建）。
  // 只是换了选中的窗口：原地改一下高亮。
  let listSig = '', listQuery = null, activeRow = null;
  // Reuse account rows while the user narrows and clears the same search.
  const searchRows = new Map();
  function markActive(list, activeId) {
    if (activeRow && Number(activeRow.dataset.tab) === activeId) return;
    activeRow?.classList.remove('active');
    activeRow = Number.isSafeInteger(activeId) ? list.querySelector('.ws[data-tab="' + activeId + '"]') : null;
    activeRow?.classList.add('active');
  }
  let lockedId, seenUnread = new Map();
  function refreshList(s, sameData = false) {
    const list = $('list'), q = $('search').value.trim().toLowerCase();
    const sig = sameData ? listSig : JSON.stringify([s.theme, [...collapsed], s.sidebarOrder, s.groups, s.workspaces.map(w => ({ ...w, actualUnread:undefined, icon: iconSig(w.icon) })), s.external]);
    if (sidebarDrag || (sig === listSig && q === listQuery)) {
      markActive(list, s.activeId);
      return;
    }
    if (sig !== listSig) searchRows.clear();
    const focused = document.activeElement;
    let restoreFocus = '';
    if (!s.locked && $('modalRoot').hidden && list.contains(focused)) {
      if (focused.dataset.workspace) restoreFocus = '[data-workspace="' + CSS.escape(focused.dataset.workspace) + '"]';
      else if (focused.dataset.tab) restoreFocus = '.ws[data-tab="' + CSS.escape(focused.dataset.tab) + '"]';
      else if (focused.matches('.group-head')) restoreFocus = '[data-section="' + CSS.escape(focused.parentElement.dataset.section) + '"] > .group-head';
    }
    const next = document.createDocumentFragment();
    buildList(s, q, next);
    list.replaceChildren(next);
    if (restoreFocus) (list.querySelector(restoreFocus) || $('search')).focus({preventScroll:true});
    activeRow = list.querySelector('.ws.active');
    listSig = sig;
    listQuery = q;
    seenUnread = new Map(s.workspaces.map(w => [w.key, w.unread || 0]));
  }
  function buildList(s, q, list) {
    const groups = s.groups || [], buckets = new Map(groups.map(g => [g.id, []]));
    const loose = [];
    for (const w of s.workspaces) (buckets.get(w.group) || loose).push(w);
    const match = w => matches(q, nm(w), w.name, w.note, w.serial, w.seq, w.remark);
    function workspaceRow(w) {
      let node = searchRows.get(w.key);
      if (!node) { node = row(w, seenUnread.get(w.key), s.activeId); searchRows.set(w.key, node); }
      else {
        node.classList.toggle('active', w.state === 'open' && w.tabId === s.activeId);
        node.classList.remove('fresh');
      }
      return node;
    }
    const sorted = (items, id) => SidebarOrder.ordered(items, s.sidebarOrder?.[id], w => w.key);
    const sumUnread = items => items.reduce((a,w)=>a + (w.unread || 0),0);
    // 自定义分组（谷歌、ADS 都能放；收起来也照样显示未读数）
    for (const g of groups) {
      const items = buckets.get(g.id);
      const shown = q ? items.filter(match) : items;
      if (q && !shown.length) continue;
      const sec = group('g:' + g.id, g.name, shown.length, sumUnread(shown), { custom: g });
      if (!items.length) sec.append(el('p', { class: 'group-empty', text: '把左侧的窗口拖到这里，或者右键窗口 → 移到分组。' }));
      if (!sec.classList.contains('collapsed')) for (const w of sorted(shown, 'g:' + g.id)) sec.append(workspaceRow(w));
      list.append(sec);
    }


    if (s.sidebarOrder?.sections?.length) {
      list.append(...SidebarOrder.ordered([...list.children],s.sidebarOrder.sections,sec=>sec.dataset.section));
    }
    // R55：没分组的窗口单独成一组“未分组”，固定在最下面（可以收起，收起来也显示未读数）；
    // 组里面仍按谷歌 / ADS / 比特排，拖动排序、拖进别的分组都和以前一样。
    const visibleLoose = q ? loose.filter(match) : loose;
    const looseShown = ['chrome','ads','bit','signal','signalDesktop'].map(type => [type, sorted(visibleLoose.filter(w=>w.type===type),type)]).filter(([,rows]) => rows.length);
    if (looseShown.length) {
      const box = group('ungrouped', groups.length ? '未分组' : '全部窗口', visibleLoose.length, sumUnread(visibleLoose), { fixed: true });
      if (!box.classList.contains('collapsed')) for (const [type, rows] of looseShown) {
        const sec=group(type,'',0,0,{flat:true,accept:type});
        for (const w of rows) sec.append(workspaceRow(w));
        box.append(sec);
      }
      list.append(box);
    }
    for (const x of s.external.filter(x=>matches(q,x.name))) list.append(extRow(x, s.activeId));
    if (!q) list.append(el('button', { class: 'add-group', onclick: () => newGroup() }, svg('M12 5v14M5 12h14'), '新建分组'));
    else if (!list.childElementCount) list.append(el('p', { class:'group-empty', role:'status', text:'没有匹配的账号或窗口' }),
      el('button', {class:'add-group', onclick:clearWorkspaceSearch}, '清除搜索'));
  }

  return function renderSidebar(s, sameData) {
    refreshList(s, sameData);
    if (s.activeId !== lockedId) {
      lockedId = s.activeId;
      const a = activeRow;
      if (a) { a.classList.add('locking'); setTimeout(() => a.classList.remove('locking'), 320); }
    }
  };
}
