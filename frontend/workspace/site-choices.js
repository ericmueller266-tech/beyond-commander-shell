function row(w, previousUnread, activeId) {
  const open = w.state === 'open', starting = w.state === 'starting';
  // 第二行只放能帮你认出它的：谷歌分身标“本机 IP”（完整说明在悬停提示和标题栏里），ADS 环境放编号，再加备注
  const sub = w.type==='signalDesktop'
    ? [el('span',{class:'pill local',text:'桌面端'}),w.note?el('span',{class:'note',text:w.note}):null]
    : w.type === 'chrome'
    ? [el('span', { class: 'pill local', text: w.ordinary ? '普通 Chrome' : '本机 IP', title: w.ordinary ? '独立资料 · 浏览器原生顶栏' : LOCAL_NOTE }), w.note ? el('span', { class: 'note', text: w.note }) : null]
    : w.type === 'bit'
    ? [el('span', { class: 'pill bit', text: '#' + (w.seq || '-'), title: '比特浏览器编号 ' + (w.seq || '-') }), (w.note || w.remark) ? el('span', { class: 'note', text: w.note || w.remark }) : null]
    : [el('span', { class: 'pill ads', text: '#' + (w.serial || '-'), title: 'AdsPower 编号 ' + (w.serial || '-') }), w.note ? el('span', { class: 'note', text: w.note }) : null];
  const patchLabels = {offline:'补丁未启用', partial:'页面补丁未就绪'};
  const patchLabel = patchLabels[w.patchHealth];
  if (open && patchLabel) sub.unshift(el('span', {class:'pill', text:patchLabel, title:patchLabel}));
  if (w.restored) sub.push(el('span', { class: 'note', text: '上次会话，点击启动' }));
  // 行上不再放按钮（容易误点）：编辑备注、改代理指纹、关闭、删除 都在右键菜单里
  const go = () => openOrSelect(w);
  const fresh = (w.unread || 0) > (previousUnread ?? (w.unread || 0)) ? ' fresh' : '';
  return paint(el('div', { class: `ws ${open ? 'open' : starting ? 'starting' : 'closed'}${w.unread > 0 ? ' hot' : ''}${fresh}${open && w.tabId === activeId ? ' active' : ''}`, role: 'button', tabindex: '0', 'data-tab': open ? String(w.tabId) : null,
    oncontextmenu: ev => { ev.preventDefault(); wsMenu(w); },
    'data-workspace': w.key, draggable: 'true', ondragstart: ev => startSidebarDrag(ev, 'account', w.key), ondragend: endSidebarDrag,
    title: nm(w) + (w.unread ? `（${w.unread} 条未读）` : '') + (open ? '' : starting ? '（正在打开…）' : w.restored ? '（上次会话，点击启动）' : '（点击打开）'), onclick: go, onkeydown: ev => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); go(); } } },
    flag(w.type, nm(w), w.state, w.unread || 0, w.icon, w.key), el('div', { class: 'ws-text' }, el('span', { class: 'ws-name', text: nm(w) }), el('span', { class: 'ws-sub' }, sub)), paintWorkspaceBadge(countPill(w.unread || 0), w.key)), w.type);
}
function extRow(x, activeId) {
  return paint(el('div', { class: `ws open${x.unread > 0 ? ' hot' : ''}${x.id === activeId ? ' active' : ''}`, role: 'button', tabindex: '0', 'data-tab': String(x.id), title: x.name, onclick: () => api.select(x.id),
    oncontextmenu: ev => { ev.preventDefault(); extMenu(x); },
    onkeydown: ev => { if (ev.target === ev.currentTarget && ev.key === 'Enter') api.select(x.id); } },
    flag(x.type, x.name, 'open', x.unread || 0), el('div', { class: 'ws-text' }, el('span', { class: 'ws-name', text: x.name }), el('span', { class: 'ws-sub' }, el('span', { class: 'pill ext', text: KIND[x.type]?.label || '外部窗口' }))), countPill(x.unread || 0)), x.type);
}

function choiceIcon(type) {
  if (type === 'chrome') return typeof CHROME_ICON !== 'undefined' ? { img: CHROME_ICON } : null;
  if (type==='ads'||type==='bit')return {img:type+'.png'};
  return null;
}
const ADD_SITES = /* registered-sites */ [];
function choiceButtons(onPick) {
  const e = currentWorkspace()?.engines || {};
  const choice = (type,title,sub,value,enabled=true) => el('button',{
    class:'choice',type:'button',disabled:!enabled,onclick:()=>onPick(value)
  },flag(type,title,'closed',0,choiceIcon(type)),
    el('span',{},el('b',{text:title}),el('small',{text:enabled?sub:'未检测到 Chrome'})));
  const icons=new Map(platformIcons());
  const rel=relevance(currentWorkspace());
  const missing=[!rel.chrome&&'Chrome',!rel.ads&&'AdsPower',!rel.bit&&'比特浏览器'].filter(Boolean);
  const heading=(text,hint)=>el('div',{class:'add-heading'},el('b',{text}),el('span',{text:hint}));
  return [
    el('div',{class:'add-info'},svg('M12 8h.01M12 12v4','M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'),el('span',{},
      el('b',{text:'除信号网页端外，其他平台无法保证完全拦住中文误发。建议使用快捷键翻译，核对译文后再发送。'}),
      el('br'), '如需指纹隔离或代理节点，请先在 AdsPower 或比特浏览器中配置，再添加对应环境。')),
    heading('聊天网站','自动创建 Chrome 分身 · 本机 IP'),
    el('div',{class:'add-sites'},ADD_SITES.map(([id,name])=>{
      const src=icons.get(name);
      return el('button',{class:'add-site',type:'button','data-site':id,disabled:!e.chrome,title:e.chrome?'新建 Chrome 分身并打开 '+name:'未检测到谷歌 Chrome',onclick:()=>onPick('site:'+id)},
        el('img',{src,alt:''}),el('span',{text:name}),svg('M6 18 18 6M6 6h12v12'));
    })),
    heading('Signal','添加已有账号或新建并扫码'),
    el('div',{class:'add-signal'},
      choice('signalDesktop','信号桌面端','打开本机 Signal','signalDesktop'),
      choice('signal','信号网页端','使用独立 Chrome 分身','signalWeb',!!e.chrome)),
    heading('浏览器环境',''),
    el('div',{class:'add-engines'},
      rel.chrome?choice('chrome','Chrome 分身','新建单个或批量编号','chrome',!!e.chrome):null,
      rel.ads?choice('ads','AdsPower','添加已有环境','ads'):null,
      rel.bit?choice('bit','比特浏览器','添加已有环境','bit'):null),
    missing.length?el('p',{class:'choices-hint',text:'未检测到 '+missing.join('、')+'，安装后可在设置中重新检测。'}):null,
  ].filter(Boolean);
}
