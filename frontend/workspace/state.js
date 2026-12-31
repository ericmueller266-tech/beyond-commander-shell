// A host snapshot supersedes optimistic selection. A placement-only reply
// must not invalidate the row cache or overwrite a newer window selection.
function createWorkspaceState() {
  let current = null;
  function accept(s, selectionOnly, beforeSwitch) {
    if (!s || (current && s.layoutEpoch < current.layoutEpoch)) return null;
    if (!selectionOnly) {
      const muted = new Set(s.mutedBrowsers || []);
      s = {...s, workspaces:s.workspaces.map(w => muted.has(w.key)
        ? {...w, muted:true, actualUnread:w.actualUnread ?? w.unread ?? 0, unread:0} : w)};
    }
    if (current?.activeId !== s.activeId || !s.navMode || s.locked) beforeSwitch();
    current = s;
    return s;
  }
  function selection(delta, request, render, placed) {
    const s = current, id = delta.activeId;
    if (s && delta.layoutEpoch < s.layoutEpoch) return;
    if (!s || s.locked || (id != null && !s.workspaces.some(w => w.tabId === id) && !s.external.some(w => w.id === id))) {
      request();
      return;
    }
    if (id != null && id === s.activeId && delta.layoutEpoch === s.layoutEpoch && delta.navMode === s.navMode) {
      current = {...s, shownId:delta.shownId};
      placed(delta.shownId === id);
      return;
    }
    render({...s, activeId:id, navMode:delta.navMode, layoutEpoch:delta.layoutEpoch, shownId:delta.shownId}, true);
  }
  return {
    read: () => current,
    accept, selection,
    noticeSeen(version) { if (current) current = {...current, noticeVersion:version}; },
    setCompatibility(on) { if (current) current = {...current, compatDisplay:on}; }
  };
}
