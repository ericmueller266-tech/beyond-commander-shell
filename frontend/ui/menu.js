'use strict';
// 右键菜单小窗口：内容和样式跟以前画在界面里的菜单一样；它是独立窗口，永远浮在嵌入的浏览器上面，不用再把浏览器藏起来
const NS = 'http://www.w3.org/2000/svg';
const CHECK = ['M5 12.5l4.5 4.5L19 7.5'], CHEV = ['M6 9l6 6 6-6'];
function svg(...paths) {
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
const root = document.getElementById('root');
let done = false;
const pick = v => { if (done) return; done = true; menuApi.pick(v); };
// 量好大小告诉主程序。不用 requestAnimationFrame：窗口藏起来以后浏览器内核会暂停它，第二次打开菜单就一直出不来
const report = () => setTimeout(() => { const r = root.getBoundingClientRect(); const m=root.firstElementChild;
    menuApi.size(Math.ceil(r.width), Math.ceil(r.height+(m?Math.max(0,m.scrollHeight-m.clientHeight):0))); }, 0);

function build(list, box) {
  for (const it of list || []) {
    if (!it) continue;
    if (it.sep) { if (box.lastChild && !box.lastChild.classList.contains('cm-sep')) { const s = el('div', 'cm-sep'); s.setAttribute('role', 'separator'); box.append(s); } continue; }
    const b = el('button', 'cm-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''));
    b.type = 'button'; b.tabIndex = -1;
    b.setAttribute('role', it.checked !== undefined && !it.sub ? 'menuitemcheckbox' : 'menuitem');
    if (it.checked !== undefined && !it.sub) b.setAttribute('aria-checked', String(!!it.checked));
    const ic = el('span', 'cm-ic'); ic.setAttribute('aria-hidden', 'true');
    if (it.checked) ic.append(svg(...CHECK)); else if (Array.isArray(it.icon)) ic.append(svg(...it.icon));
    b.append(ic, el('span', 'cm-label', it.label || ''));
    if (it.hint && !it.sub) b.append(el('span', 'cm-hint', it.hint));
    if (it.sub) { const a = el('span', 'cm-arrow'); a.setAttribute('aria-hidden', 'true'); a.append(svg(...CHEV)); b.append(a); }
    if (it.enabled === false) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
    box.append(b);
    if (it.sub) {
      const sub = el('div', 'cm-sub'); sub.setAttribute('role', 'menu'); sub.hidden = true;
      build(it.sub, sub); box.append(sub);
      b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
      b.addEventListener('click', () => {
        const show = sub.hidden; sub.hidden = !show; b.setAttribute('aria-expanded', String(show)); b.classList.toggle('expanded', show);
        report(); if (show) sub.querySelector('.cm-item:not(:disabled)')?.focus();
      });
    } else b.addEventListener('click', () => pick(it.id));
    b.addEventListener('mouseenter', () => { if (!b.disabled) b.focus({ preventScroll: true }); });
  }
  if (box.lastChild && box.lastChild.classList.contains('cm-sep')) box.lastChild.remove();
}

function fileSize(value) {
  const units=['B','KB','MB','GB','TB'];
  let i=0;
  while(value>=1024 && i<units.length-1){ value/=1024; ++i; }
  return Number(value.toFixed(1))+' '+units[i];
}
function renderDownloads(rows, available, update) {
  const old=root.firstElementChild;
  const signature=JSON.stringify(rows.map(r=>[r.id,r.state]));
  if(update && old?.dataset.rows===signature){
    // 只改进度。鼠标按下和松开之间不能替换另一条已完成的按钮。
    const entries=old.querySelectorAll('.download-row');
    rows.forEach((row,i)=>{if(row.state==='inProgress')updateProgress(entries[i],row);});
    return;
  }
  const m=el('div','cm downloads');
  m.dataset.rows=signature;
  m.setAttribute('role','menu');
  m.setAttribute('aria-label','最近下载');
  const heading=el('div','downloads-head','最近下载');
  const close=el('button','cm-item');
  close.setAttribute('aria-label','关闭下载列表');
  close.setAttribute('role','menuitem');
  close.append(svg('M6 6l12 12M6 18L18 6'));
  close.onclick=()=>pick(null);
  heading.append(close);
  m.append(heading);
  if(!rows.length)m.append(el('p','downloads-empty',available?'当前浏览器暂无下载':'当前浏览器暂未连接下载服务'));
  for(const row of rows){
    const button=el('button','cm-item download-row');
    button.dataset.id=row.id;
    button.tabIndex=-1;
    button.setAttribute('role','menuitem');
    const ready=row.state==='completed', active=row.state==='inProgress';
    const info=el('span','download-info');
    const name=el('bdi','cm-label',row.name || '未命名文件');
    const label={completed:'已完成',canceled:'已取消',saving:'正在保存',failed:'未能恢复文件名'}[row.state];
    const amount=fileSize(row.received);
    info.append(name,el('span','download-status',active?'':label+(ready?' · '+amount:'')));
    if(active){
      const bar=el('progress');
      bar.setAttribute('aria-label','下载进度');
      info.append(bar);
      updateProgress(info,row);
    }
    button.append(svg('M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z','M14 3v6h6M8 13h8M8 17h5'),info);
    button.disabled=!ready;
    button.title=name.textContent+(ready?' · 打开文件位置':'');
    if(ready){
      button.append(svg('M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18'));
      button.setAttribute('aria-label',button.title);
      button.onclick=()=>pick(row.id);
    }
    m.append(button);
  }
  // 进度刷新保留滚动位置和选中项，避免焦点跟着最新下载跳动。
  const focus=update && document.activeElement?.dataset.id;
  const scroll=update ? old?.scrollTop : 0;
  root.replaceChildren(m);
  m.scrollTop=scroll||0;
  const selected=focus && [...m.querySelectorAll('.download-row')].find(b=>b.dataset.id===focus);
  (selected || close).focus({preventScroll:true});
  report();
}

function updateProgress(entry,row) {
  const bar=entry.querySelector('progress');
  if(row.total>0){bar.max=row.total;bar.value=row.received;}
  else bar.removeAttribute('value');
  const amount=fileSize(row.received);
  entry.querySelector('.download-status').textContent=row.total>0
    ? amount+' / '+fileSize(row.total) : '下载中 · '+amount;
}

menuApi.on(({ items, theme, downloads, update, available }) => {
  if(update && (done || !root.querySelector('.downloads')))return;
  done = false;
  if (theme) document.documentElement.dataset.theme = theme;
  if(Array.isArray(downloads)){renderDownloads(downloads,available,update);return;}
  const m = el('div', 'cm'); m.setAttribute('role', 'menu'); m.setAttribute('aria-label', '菜单');
  build(items, m);
  root.replaceChildren(m);
  report();
  setTimeout(() => m.querySelector('.cm-item:not(:disabled)')?.focus({ preventScroll: true }), 0);
});

document.addEventListener('keydown', ev => {
  const items = [...root.querySelectorAll('.cm-item')].filter(b => !b.disabled && b.offsetParent !== null);
  const i = items.indexOf(document.activeElement);
  if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  else if (ev.key === 'Home') { ev.preventDefault(); items[0]?.focus(); }
  else if (ev.key === 'End') { ev.preventDefault(); items[items.length - 1]?.focus(); }
  else if (ev.key === 'ArrowRight') { const b = document.activeElement; if (b?.getAttribute('aria-expanded') === 'false') { ev.preventDefault(); b.click(); } }
  else if (ev.key === 'ArrowLeft') { const sb = document.activeElement?.closest('.cm-sub'); if (sb) { ev.preventDefault(); const owner = sb.previousElementSibling; owner.click(); owner.focus(); } }
  else if (ev.key === 'Escape' || ev.key === 'Tab') { ev.preventDefault(); pick(null); }
});
