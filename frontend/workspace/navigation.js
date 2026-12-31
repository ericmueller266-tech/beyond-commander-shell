// ---------- R42：自己的浏览器顶栏（标签页、后退、前进、刷新、地址栏、显示原生顶栏）
// 数据由主进程每秒推一次（只在变了的时候）。地址栏正在输入时不覆盖。
let navState = null, navEditing = null, pinDrag = null;
const navViews = new Map();
function movePinned(tabId, pinId, anchor, after) {
  if (S.activeId === tabId && anchor && anchor !== pinId)
    return api.nav('movePin', {tabId, pinId, anchor, after});
}
function endPinDrag(commit) {
  const d = pinDrag;
  if (!d) return;
  pinDrag = null;
  d.button.classList.remove('pin-moving');
  d.marker?.classList.remove('pin-before','pin-after');
  if (d.button.hasPointerCapture(d.pointer)) d.button.releasePointerCapture(d.pointer);
  if (commit && d.moved && d.marker) movePinned(d.owner,d.id,d.marker.dataset.pin,d.after);
  if (navState) renderNav(navState);
}
function bindPinnedButton(button, owner, id) {
  button.dataset.pin = id;
  let blockClick = false;
  button.addEventListener('dragstart', e => e.preventDefault());
  button.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || pinDrag) return;
    blockClick = false;
    pinDrag = {button, owner, id, pointer:e.pointerId, start:e.clientX, startY:e.clientY};
    button.setPointerCapture(e.pointerId);
  });
  const track = e => {
    const d = pinDrag;
    if (!d || d.button !== button || e.pointerId !== d.pointer) return;
    if (!d.moved && Math.max(Math.abs(e.clientX-d.start),Math.abs(e.clientY-d.startY)) < 5) return;
    d.moved = blockClick = true;
    button.classList.add('pin-moving');
    const strip = $('navTabs'), bounds = strip.getBoundingClientRect();
    if (e.clientY >= bounds.top && e.clientY <= bounds.bottom) {
      if (e.clientX < bounds.left+14) strip.scrollLeft -= 18;
      else if (e.clientX > bounds.right-14) strip.scrollLeft += 18;
    }
    const hit = document.elementFromPoint(e.clientX,e.clientY)?.closest('.nav-tab.pinned');
    const anchor = hit && hit !== button && strip.contains(hit) ? hit : null;
    const r = anchor?.getBoundingClientRect();
    const after = !!r && e.clientX >= r.left + r.width/2;
    d.marker?.classList.remove('pin-before','pin-after');
    d.marker = anchor; d.after = after;
    if (anchor) anchor.classList.add(after ? 'pin-after' : 'pin-before');
  };
  button.addEventListener('pointermove', track);
  button.addEventListener('pointerup', e => {
    if (pinDrag?.button === button && pinDrag.pointer === e.pointerId) { track(e); endPinDrag(true); }
  });
  for (const name of ['lostpointercapture','pointercancel']) button.addEventListener(name, e => {
    if (pinDrag?.button === button && pinDrag.pointer === e.pointerId) endPinDrag(false);
  });
  button.addEventListener('click', e => {
    if (blockClick && e.detail !== 0) { blockClick = false; return; }
    if (S.activeId === owner) api.nav('openPin',{tabId:owner,pinId:id});
  });
}

// Only clone static markup. Live titles, icons and handlers belong to one window.
const navTabParts = document.createElement('template');
navTabParts.innerHTML = '<span class="t"></span><span class="x" title="关闭标签页" aria-label="关闭标签页"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9"/></svg></span>';
async function navTabMenu(e, owner, tab) {
  e.preventDefault(); e.stopPropagation();
  const request = (kind,value) => api.nav(kind,{tabId:owner,target:tab.id,pinId:tab.pinId,value});
  const pins = (navState?.tabs || []).filter(t=>t.pinId);
  const index = pins.findIndex(t=>t.pinId === tab.pinId);
  const left = pins[index-1]?.pinId, right = pins[index+1]?.pinId;
  const structure={id:'structure',label:'导出当前页面结构（不含正文）',enabled:tab.id===navState?.active};
  const action = await ctxMenu(tab.pinId ? [structure,
    {id:'manageTab',label:'标签管理',sub:[{id:'moveLeft',label:'向左移动',enabled:!!left}, {id:'moveRight',label:'向右移动',enabled:!!right},
    {id:'pinName',label:'重命名…',icon:I.rename}, {id:'pinIcon',label:'更改图标…',icon:I.image}]},
    {sep:true}, {id:'unpin',label:'取消固定标签页'}
  ] : [structure,{id:'pin',label:'固定标签页'}]);
  if (!action || S.activeId!==owner) return;
  if(action==='structure'){
    const data=await request('structure');
    if(typeof data!=='string'||!data.startsWith('{'))return status('无法导出，请选中已加载的网页重试');
    const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
    const a=document.createElement('a');a.download='页面结构.json';a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);return;
  }
  if (action==='moveLeft') return movePinned(owner,tab.pinId,left,false);
  if (action==='moveRight') return movePinned(owner,tab.pinId,right,true);
  if (action==='pinIcon') return editIcon({type:'chrome',name:tab.title,icon:tab.customIcon},icon=>request(action,icon));
  if (action==='pinName') {
    const f=field('标签名称',tab.name || '',tab.title || '网页标题');
    f.input.maxLength=80;
    f.input.addEventListener('keydown',ev=>{if(ev.key==='Enter' && !ev.isComposing && ev.keyCode!==229)closeModal(f.input.value.trim());});
    const name=await openModal('重命名固定标签页',[f.node],[
      btn('恢复网页标题',()=>closeModal(''),'ghost'),btn('取消',()=>closeModal(null)),btn('保存',()=>closeModal(f.input.value.trim()),'primary')]);
    if (name!==null && name!==undefined) await request(action,name);
  } else await request(action);
}
// Standard connectivity events keep offline feedback without polling each tab.
window.addEventListener('offline',()=>status('网络已断开，请检查网络连接。','warn'));
window.addEventListener('online',()=>status('网络连接已恢复。','ok'));
let commanderIcon=CommanderAppearance.icon?.()||'';
// Host snapshots are immutable. Keep only the visible strip, never a copy
// of every URL and base64 icon in a DOM attribute or a hidden button pool.
let renderedStrip=null;
function sameTab(a,b) {
  return a===b || (a.id===b.id && a.pinId===b.pinId && a.title===b.title && a.url===b.url &&
    a.name===b.name && a.icon===b.icon && !!a.customIcon===!!b.customIcon &&
    a.customIcon?.img===b.customIcon?.img && a.customIcon?.text===b.customIcon?.text &&
    a.customIcon?.bg===b.customIcon?.bg);
}
window.addEventListener('commander-icon',e=>{
  commanderIcon=e.detail;
  renderedStrip=null;
  if(navState)renderNav(navState);
});
// 单个按钮只保留自己的目标和所属窗口，避免闭包长期引用整排旧标签及图标。
function makeNavTab(t,owner,selected) {
  const b = el('button', { class: 'nav-tab' + (t.pinId ? ' pinned' : '') + (selected ? ' active' : ''), role: 'tab', title: t.title + (t.url ? '\n' + t.url : '') });
  b.setAttribute('aria-selected', String(selected));
  b.setAttribute('aria-label', (t.title || '新标签页') + (t.pinId ? '，已固定' : ''));
  b.addEventListener('contextmenu',e=>navTabMenu(e,owner,t));
  const letter = () => el('span', { class: 'ico letter', 'aria-hidden': 'true', text: ((t.title || t.url || '?').replace(/^\(\d+\+?\)\s*/, '').trim()[0] || '?').toUpperCase() });
  const ownPage=t.url==='https://beyond-commander.invalid/home.html'||/^http:\/\/127\.0\.0\.1:\d+\/\?chat=1(?:&|$)/.test(t.url);
  const icon=t.customIcon||(ownPage&&commanderIcon?{img:commanderIcon}:null);
  if (icon && !icon.img) {
    const mark=letter();
    if (icon.text) mark.textContent=icon.text;
    if (icon.bg) { mark.style.background=icon.bg; mark.style.color='white'; }
    b.append(mark);
  } else if (icon?.img || t.icon) { const img = el('img', { class: 'ico', src: icon?.img || t.icon, alt: '' }); img.addEventListener('error', () => img.replaceWith(letter())); b.append(img); } else b.append(letter());
  if (t.pinId) {
    bindPinnedButton(b,owner,t.pinId);
    b.addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
    return b;
  }
  const parts = document.importNode(navTabParts.content,true);
  parts.firstElementChild.textContent = t.title || t.url || '新标签页';
  const x = parts.lastElementChild;
  x.addEventListener('click', e => { e.stopPropagation(); api.nav('close', {tabId:owner,value:t.id}); });
  b.append(parts);
  b.addEventListener('click', () => api.nav('tab', {tabId:owner,value:t.id}));
  b.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); api.nav('close', {tabId:owner,value:t.id}); } });   // 鼠标中键关闭
  return b;
}
function renderNav(v) {
  navState = v;
  const n = $('nav'), on = !!(S && S.navMode && v && v.tabId === S.activeId);
  if (!on) { navPlaceholder(!!(S && S.navMode)); return; }
  if(n.hidden)n.hidden=false;
  if($('navRow').hidden)$('navRow').hidden=false;
  document.body.classList.toggle('browser-native',!!v.nativeBar);
  // 单标签 Signal 保留标签栏，避免与其他网页切换时改变可用高度。
  document.body.classList.toggle('single-signal',v.tabs?.length===1 &&
    /^http:\/\/127\.0\.0\.1:\d+\/\?/.test(v.url||'') &&
    new URLSearchParams(v.url.split('?')[1]).get('chat')==='1');
  if(!$('signalPlus')){
    const plus=$('navNew').cloneNode(true);plus.id='signalPlus';
    plus.onclick=()=>$('navNew').click();$('navNative').before(plus);
  }
  setNavDisabled('signalPlus',!v.supported);
  setNavDisabled('navBack',!v.canBack);
  setNavDisabled('navFwd',!v.canFwd);
  setNavDisabled('navReload',!v.active);
  setNavDisabled('navDownloads',!v.supported);
  const downloads=$('navDownloads'),state=v.downloadStatus || '';
  if(downloads.dataset.state!==state)downloads.dataset.state=state;
  if (navEditing && (navEditing.tabId !== v.tabId || (v.supported && navEditing.target !== v.active))) $('navAddr').blur();
  setNavDisabled('navAddr',!navEditing && !(v.supported && v.active));
  setNavDisabled('navNew',!v.supported);
  const nat = $('navNative'),pressed = v.nativeBar ? 'true' : 'false';
  if(nat.getAttribute('aria-pressed')!==pressed)nat.setAttribute('aria-pressed',pressed);
  const tip = v.nativeBar ? '藏起原生顶栏' : '显示原生顶栏';
  if(nat.title!==tip)nat.title=tip;
  if(nat.getAttribute('aria-label')!==tip)nat.setAttribute('aria-label',tip);
  const addr = $('navAddr');
  if (!navEditing && document.activeElement !== addr) {
    const url = v.url && !/^chrome:\/\/newtab|^chrome-search:|^about:blank$/i.test(v.url) ? v.url : '';
    if (addr.value !== url) addr.value = url;
  }
  if (pinDrag) return;
  const box = $('navTabs'), tabs=v.tabs || [];
  const before=renderedStrip;
  // Event handlers capture the owning window and target. Even identical
  // looking tabs in two different windows must get different handlers.
  if(before && before.tabId===v.tabId && before.tabs.length===tabs.length &&
     box.childElementCount===tabs.length && tabs.every((t,i)=>sameTab(t,before.tabs[i]))){
    if(before.active===v.active)return;
    for(const [i,t] of tabs.entries()){
      if(!t.id || t.id!==before.active && t.id!==v.active)continue;
      const selected=t.id===v.active;
      box.children[i].classList.toggle('active',selected);
      box.children[i].setAttribute('aria-selected',String(selected));
    }
    before.active=v.active;
    box.dataset.selected=JSON.stringify([v.tabId,v.active]);
    return;
  }
  box.classList.toggle('single', tabs.length <= 1);
  // Opening or closing one tab can shift the entire suffix. Keep its buttons
  // mounted, including their focus, but never carry handlers across windows.
  if(before && before.tabId===v.tabId && box.childElementCount===before.tabs.length){
    const delta=tabs.length-before.tabs.length;
    let split=Math.min(tabs.length,before.tabs.length);
    if(delta){
      const adding=Math.max(delta,0),removing=Math.max(-delta,0);
      while(split && sameTab(tabs[split-1+adding],before.tabs[split-1+removing]))split--;
      for(let i=0;i<removing;i++)box.children[split].remove();
      if(adding){
        const group=document.createDocumentFragment();
        for(const t of tabs.slice(split,split+adding))group.append(makeNavTab(t,v.tabId,!!t.id && t.id===v.active));
        box.insertBefore(group,box.children[split] || null);
      }
    }
    for(let i=0;i<tabs.length;i++){
      if(i>=split && i<split+delta)continue;
      const t=tabs[i],selected=!!t.id && t.id===v.active,b=box.children[i];
      if(i<split && !sameTab(t,before.tabs[i]))b.replaceWith(makeNavTab(t,v.tabId,selected));
      else if(!!t.id && selected!==(t.id===before.active)){
        b.classList.toggle('active',selected);
        b.setAttribute('aria-selected',String(selected));
      }
    }
  }else box.replaceChildren(...tabs.map(t=>makeNavTab(t,v.tabId,!!t.id && t.id===v.active)));
  renderedStrip={tabId:v.tabId,tabs,active:v.active};
  box.dataset.selected = JSON.stringify([v.tabId,v.active]);
}
api.on('navbar', v => {
  if (S?.locked) return;
  if (v) {
    navViews.set(v.tabId,v);
    if (v.tabId === S?.activeId) renderNav(v);
  } else if (!S?.navMode) renderNav(null);
});
function setNavDisabled(id,disabled){
  const node=$(id);
  if(node.disabled!==disabled)node.disabled=disabled;
}
function navButton(kind, value) {
  if (navState && S.activeId === navState.tabId)
    return api.nav(kind,{tabId:navState.tabId,target:navState.active,value});
}
$('navBack').onclick = () => navButton('back');
$('navFwd').onclick = () => navButton('fwd');
$('navReload').onclick = e => navButton('reload', e.shiftKey);
const downloadsButton = $('navDownloads');
downloadsButton.onclick = async () => {
  if (!navState || navState.tabId !== S.activeId || S.locked) return;
  const {right, bottom} = downloadsButton.getBoundingClientRect();
  downloadsButton.setAttribute('aria-expanded', 'true');
  try {
    await api.nav('downloads', {tabId:S.activeId, epoch:S.layoutEpoch, x:right, y:bottom+6});
  } finally { downloadsButton.setAttribute('aria-expanded', 'false'); }
};
$('navNew').onclick = () => navButton('new');
$('navNative').onclick = () => api.nav('native',{tabId:S.activeId});
function beginAddressEdit() {
  if (navEditing || !navState?.active || navState.tabId !== S.activeId) return;
  navEditing = {tabId:S.activeId,target:navState.active,epoch:S.layoutEpoch};
  api.nav('addressFocus',{tabId:S.activeId,epoch:S.layoutEpoch,editing:true});
}
const address = $('navAddr');
address.addEventListener('pointerdown', e => { if (e.button === 0) beginAddressEdit(); });
address.addEventListener('focus', () => {
  beginAddressEdit();
  const edit = navEditing;
  requestAnimationFrame(() => { if (edit && navEditing === edit && document.activeElement === address) address.select(); });
});
address.addEventListener('blur', () => {
  const edit = navEditing; navEditing = null;
  if (edit) api.nav('addressFocus',{tabId:edit.tabId,epoch:edit.epoch,editing:false});
  if (navState) renderNav(navState);
});
address.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') { e.preventDefault(); address.blur(); }
});
$('navAddrForm').addEventListener('submit', async e => {
  e.preventDefault();
  const edit = navEditing, value = address.value.trim();
  if (!edit || edit.sending || !value || edit.tabId !== S.activeId) return;
  edit.sending = true;
  try {
    const ok = await api.nav('go',{tabId:edit.tabId,target:edit.target,epoch:edit.epoch,value});
    if (navEditing !== edit) return;
    if (ok && value === address.value.trim()) address.blur();
    else if (!ok) status('地址未打开。请确认当前标签和网址后再试。','warn');
  } finally { edit.sending = false; }
});
$('navTabs').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.currentTarget.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });   // 标签多了：滚轮横向翻

// R47：顶栏数据还没到：先把两排摆出来（按钮灰着、标签行空着），高度和有数据时一样
function navPlaceholder(on) {
  document.body.classList.remove('browser-native');
  document.body.classList.remove('single-signal');
  $('nav').hidden = !on; $('navRow').hidden = !on;
  const box = $('navTabs');
  renderedStrip=null;
  if(box.dataset.selected!==undefined)delete box.dataset.selected;
  if(box.childElementCount)box.replaceChildren();
  if (!on) return;
  for (const id of ['navBack', 'navFwd', 'navReload', 'navNew', 'navDownloads']) $(id).disabled = true;
  $('navDownloads').dataset.state = '';
  $('navAddr').disabled = true;
  if (!navEditing) $('navAddr').value = '';
}
// R47：整页永远不卷动（聚焦、滚到可见之类偶尔会把整页卷上去，浏览器嵌入的位置就跟着错了）
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); }, { passive: true });
for (const n of [document.querySelector('.app'), document.querySelector('.side'), document.querySelector('.main')]) n?.addEventListener('scroll', e => { if (e.target.scrollTop || e.target.scrollLeft) { e.target.scrollTop = 0; e.target.scrollLeft = 0; } }, { passive: true });
