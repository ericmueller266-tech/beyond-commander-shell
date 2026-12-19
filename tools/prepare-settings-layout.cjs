const fs = require('node:fs');
const path = require('node:path');

// 设置界面重排：以前一长条往下拉、分类乱（“窗口”下面混着 ADS、比特、Chrome 目录；省电和显示效果散在“外观”里）。
// 改成左边分类、右边内容，上面能搜；每一项照原样（按钮、开关、说明都不变），只是放到合适的分类里。
// 新增「流畅模式」：自动（默认，按电脑配置判断）/ 开 / 关。打开后关掉毛玻璃、背景动画、动态壁纸，集成显卡的旧电脑更顺。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-settings-layout.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const FUNCS = `// ---------- 设置：左边分类、右边内容、可以搜（每一项本身不变，只是重新归类）
const SETTINGS_GROUPS = [['look', '外观'], ['smooth', '流畅与省电'], ['window', '窗口与启动'], ['accounts', '浏览器与账号'], ['lock', '锁屏'], ['data', '资料与备份'], ['update', '版本与诊断'], ['help', '帮助']];
const SETTINGS_ROW = { '主题': 'look', '壁纸主题': 'look', '个性化': 'look', '指挥舱名称': 'look', '窗口玻璃边': 'look', '左侧栏宽度': 'look',
  '流畅模式': 'smooth', '后台窗口省电': 'smooth', '兼容显示模式': 'smooth', '背景极光流动': 'smooth',
  '点击关闭按钮时': 'window', '启动时后台恢复上次的分身': 'window', '浏览器顶栏': 'update' };
const SETTINGS_SECTION = { '版本': 'update', 'Signal': 'accounts', '帮助': 'help', '外观': 'look', '窗口': 'accounts', '锁屏': 'lock', '资料与备份': 'data', '更新与诊断': 'update', '流畅': 'smooth', 'AI': 'accounts' };
function settingsLayout(sections) {
  const groups = new Map(SETTINGS_GROUPS.map(([id, title]) => [id, { id, title, rows: [] }]));
  for (const sec of sections.filter(Boolean)) {
    const fallback = SETTINGS_SECTION[sec.querySelector(':scope > h4')?.textContent.trim()] || 'help';
    for (const row of [...sec.children].filter(n => n.tagName !== 'H4')) {
      const title = row.querySelector(':scope > b')?.textContent.trim() || '';
      groups.get(SETTINGS_ROW[title] || fallback).rows.push(row);
    }
  }
  groupDisplayOptions(groups.get('smooth').rows);
  const locationNote=el('small',{'aria-live':'polite',style:'overflow-wrap:anywhere'});
  const describeFolder=(path,partial=false)=>{
    locationNote.textContent=(path||'系统默认位置')+' · '+(partial?'部分窗口未能切换，请重开窗口。':'用于指挥舱管理的浏览器下载和文件导出。独立软件使用自己的设置。');
  };
  describeFolder(S?.downloadFolder);
  const choose=btn('选择文件夹',()=>changeFolder(false)),reset=btn('恢复默认',()=>changeFolder(true));
  async function changeFolder(clear){
    choose.disabled=reset.disabled=true;
    try{
      const result=await api.downloadFolder(clear);
      if(result)describeFolder(result.path,result.partial);
    }catch{status('无法保存，请选择有写入权限的文件夹。');}
    finally{choose.disabled=reset.disabled=false;}
  }
  const accel=el('input',{type:'checkbox',role:'switch','aria-label':'开启下载加速'});
  accel.checked=S?.downloadAccel!==false;
  accel.onchange=async()=>{
    accel.disabled=true;
    try{await api.setDownloadAccel(accel.checked);}
    catch{accel.checked=!accel.checked;status('无法保存下载加速设置。');}
    finally{accel.disabled=false;}
  };
  groups.get('data').rows.unshift(el('div',{class:'setrow'},el('b',{text:'开启下载加速'}),accel,
    el('small',{text:'主程序下载立即生效；Chrome / AdsPower / 比特浏览器环境重新打开后生效'})));
  groups.get('data').rows.unshift(el('div',{class:'setrow'},el('b',{text:'文件保存位置'}),el('div',{class:'btn-row'},choose,reset),locationNote));
  const list = [...groups.values()].filter(g => g.rows.length);
  const panels = list.map(g => { const p = el('section', { class: 'set-sec set-panel', 'data-group': g.id }, el('h4', { text: g.title }), ...g.rows); return p; });
  const search = el('input', { type: 'search', class: 'set-search', placeholder: '搜索设置', 'aria-label': '搜索设置' });
  const tabs = list.map(g => el('button', { type: 'button', class: 'set-tab', text: g.title, 'data-group': g.id, onclick: () => show(g.id) }));
  const empty = el('p', { class: 'set-empty', text: '没有找到相关设置。', hidden: true });
  function show(id) {
    if (!list.some(g => g.id === id)) id = list[0]?.id;
    search.value = ''; filter();
    for (const t of tabs) t.setAttribute('aria-current', String(t.dataset.group === id));
    for (const p of panels) p.hidden = p.dataset.group !== id;
    store.set('cmd:settingsTab', id);
  }
  function filter() {
    const q = search.value.trim().toLowerCase();
    if (!q) { empty.hidden = true; for (const p of panels) for (const r of p.querySelectorAll(':scope > :not(h4)')) r.hidden = false; return; }
    let any = false;
    for (const p of panels) {
      let hit = false;
      for (const r of p.querySelectorAll(':scope > :not(h4)')) { const ok = r.textContent.toLowerCase().includes(q); r.hidden = !ok; if(ok && r.tagName==='DETAILS')r.open=true; hit ||= ok; }
      p.hidden = !hit; any ||= hit;
    }
    for (const t of tabs) t.setAttribute('aria-current', 'false');
    empty.hidden = any;
  }
  search.addEventListener('input', () => { if (search.value.trim()) filter(); else show(store.get('cmd:settingsTab', list[0]?.id)); });
  const root = el('div', { class: 'settings2' }, el('nav', { class: 'set-nav', 'aria-label': '设置分类' }, search, ...tabs), el('div', { class: 'set-body' }, ...panels, empty));
  show(store.get('cmd:settingsTab', 'look'));
  return [root];
}
// 流畅模式：自动 = 4 核以下或 4 GB 内存以下的电脑自动打开
function smoothWanted() {
  const mode = store.get('cmd:smooth', 'auto');
  return mode === 'on' || (mode === 'auto' && ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4));
}
function applySmooth() {
  const on = smoothWanted();
  document.body?.classList.toggle('g-smooth', on);
  document.documentElement.toggleAttribute('data-smooth', on);
}
applySmooth();
document.addEventListener('DOMContentLoaded', applySmooth, { once: true });
function smoothSection() {
  const pick = el('select', { 'aria-label': '流畅模式' }, ...[['auto', '自动（推荐）'], ['on', '打开'], ['off', '关闭']].map(([value, text]) => el('option', { value, text })));
  pick.value = store.get('cmd:smooth', 'auto');
  const note = el('small');
  const say = () => { note.textContent = '关掉毛玻璃、背景动画和动态壁纸，集成显卡的旧电脑会顺很多；里面的浏览器不受影响。笔记本用电池时动态壁纸会暂停省电，选「关闭」就照常播放。' + (pick.value === 'auto' ? '自动：这台电脑' + (smoothWanted() ? '配置偏低，已经打开。' : '配置够用，没有打开。') : ''); };
  pick.onchange = () => { store.set('cmd:smooth', pick.value); applySmooth(); say(); };
  say();
  return el('div', { class: 'set-sec' }, el('h4', { text: '流畅' }), el('label', { class: 'setrow' }, el('b', { text: '流畅模式' }), pick, note));
}
function aiKeysSection() {
  return el('div', { class: 'set-sec' }, el('h4', { text: 'AI' }),
    el('div', { class: 'setrow' }, el('b', { text: 'AI 密钥' }), btn('管理', () => closeModal('aiKeys')),
      el('small', { text: '翻译、电脑排查、Signal 网页共用的 AI 密钥。只在本机加密保存。' })));
}
async function settings() {`;

const CSS = `
/* ---------- 设置：左边分类、右边内容 */
.modal.wide:has(.settings2) { width: min(900px, 100%); }
.settings2 { display: grid; grid-template-columns: 176px minmax(0, 1fr); gap: 22px; min-height: min(520px, 62vh); }
.set-nav { display: flex; flex-direction: column; gap: 2px; position: sticky; top: 0; align-self: start; }
.set-search { height: 32px; margin: 0 0 8px; padding: 0 10px; border: 1px solid var(--ds-line-strong, var(--line)); border-radius: 8px; background: var(--ds-subtle, var(--fill)); color: var(--ds-text, var(--ink)); font: inherit; font-size: 12.5px; }
.set-search:focus { outline: none; border-color: var(--ds-accent, var(--tide)); box-shadow: var(--ds-ring, none); background: var(--ds-surface, var(--surface)); }
.set-tab { height: 34px; padding: 0 12px; border: 0; border-radius: 8px; background: none; color: var(--ds-secondary, var(--ink-2)); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.set-tab:hover { background: var(--ds-hover, var(--fill)); color: var(--ds-text, var(--ink)); }
.set-tab[aria-current="true"] { background: var(--ds-accent-soft, var(--fill)); color: var(--ds-accent, var(--ink)); font-weight: 600; }
.set-body { min-width: 0; }
.set-body .set-panel > h4 { font-size: 15px; font-weight: 650; letter-spacing: 0; color: var(--ds-text, var(--ink)); padding: 4px 0 10px; margin: 0 0 2px; }
.set-body .set-panel + .set-panel { margin-top: 18px; }
.set-empty { color: var(--ds-muted, var(--ink-3)); padding: 24px 0; }
.modal .setrow select { height: 32px; min-width: 132px; padding: 0 28px 0 10px; border: 1px solid var(--ds-line-strong, var(--line)); border-radius: 8px; background: var(--ds-surface, var(--surface)); color: var(--ds-text, var(--ink)); font: inherit; font-size: 12.5px; cursor: pointer; }
.modal .setrow select:focus { outline: none; border-color: var(--ds-accent, var(--tide)); box-shadow: var(--ds-ring, none); }
.modal .setrow input[type=checkbox]:not(:checked) { background: var(--ds-line-strong, #c9ced6); }
@media (max-width: 680px) { .settings2 { grid-template-columns: 1fr; } .set-nav { position: static; flex-direction: row; flex-wrap: wrap; } .set-search { flex: 1 0 100%; } }
/* ---------- 左侧栏变窄时底部按钮放不下：先缩小一点，还放不下就换行（以前最右边的“设置”会被挤到看不见） */
.side .side-foot .tools { flex-wrap: wrap; row-gap: 4px; }
.side .side-foot .tools .tool.icon { flex: 0 1 31px; min-width: 26px; }
/* ---------- 流畅模式：不用毛玻璃和背景动画（和兼容显示模式一样的画法，但界面照常用显卡） */
body.g-smooth { --g-blur: none; }
body.g-smooth *, body.g-smooth *::before, body.g-smooth *::after { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
body.g-smooth .aurora i, body.g-smooth .aurora::before, body.g-smooth .aurora::after { display: none; }
body.g-smooth .scope::before { animation: none; }
`;

module.exports = function prepareSettingsLayout(ui) {
  edit(path.join(ui, 'app.js'), [
    ['async function settings() {', FUNCS, 'function settingsLayout(sections)'],
    ["  const v = await openModal('设置', [\n    await versionSection(),",
     "  const v = await openModal('设置', settingsLayout([\n    smoothSection(),\n    aiKeysSection(),\n    await versionSection(),", "settingsLayout([\n    smoothSection(),"],
    ["  ], [btn('完成', () => closeModal(null), 'primary')], true);\n  if (v === 'signalAccounts') return signalSettings();",
     "  ]), [btn('完成', () => closeModal(null), 'primary')], true);\n  if (v === 'aiKeys') return aiKeysPanel();\n  if (v === 'signalAccounts') return signalSettings();", "if (v === 'aiKeys') return aiKeysPanel();"],
  ]);
  const css = path.join(ui, 'app.css');
  if (!fs.readFileSync(css, 'utf8').includes('.settings2 {')) fs.appendFileSync(css, CSS);
};
