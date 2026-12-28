const fs = require('node:fs');
const path = require('node:path');

// Adapt the pinned Signal workspace while retaining its own editor and send gate.
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-ui-fixes.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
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
const CITY_UI = `
 // 客户所在地：当地动态（时间、预警、地震、新闻）
 const cityBox=el('div',undefined,body);cityBox.className='followup-city';
 let cityRevision=0;
 function invalidateCity(){cityRevision++;cityBox.replaceChildren();}
 button('当地动态：时间、预警、地震、新闻',body,async()=>{
  const city=(s.data.fields.city||'').trim();if(!city){cityBox.textContent='请先在“城市”里填客户告诉你的城市';return;}
  const request=++cityRevision;
  const fresh=()=>request===cityRevision&&current===s&&state.activeId===s.id&&cityBox.isConnected&&(s.data.fields.city||'').trim()===city;
  cityBox.textContent='查询中…';
  let v;try{v=await api('/api/local-info?city='+encodeURIComponent(city),{signal:AbortSignal.timeout(30000)});}catch(e){if(fresh())cityBox.textContent=e.message||'暂时查不到';return;}
  if(!fresh())return;
  if(v.tz&&!s.data.fields.timezone&&[...tz.options].some(o=>o.value===v.tz)){s.data.fields.timezone=v.tz;tz.value=v.tz;change(s);void save(s);setHeaderFields(s.data.fields,false);clock();}
  const zone=s.data.fields.timezone||v.tz||undefined;
  const when=ms=>{try{return new Date(ms).toLocaleString('zh-CN',{timeZone:zone,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});}catch{return '';}};
  cityBox.replaceChildren();
  el('div','📍 '+v.place,cityBox).className='fc-place';
  if(v.weather)el('div','天气：'+v.weather.temp+' °C'+(v.weather.desc?' · '+v.weather.desc:'')+(v.days?'　'+v.days.map(x=>x.day+' '+Math.round(x.min)+'~'+Math.round(x.max)+'°C'+(x.desc?' '+x.desc:'')).join('，'):''),cityBox);
  const head=t=>{el('div',t,cityBox).className='fc-h';};
  const line=(t,c)=>{el('div',t,cityBox).className=c||'';};
  const link=(t,href,c)=>{const a=el('a',t,cityBox);a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.className='fc-link'+(c?' '+c:'');};
  head('极端天气');
  if(v.us&&v.alerts){if(!v.alerts.length)line('美国国家气象局：当前没有预警','fc-ok');for(const a of v.alerts)line('⚠ '+a.title+(a.until?'（到 '+when(a.until)+'）':'')+(a.area?' · '+a.area.slice(0,80):''),'fc-warn');}
  else if(v.forecastWarn){if(!v.forecastWarn.length)line('未来三天预报里没有极端天气','fc-ok');for(const w of v.forecastWarn)line('⚠ '+w,'fc-warn');line('（按天气预报提示，不是当地官方预警）','fc-small');}
  else line('暂时查不到','fc-small');
  head('地震（最近 7 天，300 公里内，4 级以上）');
  if(!v.quakes)line('暂时查不到','fc-small');else if(!v.quakes.length)line('没有','fc-ok');
  for(const q of v.quakes||[])link(q.mag.toFixed(1)+' 级 · '+q.place+' · 距离约 '+q.km+' 公里 · '+when(q.time),q.url,q.mag>=6?'fc-warn':'');
  cityViews(cityBox,v.lat,v.lon);
  head('当地新闻（最近 7 天）');
  if(!v.news)line('暂时查不到','fc-small');else if(!v.news.length)line('没有找到','fc-small');
  for(const n of v.news||[])link((n.zh||n.title)+(n.source?' — '+n.source:'')+(n.time?' · '+when(n.time):''),n.link);
  line('数据来自 Open-Meteo、美国地质调查局、美国国家气象局和 Google 新闻；只发送城市名和坐标。','fc-small');
 });
`;
const CITY_CSS = `
/* 客户跟进：当地动态 */
.followup-city{display:grid;gap:3px;margin:6px 0;font-size:12px;line-height:1.55}
.followup-city:empty{display:none}
.followup-city .fc-place{font-weight:600}
.followup-city .fc-h{margin-top:6px;font-weight:600;color:var(--text-dim)}
.followup-city .fc-warn{color:#c2410c}
.followup-city .fc-ok,.followup-city .fc-small{color:var(--text-dim)}
.followup-city .fc-small{font-size:11px}
.followup-city .fc-link{color:inherit;text-decoration:none;display:block}
.followup-city .fc-link:hover{text-decoration:underline}
`;
module.exports = function signalUiFixes(app) {
  const pub = path.join(app, 'public');
  // 客户跟进「当地动态」：服务端查询 + 面板里的按钮
  fs.copyFileSync(path.join(__dirname, '../installer/signal-local-info.js'), path.join(app, 'src/local-info.js'));
  // 点联系人时如果列表正好刷新（来消息、对方在输入、头像加载），同一个联系人的那一行可能被换成新的，
  // 以前就会提示「联系人列表发生变化，请重新点击联系人」，有的联系人几乎每次都弹。
  // 防的是“按下时是 A、松开时变成了 B”：只要按下和松开是同一个联系人就放行。
  edit(path.join(pub, 'recipient-guard.js'), [
    ['  return !!press && press.id === id && press.node === node;', '  return !!press && press.id === id && (press.node === node || !!node?.isConnected);   // BT_SAME_CONTACT_CLICK_V1']
  ]);
  // 刚打开指挥舱时窗口焦点会来回切几下：以前一失焦就立刻清掉“按下的是哪个联系人”，紧接着的点击就对不上，
  // 每次打开指挥舱第一次点联系人都弹「联系人列表发生变化」。失焦后等 1 秒还没点下去才清。
  edit(path.join(pub, 'app.js'), [
    ["const row = el('div', {\n      class: 'conv' +","const row = el('div', {\n      title: conv.title,\n      class: 'conv' +"],
    ["  window.addEventListener('blur', releaseContactPointer);",
     "  window.addEventListener('blur', () => { const press = state.contactPointer; if (!press) return; setTimeout(() => { if (state.contactPointer !== press) return; state.contactPointer = null; renderConversations(); }, 1000); });   // BT_CONTACT_BLUR_V1"]
  ]);
  edit(path.join(app,'src/page-api.js'),[
    // 桌面导出必须确认历史起点，不能把虚拟列表暂时丢失的边界当成已读完。
    ['var metrics = mbc && mbc.metrics ? mbc.metrics : null;',`var metrics = mbc && mbc.metrics ? mbc.metrics : null;
      if(opts.desktopExport && (!ids.length || !metrics?.oldest?.id || ids.some(mid=>!lookup[mid])))
        return {error:'load-failed'};`],
    // A bottom-pinned Signal timeline may discard the older page before
    // loadOlderMessages resolves. Recenter only on a verified overlapping row.
    ['if (oldestId && !(opts.limit > 0 && have0 >= opts.limit)) await conv.loadOlderMessages(oldestId);',`if (oldestId && (opts.desktopExport || !(opts.limit > 0 && have0 >= opts.limit))) {
            await conv.loadOlderMessages(oldestId);
            if(opts.desktopExport){
              const state=()=>window.reduxStore.getState().conversations;
              const loaded=()=>state().messagesByConversation[id];
              const current=loaded();
              if(current?.messageIds?.length && (current.messageIds[0]===oldestId || !current.messageIds.includes(oldestId)) &&
                 current.metrics?.oldest?.id!==oldestId &&
                 typeof conv.loadAndScroll==='function' && st0.messageIds[0]===oldestId &&
                 (!state().selectedConversationId || state().selectedConversationId===id)){
                await conv.loadAndScroll(oldestId,{shouldHighlight:false});
                if(!loaded()?.messageIds?.includes(oldestId) || state().messagesLookup[oldestId]?.conversationId!==id)return {error:'load-failed'};
              }
            }
          }`],
    ['if (opts.peek) {\n          // Cached state only:',`if (opts.desktopExport && !opts.older) {
          const loaded=window.reduxStore.getState().conversations.messagesByConversation[id];
          const newest=loaded?.metrics?.newest?.id;
          if(opts.restore && newest && typeof conv.loadAndScroll==='function'){
            const active=window.reduxStore.getState().conversations.selectedConversationId;
            if(active && active!==id)return {error:'recipient-mismatch'};
            await conv.loadAndScroll(newest,{shouldHighlight:false});
          }else if(!newest || loaded.messageIds?.at(-1)!==newest)await conv.loadNewestMessages(undefined,undefined);
          const current=window.reduxStore.getState().conversations.messagesByConversation[id];
          if(!current?.metrics?.newest?.id || current.messageIds?.at(-1)!==current.metrics.newest.id)return {error:'load-failed'};
        } else if (opts.peek) {
          // Cached state only:`],
    ['var first = opts.peek ?', 'var first = opts.fullWindow || opts.peek && opts.loadedOnly ? 0 : opts.peek ?']
  ]);
  edit(path.join(app, 'src/server.js'), [
    ['const data = await bridge.getMessages(decodeURIComponent(m[1]), { peek: true });',`if(url.searchParams.has('desktop')){
        const id=decodeURIComponent(m[1]);
        if(req[LAN_AUTH]||req.headers['x-commander-profile']!==String(CDP_PORT)||!/^[a-f0-9-]{36}$/i.test(id))
          return sendJson(res,403,{error:'account mismatch'});
        const mode=url.searchParams.get('desktop');
        const limit=Math.max(0,Math.min(20000,Number.parseInt(url.searchParams.get('limit'),10)||0));
        const older=limit?{older:true,limit,fullWindow:true}:{older:true};
        const data=await bridge.getMessages(id,mode==='older'?{...older,desktopExport:true}:mode==='restore'?{desktopExport:true,restore:true}:mode==='newest'?{desktopExport:true}:{peek:true,loadedOnly:mode==='history'});
        if(data?.error==='load-failed')return sendJson(res,503,{error:'history unavailable'});
        if(data?.error==='message-format-failed')return sendJson(res,422,{error:'history format'});
        if(data?.error||data?.conversation?.id!==id||!Array.isArray(data.messages)||data.messages.some(x=>x.conversationId!==id))
          return sendJson(res,409,{error:'conversation changed'});
        res.setHeader('Cache-Control','no-store');
        res.setHeader('X-Commander-Profile',String(CDP_PORT));
        const removedIds=[],now=Date.now();
        const messages=data.messages.filter(x=>{
          if(!x.isViewOnce&&!x.deletedForEveryone&&!x.isErased&&(!x.expiresAt||x.expiresAt>now))return true;
          if((mode==='older'||mode==='newest'||mode==='restore'||mode==='history')&&typeof x.id==='string'&&x.id)removedIds.push(x.id);
          return false;
        })
          .map(({id,text,direction,timestamp,authorTitle,expiresAt,attachments})=>({id,text,direction,timestamp,authorTitle,expiresAt,attachment:!!attachments?.length}));
        return sendJson(res,200,{id,messages,older:!!data.hasOlder,oldest:data.oldestLoaded,...(removedIds.length?{removedIds}:{})});
      }
      const data = await bridge.getMessages(decodeURIComponent(m[1]), { peek: true });`],
    ["import {ContactStore} from './contact-store.js';", "import {ContactStore} from './contact-store.js';\nimport {stableContactKey as desktopStableKey} from '../public/contact-identity.js';"],
    ["      const stableKey = (url.searchParams.get('key') || '').trim();", `      let stableKey = (url.searchParams.get('key') || '').trim();
      // Resolve the official conversation UUID in this account only. No names or message text cross the bridge.
      if(url.searchParams.has('desktop')){
        if(req[LAN_AUTH] || req.headers['x-commander-profile']!==String(CDP_PORT) ||
           !/^[a-f0-9-]{36}$/i.test(conversationId))return sendJson(res,403,{error:'account mismatch'});
        const now=Date.now();
        const cache=desktopStableKey.cache;
        if(!cache||cache.id!==conversationId||cache.until<now){
          const matches=(await bridge.listConversations({includeArchived:true})).filter(c=>c.id===conversationId);
          if(matches.length!==1)return sendJson(res,404,{error:'conversation unavailable'});
          desktopStableKey.cache={id:conversationId,key:desktopStableKey(matches[0]),until:now+30000};
        }
        if(desktopStableKey.cache.id!==conversationId)return sendJson(res,409,{error:'conversation changed'});
        stableKey=desktopStableKey.cache.key;
        res.setHeader('X-Commander-Profile',String(CDP_PORT));
        const account=contactStore.identity();
        const binding=encodeURIComponent(stableKey||conversationId);
        if(req.method==='POST'&&(req.headers['x-commander-account']!==account||req.headers['x-commander-binding']!==binding))
          return sendJson(res,409,{error:'identity changed'});
        res.setHeader('X-Commander-Account',account);
        res.setHeader('X-Commander-Binding',binding);
      }`],
    ["    if (pathname === '/api/weather' && req.method === 'GET') {",
     "    if (pathname === '/api/local-info' && req.method === 'GET') {try {return sendJson(res,200,await (await import('./local-info.js')).localInfo(url.searchParams.get('city')));}catch(e){return sendJson(res,400,{error:e.message});}}\n    if (pathname === '/api/weather' && req.method === 'GET') {"],
  ]);
  edit(path.join(pub, 'workspace-tools.js'), [
    ["if(key==='city')input.onchange=", "if(key==='city')input.addEventListener('input',invalidateCity);if(key==='city')input.onchange="],
    ["el('small','填写城市后，打开聊天时会按需向天气服务查询该城市。也可以手动刷新，请核对返回的地区。',body);\n",
     "el('small','填写城市后，打开聊天时会按需向天气服务查询该城市。也可以手动刷新，请核对返回的地区。',body);\n" + CITY_UI],
  ]);
  const workspace=path.join(pub,'workspace-tools.js');
  const original=fs.readFileSync(workspace,'utf8');
  if(!original.includes('function cityCondition('))fs.writeFileSync(workspace,fs.readFileSync(path.join(__dirname,'assets/city-view.js'),'utf8')+original.replace("city+' '+value.toFixed(0)+'°C'","'😇 '+city+' · '+cityCondition(w.code)+' '+value.toFixed(0)+'°C'"));
  const css0 = path.join(pub, 'beyond-ui.css');
  if (!fs.readFileSync(css0, 'utf8').includes('.followup-city')) fs.appendFileSync(css0, CITY_CSS);
  edit(path.join(pub, 'workspace-tools.js'), [
    ["  safety.setAttribute('role','button');\n  safety.tabIndex=0;",
     "  // 只有“中文发送保护”这个按钮能点（以前整条横栏都能点，容易误触）\n  const knob=safety.querySelector('strong')||safety;\n  knob.setAttribute('role','button');\n  knob.tabIndex=0;"],
    ["  safety.addEventListener('pointerdown',e=>{", "  knob.addEventListener('pointerdown',e=>{"],
    ["released=!!(near(e) && safety.contains(e.target));", "released=!!(near(e) && knob.contains(e.target));"],
    ["  safety.addEventListener('click',e=>{", "  knob.addEventListener('click',e=>{"],
    ["  safety.addEventListener('keydown',e=>{", "  knob.addEventListener('keydown',e=>{"],
  ]);
  const appJs = path.join(pub, 'app.js');
  if (!fs.readFileSync(appJs, 'utf8').includes('bt-signal-sidebar-w')) fs.appendFileSync(appJs, RESIZE);
  const css = path.join(pub, 'beyond-ui.css');
  if (!fs.readFileSync(css, 'utf8').includes('.bt-side-resize')) fs.appendFileSync(css, CSS);
};

// Secondary tools share one modal. Translation controls remain docked.
function translationPanels(fold, bar, el, library) {
  installSignalRail(fold,bar,el,library);
  const dialog=el('dialog',undefined,document.body);
  dialog.id='signalTranslationPanel';
  dialog.dataset.trOwned='1';
  const settings=el('section',undefined,dialog);
  settings.id='ct-settings';
  settings.className='workspace-config';
  const appearance=el('section',undefined,dialog);
  appearance.className='workspace-appearance';
  settings.hidden=appearance.hidden=true;
  const labels={settings:'翻译偏好',appearance:'气泡外观',replies:'翻译工具箱'};
  let closeReplies;
  function close(name){
    if(name && dialog.dataset.panel!==name)return;
    const replies=dialog.dataset.panel==='replies';
    delete dialog.dataset.panel;
    settings.hidden=appearance.hidden=true;
    if(replies){closeReplies?.(false);document.querySelector('#bt-dock .bt-reply-pane')?.refreshSharedList?.();}
    if(dialog.open)dialog.close();
  }
  function show(name, dismiss){
    if(dialog.dataset.panel==='replies' && name!=='replies')closeReplies(false);
    closeReplies=dismiss;
    dialog.dataset.panel=name;
    dialog.setAttribute('aria-label',labels[name]);
    settings.hidden=name!=='settings';
    appearance.hidden=name!=='appearance';
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
  }
  fold.addEventListener('toggle',()=>{if(!fold.open)close();});
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !e.isComposing){e.preventDefault();e.stopPropagation();close();}
  });
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom)close();
  });
  return {dialog,settings,appearance,show,close};
}

// Run after the channel and shortcut transforms, which also edit these controls.
module.exports.translationPanels = function(pub){
  const icons=fs.readFileSync(path.join(__dirname,'../frontend/core/rail-icons.js'),'utf8')
    .replace(/ *phoneShot:\[phoneShotIconPath\(\)\],/,'')
    .replace(/\/\/ #target desktop[\s\S]*?\/\/ #endtarget/,'');
  const shared=name=>fs.readFileSync(path.join(__dirname,'../frontend/core',name),'utf8');
  const workspace=fs.readFileSync(path.join(pub,'workspace-tools.js'),'utf8');
  const insert=workspace.match(/insertPhrase:(async\(text,context\)=>\{[^\n]+?\}),/);
  if(!insert)throw Error('Signal draft insertion changed');
  const rail=shared('rail-language.js')+'\n'+shared('rail-replies.js')+'\n'+shared('rail-channels.js')+'\n'+shared('rail-menu.js')+'\n'+fs.readFileSync(path.join(__dirname,'assets/signal-rail.js'),'utf8');
  // The media picker now lives in the rail. Keep the original four-column composer.
  const media=path.join(pub,'adult-gif.css');
  const css=fs.readFileSync(media,'utf8');
  fs.writeFileSync(media,css.replace(/\/\* Add exactly one tool slot[^]*?@media\(max-width:720px\)\s*\{[^]*?\n\}/,''));

  edit(path.join(pub,'workspace-tools.js'),[
    ["function paintEnvironment(){const scope=environmentScope();","function paintEnvironment(){paintSignalRailLanguage();const scope=environmentScope();"],
    ["function refreshCustomLanes(){",`function syncLaneDestination(pick){
   pick.title=laneDestination(pick.value);
   const dest=pick.parentElement.querySelector('.ct-dest');
   if(dest)dest.textContent=pick.title;
 }
 function refreshCustomLanes(){`],
    ["node.value=providerValues().some(([id])=>id===cfg[lane])?cfg[lane]:'off';",
     "node.value=providerValues().some(([id])=>id===cfg[lane])?cfg[lane]:'off';syncLaneDestination(node);"],
    ["pick.title=laneDestination(v);","syncLaneDestination(pick);"],
    ["pick.title=laneDestination(cfg[lane]);","syncLaneDestination(laneSelects[lane]);"],
    ["document.querySelector('#app').prepend(top);","document.querySelector('.composer-safety').prepend(top);"],
    ["const bar=el('div',undefined,top);bar.className='workspace-bar';","const bar=el('div');bar.className='workspace-bar';"],
    ["const settings=el('section');settings.className='workspace-config';settings.hidden=true;bar.after(settings);",
      icons+"\nconst insertSignalReply="+insert[1]+";\n"+rail+"\n"+translationPanels.toString()+"\n const panels=translationPanels(top,bar,el,{context:()=>productContext(),open:id=>productivity.open(id),insert:insertSignalReply,focus:()=>input.focus(),rows:()=>[...(cfg.productivity?.phrases||[])].sort((a,b)=>Number(b.pinned)-Number(a.pinned))}),settings=panels.settings;"],
    [insert[0],'insertPhrase:insertSignalReply,'],
    ["createProductivityTools({parent:document.body,", "createProductivityTools({parent:panels.dialog,onOpen:close=>panels.show('replies',close),onClose:()=>panels.close('replies'),"],
    ["button('翻译偏好',bar,()=>{if(!settings.hidden)settings.hidden=true;else openSettings();});","button('翻译偏好',bar,()=>openSettings());"],
    ["top.open=true;settings.replaceChildren();settings.hidden=false;","settings.replaceChildren(); panels.show('settings');"],
    ["button('收起',heading,()=>{settings.hidden=true;});","button('关闭',heading,()=>panels.close('settings'));"],
    ["if(close)settings.hidden=true;refreshSessionControls();","if(close)panels.close('settings');refreshSessionControls();"],
    ["button('关闭',cacheTools,()=>{settings.hidden=true;});","button('关闭',cacheTools,()=>panels.close('settings'));"]
  ]);
  const tools=path.join(pub,'translation-productivity.js');
  const productivity=fs.readFileSync(tools,'utf8').replace(/\r\n/g,'\n');
  const previous=productivity.match(/const PRODUCTIVITY_CSS=`[^]*?`;/);
  if(!previous)throw Error('Signal library styles changed');
  const matcher=productivity.match(/^function prodContains\(text,term\)\{[^\r\n]+\}/m);
  if(!matcher)throw Error('Signal glossary matcher changed');
  edit(tools,[
    [matcher[0],shared('term-match.js').trimEnd()],
    [previous[0],'const PRODUCTIVITY_CSS='+JSON.stringify(shared('productivity.css'))+';'],
    ["createProductivityTools({parent=document.body,", "createProductivityTools({parent=document.body,onOpen,onClose,"],
    ["function close(restore=true){root.hidden=true;", "function close(restore=true){if(root.hidden)return;root.hidden=true;onClose?.();"],
    ["root.hidden=false;render();tabs[active].focus();","root.hidden=false;onOpen?.(close);render();tabs[active].focus();"],

  ]);
  edit(path.join(pub,'signal-ui-a.js'),[
    ["从页面最上方的横条，挪到输入框上方那一行，做成小标签；点开后在输入区上方弹出原来那排设置","在会话工具栏，点开后在右侧显示通道设置"],
    ["const row = document.querySelector('.composer .composer-safety');","const bar = document.getElementById('signalTranslationBar');"],
    ["if (!fold || !row) return false;\n    if (fold.parentElement !== row) row.prepend(fold);","if (!fold || !bar) return false;"],
    ["fold.querySelectorAll('label')","bar.querySelectorAll('label')"],
    ["fold.addEventListener('change', paint);","bar.addEventListener('change', paint);"],
    ["fold.open && !fold.contains(e.target)", "fold.open && !fold.contains(e.target) && !e.target.closest('#bt-rail,#bt-dock') && !document.querySelector('#signalTranslationPanel[open]')"],
    ["e.key === 'Escape' && fold.open", "e.key === 'Escape' && fold.open && !document.querySelector('#signalTranslationPanel[open]')"]
  ]);
  const theme=path.join(pub,'glass-theme.css');
  if(!fs.readFileSync(theme,'utf8').includes('#signalTranslationPanel'))
    fs.appendFileSync(theme,'\n'+shared('rail-language.css')+'\n'+shared('rail-replies.css')+'\n'+shared('rail-settings.css')+'\n'+shared('rail-panel.css').replaceAll('#ct-bar','#bt-dock #signalTranslationBar')+'\n'+fs.readFileSync(path.join(__dirname,'assets/signal-translation-panels.css'),'utf8').replace(/\r\n/g,'\n'));
};
