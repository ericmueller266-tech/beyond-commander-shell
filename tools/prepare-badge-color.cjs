const fs = require('node:fs');
const path = require('node:path');

function paintWorkspaceBadge(node, key) {
  if (!node || !key) return node;
  node.dataset.badgeWorkspace = key;
  const color = store.get('cmd:badgeColor:' + key, '');
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
    node.style.removeProperty('background');
    node.style.removeProperty('color');
    return node;
  }
  const [r,g,b] = color.slice(1).match(/../g).map(hex => {
    const n = parseInt(hex,16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  node.style.setProperty('background', color, 'important');
  node.style.setProperty('color', 0.2126*r + 0.7152*g + 0.0722*b > 0.179 ? '#000' : '#fff', 'important');
  return node;
}

async function editWorkspaceBadge(w) {
  const key = 'cmd:badgeColor:' + w.key;
  const saved = store.get(key, '');
  const picker = el('input', {type:'color', 'aria-label':'通知角标颜色',
    value:/^#[0-9a-f]{6}$/i.test(saved) ? saved : '#e5484d'});
  const result = await openModal('「' + nm(w) + '」的通知角标颜色', [picker], [
    btn('取消', () => closeModal(null)), btn('恢复默认', () => closeModal('')),
    btn('保存', () => closeModal(picker.value), 'primary')
  ]);
  if (result === null || (result !== '' && !/^#[0-9a-f]{6}$/i.test(result))) return;
  store.set(key,result);
  for (const badge of document.querySelectorAll('[data-badge-workspace]')) {
    if (badge.dataset.badgeWorkspace === w.key) paintWorkspaceBadge(badge,w.key);
  }
}

module.exports = function prepareBadgeColor(directory) {
  const app = path.join(directory,'app.js');
  let source = fs.readFileSync(app,'utf8');
  if (source.includes('function editWorkspaceBadge(')) return;
  function change(before,after) {
    if (!source.includes(before)) throw Error('Missing workspace badge anchor: '+before);
    source=source.replaceAll(before,after);
  }
  change('async function wsMenu(w) {', paintWorkspaceBadge.toString()+'\n'+editWorkspaceBadge.toString()+'\nasync function wsMenu(w) {');
  change("    { id: 'notifications',","    { id: 'badgeColor', icon: I.image, label: '通知角标颜色…' },\n    { id: 'notifications',");
  change("  else if (id === 'notifications')","  else if (id === 'badgeColor') await editWorkspaceBadge(w);\n  else if (id === 'notifications')");
  change('function flag(type, name, state, unread = 0, icon = null)', 'function flag(type, name, state, unread = 0, icon = null, key = null)');
  change('if (mark) f.append(mark);','if (mark) f.append(unread > 0 ? paintWorkspaceBadge(mark,key) : mark);');
  change('w.unread || 0, w.icon)', 'w.unread || 0, w.icon, w.key)');
  change('w.unread || 0,w.icon)', 'w.unread || 0,w.icon,w.key)');
  change('countPill(w.unread || 0)', 'paintWorkspaceBadge(countPill(w.unread || 0), w.key)');
  change("cur.unread ? el('span', { class: 'now-unread', text: badgeText(cur.unread) + ' 条未读' })", "cur.unread ? paintWorkspaceBadge(el('span', { class: 'now-unread', text: badgeText(cur.unread) + ' 条未读' }), cur.key)");
  change("el('span', { class: 'ui-count', title: `${w.unread} 条未读`, text: exact(w.unread) })", "paintWorkspaceBadge(el('span', { class: 'ui-count', title: `${w.unread} 条未读`, text: exact(w.unread) }), w.key)");
  fs.writeFileSync(app,source);
};
