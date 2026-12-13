const fs = require('node:fs');
const path = require('node:path');

function paintWorkspaceBadge(node, key, sample) {
  if (!node || !key) return node;
  node.dataset.badgeWorkspace = key;
  const color = sample ?? store.get('cmd:badgeColor:' + key, '');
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
  const picker = el('input', {type:'text', maxlength:7, 'aria-label':'通知角标颜色',
    value:/^#[0-9a-f]{6}$/i.test(saved) ? saved : '#e5484d'});
  const palette = el('div'), preview = el('span',{text:'5'});
  palette.style.cssText='display:grid;grid-template-columns:repeat(7,1fr);gap:10px;margin:12px 0';
  preview.style.cssText='display:grid;place-items:center;border-radius:20px;min-width:28px;height:28px;font-weight:700';
  const field=el('div',{},preview,picker);
  field.style.cssText='display:flex;align-items:center;gap:12px';
  const save=btn('保存',()=>closeModal(picker.value),'primary');
  function update(){
    save.disabled=!/^#[0-9a-f]{6}$/i.test(picker.value);
    if(!save.disabled)paintWorkspaceBadge(preview,w.key,picker.value);
    for(const b of palette.children)b.style.outline=b.title===picker.value.toLowerCase()?'2px solid currentColor':'none';
  }
  picker.oninput=update;
  for(const hex of ['#e5484d','#e73486','#a559ef','#5651ec','#236bf0','#008fbe','#029d88','#4baa55','#88cc33','#ffca28','#ff8827','#30394a','#a4b5d5','#ffffff']){
    const b=el('button',{type:'button',title:hex,'aria-label':hex,onclick:()=>{picker.value=hex;update();}});
    b.style.cssText='appearance:none;background:'+hex+';border:1px solid #8394ad44;outline-offset:2px;border-radius:10px;min-width:0;padding:0;height:32px';
    palette.append(b);
  }
  update();
  const result = await openModal('「' + nm(w) + '」的通知角标颜色', [palette,field], [
    btn('取消', () => closeModal(null)), btn('恢复默认', () => closeModal('')),save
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
