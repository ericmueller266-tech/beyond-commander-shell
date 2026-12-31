'use strict';

const RESIZE = `
// Keep the native conversation rows and pointer handlers when only avatars fit.
(() => {
  const app=document.getElementById('app'), side=app?.querySelector(':scope > .sidebar');
  if (!side || side.querySelector('.bt-side-resize')) return;
  const KEY='bt-signal-sidebar-w', mini=64, min=200, max=520;
  const handle=document.createElement('div');
  handle.className='bt-side-resize'; handle.tabIndex=0;
  handle.setAttribute('role','separator'); handle.setAttribute('aria-orientation','vertical');
  handle.setAttribute('aria-label','调整联系人栏宽度');
  handle.setAttribute('aria-valuemin',mini); handle.setAttribute('aria-valuemax',max);
  handle.title='向左拖动只看头像，双击恢复默认宽度';
  const search=document.createElement('button');
  search.type='button';search.className='bt-side-find';
  search.title='展开并搜索联系人';search.setAttribute('aria-label',search.title);
  search.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
  side.querySelector('.search-wrap').before(search);
  const add=side.querySelector('#newChatBtn');
  add.title=add.textContent.trim();add.setAttribute('aria-label',add.title);
  side.querySelector('#btSettingsBtn').setAttribute('aria-label','设置');
  side.append(handle);
  const apply=w=>{
    const width=w<150 ? mini : Math.max(min,Math.min(max,Math.round(w)));
    app.classList.toggle('bt-avatars',width===mini);
    app.style.setProperty('--sidebar-w',width+'px');
    handle.setAttribute('aria-valuenow',width);
  };
  function reset(){
    app.classList.remove('bt-avatars');
    app.style.removeProperty('--sidebar-w');
    handle.setAttribute('aria-valuenow',Math.round(side.getBoundingClientRect().width));
    try { localStorage.removeItem(KEY); } catch {}
  }
  function save(){
    try { localStorage.setItem(KEY,handle.getAttribute('aria-valuenow')); } catch {}
  }
  handle.setAttribute('aria-valuenow',Math.round(side.getBoundingClientRect().width));
  try { const saved=Number(localStorage.getItem(KEY)); if (saved>0&&Number.isFinite(saved)) apply(saved); } catch {}
  search.onclick=()=>{reset();side.querySelector('#search').focus();};
  handle.ondblclick=reset;
  handle.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    const w=Number(handle.getAttribute('aria-valuenow'));
    apply(e.key==='Home'?mini:e.key==='End'?max:e.key==='ArrowLeft'?(w<=min?mini:w-12):Math.max(min,w+12));
    save();
  };
  let drag=null;
  handle.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    e.preventDefault();handle.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,w:side.getBoundingClientRect().width};
    document.body.classList.add('bt-side-resizing');
  };
  handle.onpointermove=e=>{if(drag?.id===e.pointerId)apply(drag.w+e.clientX-drag.x);};
  handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=e=>{
    if(drag?.id!==e.pointerId)return;
    drag=null;document.body.classList.remove('bt-side-resizing');save();
  };
})();
`;
const CSS = `
.bt-side-find { display:none }
.bt-side-resize { position:absolute;top:0;right:0;width:7px;height:100%;cursor:col-resize;touch-action:none;z-index:20 }
.bt-side-resize:is(:hover,:focus-visible),body.bt-side-resizing .bt-side-resize { background:color-mix(in srgb,var(--accent,#2f6fed) 35%,transparent) }
body.bt-side-resizing { cursor:col-resize;user-select:none }
/* The narrow window drawer always shows the full list, including a previously saved search. */
@media (max-width:760px){ .bt-side-resize { display:none } }
@media (min-width:761px){
  #app > .sidebar { position:relative }
  :root #app.bt-avatars > .sidebar { min-width:0;width:64px }
  :root #app.bt-avatars .sidebar :is(.sidebar-header,.search-wrap,.contact-views,#btSettingsBtn span,.conv-preview,.muted-icon,.conv-time){display:none!important}
  :root #app.bt-avatars .sidebar :is(#newChatBtn,.bt-side-find,#btSettingsBtn) {
    display:grid;place-items:center;width:40px;height:40px;min-height:40px;min-width:0;flex:none;margin:6px auto;padding:0;border-radius:14px
  }
  :root #app.bt-avatars .sidebar #newChatBtn { font-size:0;margin-top:12px }
  :root #app.bt-avatars .sidebar #newChatBtn:before { content:"+";font:500 24px/1 system-ui }
  :root #app.bt-avatars .sidebar .bt-side-find { color:var(--ds-accent);border:0;background:transparent;cursor:pointer }
  :root #app.bt-avatars .sidebar .bt-side-find:hover { background:var(--ds-hover) }
  :root #app.bt-avatars #conversationList { padding:4px 0;scrollbar-width:none;overflow-x:hidden }
  :root #app.bt-avatars #conversationList > .conv {
    display:grid;place-items:center;grid-template-columns:1fr;position:relative;width:52px;height:54px;min-height:54px;
    padding:0;gap:0;margin:3px auto;contain-intrinsic-size:auto 54px;box-sizing:border-box
  }
  :root #app.bt-avatars #conversationList .conv-avatar { width:36px;height:36px;min-width:36px }
  :root #app.bt-avatars #conversationList :is(.conv-body,.conv-bottom) { display:contents }
  :root #app.bt-avatars #conversationList .conv-top { position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%) }
  :root #app.bt-avatars #conversationList .conv-badge { position:absolute;top:2px;right:2px;max-width:46px;pointer-events:none }
}
`;

module.exports = {RESIZE,CSS};
