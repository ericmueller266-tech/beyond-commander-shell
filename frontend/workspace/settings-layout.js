// 搜索和分类共用同一组设置项。
const SETTINGS_GROUPS = [['look', '外观'], ['smooth', '流畅与省电'], ['window', '窗口与启动'], ['translate', '翻译设置'], ['accounts', '浏览器与账号'], ['lock', '锁屏'], ['data', '资料与备份'], ['update', '版本与诊断'], ['help', '帮助']];
const SETTINGS_ROW = { '主题': 'look', '壁纸主题': 'look', '全局壁纸': 'look', '个性化': 'look', '指挥舱名称': 'look', '窗口玻璃边': 'look', '左侧栏宽度': 'look',
  '流畅模式': 'smooth', '后台窗口省电': 'smooth', '兼容显示模式': 'smooth', '背景极光流动': 'smooth',
  '点击关闭按钮时': 'window', '启动时后台恢复上次的分身': 'window', '浏览器顶栏': 'update' };
const SETTINGS_SECTION = { '翻译': 'translate', '版本': 'update', 'Signal': 'accounts', '帮助': 'help', '外观': 'look', '窗口': 'accounts', '锁屏': 'lock', '资料与备份': 'data', '更新与诊断': 'update', '流畅': 'smooth', 'AI': 'accounts' };
function settingsLayout(sections, initialGroup) {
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
  describeFolder(currentWorkspace()?.downloadFolder);
  const choose=btn('选择文件夹',()=>changeFolder(false)),reset=btn('恢复默认',()=>changeFolder(true));
  async function changeFolder(clear){
    choose.disabled=reset.disabled=true;
    try{
      const result=await api.downloadFolder(clear);
      if(result)describeFolder(result.path,result.partial);
    }catch{status('无法保存，请选择有写入权限的文件夹。');}
    finally{choose.disabled=reset.disabled=false;}
  }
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
  show(initialGroup ?? store.get('cmd:settingsTab', 'look'));
  return [root];
}
// 流畅模式：自动 = 4 核以下或 4 GB 内存以下的电脑自动打开
function smoothWanted() {
  const mode = store.get('cmd:smooth', 'auto');
  return mode === 'on' || (mode === 'auto' && ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4));
}
function applySmooth() {
  const on = document.documentElement.dataset.comfort==='eco'||smoothWanted();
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
  return el('div', { class: 'set-sec' }, el('h4', { text: '流畅' }), comfortPicker(), el('label', { class: 'setrow' }, el('b', { text: '流畅模式' }), pick, note));
}
