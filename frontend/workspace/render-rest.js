function renderRest(s, e) {
  // Signal
  const signal=signalState(e), row=$('signalRow'), label=$('sigState');
  row.classList.toggle('on', signal.ready);
  if(label.textContent!==signal.label)label.textContent=signal.label;
  const tip='在设置中打开 Signal 账号管理 · ' + signal.label;
  if(row.title!==tip)row.title=tip;

  // 标题栏：当前窗口
  const cur = s.workspaces.find(w => w.tabId != null && w.tabId === s.activeId) || s.external.find(x => x.id === s.activeId);
  const now = $('now');
  const nsig = JSON.stringify(cur ? [cur.type, nm(cur), cur.unread || 0, cur.serial || '', cur.seq || '', iconSig(cur.icon)] : null);
  if (nsig !== nowSig) { nowSig = nsig; now.replaceChildren();
  if (cur) {
    const type = cur.type;
    // append(null) 会把 “null” 当文字插进去：没有的项先过滤掉
    now.append(...[flag(type, nm(cur), 'open', 0, cur.icon), el('span', { class: 'nm', text: nm(cur) }), cur.unread ? paintWorkspaceBadge(el('span', { class: 'now-unread', text: badgeText(cur.unread) + ' 条未读' }), cur.key) : null,
      type === 'chrome' ? el('span', { class: 'pill local', text: LOCAL_NOTE }) : type === 'ads' ? el('span', { class: 'pill ads', text: 'AdsPower' + (cur.serial ? ' 编号 ' + cur.serial : '') }) : type === 'bit' ? el('span', { class: 'pill bit', text: '比特浏览器' + (cur.seq ? ' 编号 ' + cur.seq : '') }) : (KIND[type]?.label || '外部窗口') !== nm(cur) ? el('span', { class: 'pill ext', text: KIND[type]?.label || '外部窗口' }) : null].filter(Boolean));
  } else now.append(el('span', { class: 'nm', text: '首页' }));
  }

  // AdsPower 客户端窗口有最小宽度：切到它时自动收起侧栏，切走时恢复
  const curType = cur ? cur.type : null;
  if (curType !== lastType) { if (curType === 'adsui') setRail(true, true); else if (lastType === 'adsui' && railAuto) setRail(store.get('cmd:rail', false)); lastType = curType; }

  applyTheme(s.theme);
  const showing = s.activeId != null;
  if($('home').hidden!==showing)$('home').hidden=showing;
  host.classList.toggle('busy', showing);
  host.classList.toggle('signal-embedded',showing && curType==='signalDesktop');
  // 浏览器已经露出来了：撤掉垫在下面的“窗口载入中”（点进网页、最小化再还原时浏览器换窗口的那一两帧，不再闪出加载动画）
  host.classList.toggle('shown', showing && s.shownId != null && s.shownId === s.activeId);
  if (!showing) renderHome(s);
  // 点了别的窗口（布局编号变了）：马上报位置，浏览器等着它才显示；只是未读数之类变了：下一帧再报，不在这里强制排版
  hostLayout.update(s);
}
