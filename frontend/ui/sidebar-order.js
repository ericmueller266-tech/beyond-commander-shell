'use strict';
const SidebarOrder = (() => {
  const sections = groups => ['chrome', 'ads', 'bit', 'signal', 'signalDesktop', ...groups.map(g => 'g:' + g.id), 'ext'];
  const sectionOf = w => w.group ? 'g:' + w.group : w.type;

  function ordered(items, saved, keyOf) {
    if (!Array.isArray(saved) || !saved.length) return items;
    const remaining = new Map(items.map(item => [keyOf(item), item]));
    const result = [];
    for (const key of saved) {
      if (!remaining.has(key)) continue;
      result.push(remaining.get(key));
      remaining.delete(key);
    }
    return result.concat([...remaining.values()]);
  }

  function clean(value, groups) {
    const result = {};
    const validSections = new Set(sections(groups));
    for (const [id, keys] of Object.entries(value || {})) {
      if (!Array.isArray(keys) || (id !== 'sections' && !validSections.has(id))) continue;
      result[id] = [...new Set(keys.filter(k => typeof k === 'string' &&
        (id === 'sections' ? validSections.has(k) : /^(chrome|ads|bit|native-signal|signalDesktop):.+/.test(k))))];
    }
    return result;
  }

  function move(state, bucket, source, anchor, edge) {
    const groups = sections(state.groups), saved = state.sidebarOrder || {};
    if (!['before', 'after', 'end'].includes(edge) || anchor === source) return null;
    let keys, newGroup;
    if (bucket === 'sections') {
      if (!groups.includes(source)) return null;
      keys = groups;
    } else {
      const w = state.workspaces.find(item => item.key === source);
      if (!w || !groups.includes(bucket) || (!bucket.startsWith('g:') && bucket !== w.type)) return null;
      keys = state.workspaces.filter(item => sectionOf(item) === bucket).map(item => item.key);
      newGroup = bucket.startsWith('g:') ? bucket.slice(2) : null;
    }
    keys = ordered(keys, saved[bucket], x => x).filter(key => key !== source);
    if (edge !== 'end' && !keys.includes(anchor)) return null;
    const position = edge === 'end' ? keys.length : keys.indexOf(anchor) + Number(edge === 'after');
    keys.splice(position, 0, source);
    const order = { ...saved, [bucket]: keys };
    if (bucket !== 'sections') {
      for (const [id, previous] of Object.entries(saved)) {
        if (id !== bucket && id !== 'sections' && previous.includes(source)) order[id] = previous.filter(k => k !== source);
      }
    }
    return { order, newGroup };
  }
  return { ordered, clean, move, sectionOf };
})();
if (typeof module !== 'undefined') module.exports = SidebarOrder;
