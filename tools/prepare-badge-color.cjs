const fs = require('node:fs');
const path = require('node:path');

function badgePreferences() {
  const key = 'cmd:unreadBadgeColor';
  let color = store.get(key, '');
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) color = '';
  let count = 0;

  function ink() {
    if (!color) return '#ffffff';
    const [r, g, b] = color.slice(1).match(/../g).map(hex => {
      const n = parseInt(hex, 16) / 255;
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126*r + 0.7152*g + 0.0722*b > 0.179 ? '#000000' : '#ffffff';
  }

  function paint() {
    const root = document.documentElement;
    root.toggleAttribute('data-badge-color', Boolean(color));
    root.style.setProperty('--custom-badge-color', color);
    root.style.setProperty('--custom-badge-ink', ink());
  }
  function update(n) {
    count = n;
    api.setBadge(drawBadge(n), n);
  }
  function setting() {
    const picker = el('input', {type:'color', 'aria-label':'通知角标颜色', value:color || '#e5484d'});
    function save(value) {
      color = value;
      store.set(key, color);
      paint();
      if (count) update(count);
    }
    picker.addEventListener('input', () => save(picker.value));
    return el('div', {class:'setrow'}, el('b', {text:'通知角标颜色'}), picker,
      btn('恢复默认', () => { picker.value = '#e5484d'; save(''); }));
  }
  paint();
  return { setting, update, ink, background: () => color || '#e5484d' };
}

module.exports = function prepareBadgeColor(directory) {
  const app = path.join(directory,'app.js');
  let source = fs.readFileSync(app,'utf8');
  if (!source.includes('const unreadBadgeStyle =')) {
    function change(before, after) {
      if (!source.includes(before)) throw Error('Unread badge UI anchor missing: '+before);
      source = source.replace(before, () => after);
    }
    const row = "      el('div', { class: 'setrow' }, el('b', { text: '指挥舱名称' })";
    change(row,'      unreadBadgeStyle.setting(),\n'+row);
    change("api.on('unreadTotal', n => { api.setBadge(drawBadge(n), n); });",
      badgePreferences.toString()+"\nconst unreadBadgeStyle = badgePreferences();\napi.on('unreadTotal', unreadBadgeStyle.update);");
    change("g.fillStyle = '#e5484d';","g.fillStyle = unreadBadgeStyle.background();");
    change("g.fillStyle = '#ffffff'; g.textAlign", "g.fillStyle = unreadBadgeStyle.ink(); g.textAlign");
    fs.writeFileSync(app,source);
  }
  const css = path.join(directory,'app.css');
  const rule = `
:root[data-badge-color] :is(.ws-count, .flag .badge, .group-unread, .now-unread, .brand-count) {
  background: var(--custom-badge-color) !important;
  color: var(--custom-badge-ink) !important;
}
`;
  if (!fs.readFileSync(css,'utf8').includes(':root[data-badge-color]')) fs.appendFileSync(css,rule);
};
