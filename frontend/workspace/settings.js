async function settings({section} = {}) {
  const translationFooter=[];
  const closeAction = el('select', { 'aria-label': '点击关闭按钮时' },
    ...[['ask', '每次询问'], ['tray', '收进托盘'], ['quit', '退出指挥舱']].map(([value, text]) => el('option', { value, text })));
  closeAction.value = store.get('cmd:closeAction', 'ask');
  closeAction.onchange = () => store.set('cmd:closeAction', closeAction.value);
  const restore = el('input', { type: 'checkbox', checked: currentWorkspace()?.restoreOnStart !== false, 'aria-label': '启动时后台恢复上次的分身' });
  restore.addEventListener('change', () => api.setRestore(restore.checked));
  const green = el('input', { type: 'checkbox', checked: currentWorkspace()?.greenMode === true, 'aria-label': '绿色模式（只多开）' });
  green.addEventListener('change', async () => {
    const global = green.checked;
    green.checked = !global;
    if (await confirmGreenSwitch()) await api.setGreenMode({ global });
    settings();
  });
  const service = el('input', { type: 'checkbox', checked: currentWorkspace()?.adsServiceMode === true, 'aria-label': 'ADS 无界面服务启动' });
  service.addEventListener('change', async () => {
    await api.setAdsServiceMode(service.checked);
    const fresh = await api.state();
    if (fresh) { service.checked = fresh.adsServiceMode === true; render(fresh); }
  });
  const cur = currentWorkspace()?.theme === 'dark' ? 'dark' : 'light';
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': '主题' }, ...[['light', '浅色'], ['dark', '深色']].map(([v, t]) =>
    el('button', { 'aria-pressed': String(v === cur), text: t, onclick: ev => { for (const b of seg.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget)); requestTheme(v); } })));
  // R49：极光背景一直慢慢漂；电脑吃力时可以关掉（启动、打开窗口时的动效照常）
  const round = el('input', { type: 'checkbox', checked: currentWorkspace()?.roundWindow !== false, 'aria-label': '窗口玻璃边' });   // R52b
  round.addEventListener('change', () => { document.body.classList.toggle('no-round', !round.checked); api.setRoundWindow(round.checked); });
  const bgs = el('input', { type: 'checkbox', checked: currentWorkspace()?.bgSaver !== false, 'aria-label': '后台窗口省电' });   // R55
  bgs.addEventListener('change', () => api.setBgSaver(bgs.checked));
  const still = el('input', { type: 'checkbox', checked: store.get('g:still', false) !== true, 'aria-label': '背景极光流动' });
  still.addEventListener('change', () => { store.set('g:still', !still.checked); document.body.classList.toggle('g-still', !still.checked); });
  // R63 兼容显示模式：指挥舱界面不用显卡画（屏幕偶尔黑一下的电脑用）；要重启指挥舱才生效
  const compat = el('input', { type: 'checkbox', checked: currentWorkspace()?.compatDisplay === true, 'aria-label': '兼容显示模式' });
  const compatNote = el('span', { text: '' });
  const compatText = () => {
    const want = compat.checked, now = currentWorkspace()?.compatDisplayOn === true;
    compatNote.textContent = want === now
      ? '屏幕在用指挥舱时偶尔黑一下（最小化就不黑）可以打开。打开后指挥舱自己的界面不用显卡，背景极光和毛玻璃效果会关掉；里面的浏览器不受影响。'
      : '重启指挥舱后生效。';
    compatRestart.hidden = want === now;
  };
  // 点两下才重启：第一下先说清楚浏览器会先关掉
  const compatRestart = btn('现在重启指挥舱', async (event) => {
    if (event) { event.preventDefault(); event.stopPropagation(); }   // 在 label 里：别顺手把开关又点回去
    if (compatRestart.dataset.armed !== '1') { compatRestart.dataset.armed = '1'; compatRestart.textContent = '再点一下确认重启（浏览器窗口会先关掉，重启后自动恢复）'; return; }
    compatRestart.disabled = true; compatRestart.textContent = '正在重启…';
    await api.restartCommander();
  });
  compat.addEventListener('change', async () => { await api.setCompatDisplay(compat.checked); workspaceState.setCompatibility(compat.checked); compatText(); });
  compatText();
  const v = await openModal('设置', settingsLayout([
    smoothSection(),
    await translationSection(translationFooter),
    await versionSection(),
    el('div', { class: 'set-sec' }, el('h4', { text: 'Signal' }),
      el('div', { class: 'setrow' }, el('b', { text: 'Signal 账号管理' }), btn('管理账号', () => closeModal('signalAccounts')), el('small',{text:'查看已关联的账号和运行状态。已有账号无需重复添加。'}))),
    el('div', { class: 'set-sec' }, el('h4', { text: '帮助' }),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱使用引导' }), btn('开始引导', () => closeModal('tour'))),
      el('div', { class: 'setrow' }, el('b', { text: '使用须知' }), btn('查看', () => closeModal('notice')),
        el('small', { text: '查看发送模式、草稿保护、下载列表、资料备份和 Signal 使用方法。' }))),
    el('div', { class: 'set-sec' }, el('h4', { text: '外观' }),
      CommanderAppearance.wallpaperRow(),
      CommanderAppearance.sharedWallRow(),
      el('div', { class: 'setrow' }, el('b', { text: '个性化' }), btn('壁纸、标志与布局', () => closeModal('personalize'))),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱名称' }), btn('修改…', () => closeModal('brandName')), el('small', { text: $('commanderName').textContent })),
      el('div', { class: 'setrow' }, el('b', { text: '主题' }), seg, el('small', { text: '记在指挥舱的设置里，重启后不会变回去。' })),
      el('div', { class: 'setrow' }, el('b', { text: '浏览器顶栏' }), btn('导出主题诊断', async () => { try { const r=await api.exportThemeDiagnostic();if(r?.ok)status('主题诊断已导出。','ok');else if(!r?.cancelled)status('主题诊断导出失败。','warn'); }catch{status('主题诊断导出失败。','warn');} }), el('small', { text: '导出最近一次同步结果，排查顶栏颜色未变化的问题。' })),
      el('label', { class: 'setrow' }, el('b', { text: '窗口玻璃边' }), round, el('small', { text: '不是最大化时，窗口外面一圈发光玻璃边。不喜欢可以关掉。' })),
      el('label', { class: 'setrow' }, el('b', { text: '后台窗口省电' }), bgs, el('small', { text: '没在看的浏览器窗口，切走 15 秒后让出 CPU 给你正在用的窗口；照常收消息、未读和通知。另外切走 10 分钟以上的窗口会定时让出内存；电脑内存快满时自动紧急让出并提醒你。右键窗口可以单独设“保持活跃”或“深度静默”（深度静默会冻结网页、不收新消息）。' })),
      el('label', { class: 'setrow' }, el('b', { text: '兼容显示模式' }), compat, el('small', {}, compatNote, compatRestart)),
      el('label', { class: 'setrow' }, el('b', { text: '背景极光流动' }), still, el('small', { text: '浏览器显示着时会自动停下。电脑卡的时候可以关掉，启动和打开窗口的动效不受影响。' })),
      el('div', { class: 'setrow' }, el('b', { text: '左侧栏宽度' }), btn('恢复默认', () => { setSideW(DEFAULT_W); }), el('small', { text: '拖动侧栏右边缘可以调宽窄，拖到很窄会收成只显示头像。' }))),
    el('div', { class: 'set-sec' }, el('h4', { text: '窗口' }),
      el('label', { class: 'setrow' }, el('b', { text: '点击关闭按钮时' }), closeAction),
      el('label', { class: 'setrow' }, el('b', { text: '启动时后台恢复上次的分身' }), restore, el('small', { text: '自动启动上次的分身保持在线，不自动切换当前页面。' })),
      el('label', { class: 'setrow' }, el('b', { text: '绿色模式（只多开）' }), green, el('small', { text: '打开后，浏览器网页里不放指挥舱的任何脚本：没有翻译、发送前中文检查、客户跟进、语音转写和指挥舱通知，只保留多开和窗口管理。这个开关管所有窗口（会清掉以前单独设置过的）；之后个别窗口想例外，右键窗口 → 绿色模式 单独设置。确认切换后会刷新受影响的网页，请先保存草稿。' })),
      el('div', { class: 'setrow' }, el('b', { text: '谷歌 Chrome 分身保存目录' }), btn('更改', () => closeModal('path')), el('small', { text: currentWorkspace()?.profilesRoot || '' })),
      !relevance(currentWorkspace()).ads ? null : el('div', { class: 'setrow' }, el('b', { text: 'AdsPower' }), btn('接口与 Key', () => closeModal('key')),
        el('small', { text: '本地接口：' + (currentWorkspace()?.adsUrl || currentWorkspace()?.adsBase || '自动（127.0.0.1:50325）') + '；API Key ' + (currentWorkspace()?.hasKey ? '已填写' : '未填写') + '（启用无界面服务时必须填写，只在本机保存）。' })),
      !relevance(currentWorkspace()).ads ? null : el('label', { class: 'setrow' }, el('b', { text: 'ADS 无界面服务启动' }), service, el('small', { text: '需要 API Key。开启后先退出 ADS，再重启指挥舱。编辑 ADS 设置时需先退出服务；浏览器分身仍正常显示。' })),
      !relevance(currentWorkspace()).bit ? null : el('div', { class: 'setrow' }, el('b', { text: '比特浏览器' }), btn('接口与 Key', () => closeModal('bit')),
        el('small', { text: (currentWorkspace()?.engines?.bit ? '已连接（' + (currentWorkspace().engines.bitBase || '') + '）。' : '未连接。') + '默认 127.0.0.1:54345，以比特浏览器“设置 → 本地 API”里显示的为准；随指挥舱自动启动和退出。' })),
      el('div', { class: 'setrow' }, el('b', { text: '重新检测 Chrome、AdsPower、比特浏览器、Signal' }), btn('重新检测', () => closeModal('refresh')), el('small', { text: '刚装好或刚打开它们之后点一下。' }))),
    lockSection(),
    el('div', { class: 'set-sec' }, el('h4', { text: '资料与备份' }),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱设置' }), el('div', { class: 'btn-row' }, btn('导出…', () => closeModal('export')), btn('导入…', () => closeModal('import'))),
        el('small', { text: '换电脑前先导出，换机后再导入。包含分组、备注和主题等设置，不含密钥和聊天记录。客户资料请在下方单独导出。' })),
      el('div', { class: 'setrow' }, el('b', { text: '翻译设置、话术、客户资料' }), btn('打开资料页', () => closeModal('data')),
        el('small', { text: '在当前打开的窗口里打开“资料与备份”页，导出 / 导入资料包。每个分身、每个环境的资料各存一份。' })),
      el('div', { class: 'setrow' }, el('b', { text: '自动备份' }), el('div', { class: 'btn-row' }, btn('立即备份', () => closeModal('bkNow')), btn('从备份恢复…', () => closeModal('bkRestore')), btn('打开文件夹', () => closeModal('bkOpen'))),
        el('small', { text: '每天自动备份一次指挥舱设置（分组、备注、图标、主题）、锁屏设置和客户跟进，保留最近 7 天，在程序目录的 backups 文件夹里。' }))),
    // R51：维护
    el('div', { class: 'set-sec' }, el('h4', { text: '更新与诊断' }),
      el('div', { class: 'setrow' }, el('b', { text: '导出诊断包' }), btn('导出…', () => closeModal('diag')),
        el('small', { text: '用于排查故障，包含日志摘要、版本号和浏览器状态。此文件不能用来恢复设置或聊天记录。' }))),
  ], section), translationFooter, true);
  if (v === 'aiKeys') return aiKeysPanel();
  if (v === 'signalAccounts') return signalSettings();
  if (v === 'brandName') await editCommanderName();
  if (v === 'personalize') await CommanderAppearance.edit();
  if (v === 'tour') await commanderTour();
  else if (v === 'notice') showNotice(false);
  else if (v === 'lockSet') lockDialog('set');
  else if (v === 'lockChange') lockDialog('change');
  else if (v === 'lockOff') lockDialog('off');
  else if (v === 'path') api.pickPath();
  else if (v === 'key') setKey();
  else if (v === 'bit') bitSettings();
  else if (v === 'refresh') { status('正在重新检测…'); api.refresh(); }
  else if (v === 'export') api.exportConfig();
  else if (v === 'import') api.importConfig();
  else if (v === 'data') api.openDataPage();
  else if (v === 'diag') { const r = await api.diagExport(); if (r?.ok) status('诊断包已导出到：' + r.file, 'ok'); }
  else if (v === 'bkNow') { const r = await api.backupNow(); if (r?.ok) status('已备份（' + r.name + '）。', 'ok'); else if (r?.error) status(r.error, 'warn'); }
  else if (v === 'bkOpen') api.backupOpen();
  else if (v === 'bkRestore') restoreBackup();
}
async function restoreBackup() {
  const list = await api.backupList();
  if (!list?.length) return confirmBox('还没有备份', [el('p', { text: '指挥舱每天会自动备份一次；也可以点“立即备份”。' })], '知道了');
  const sel = el('select', { 'aria-label': '选择备份' }, ...list.map(b => el('option', { value:b.name, text:b.name.replace(/_(\d{2})(\d{2})(\d{2})/,' $1:$2:$3')+'（'+b.count+' 个文件）' })));
  const summary=el('div',{class:'workspace-preview','aria-live':'polite'});
  let revision=0, checked='';
  const restore=btn('恢复并重启',()=>{if(checked && checked===sel.value)closeModal(checked);},'danger');
  async function check(){
    const current=++revision, name=sel.value;
    checked='';restore.disabled=true;summary.textContent='正在检查备份文件…';
    const result=await api.backupCheck(name).catch(()=>null);
    if(current!==revision || !sel.isConnected || name!==sel.value)return;
    if(!result?.ok){
      summary.replaceChildren(el('span',{class:'err',text:result?.error||'检查失败，请重新选择。'}));
      return;
    }
    summary.replaceChildren(el('strong',{text:result.count+' 个文件通过检查'}),
      ...result.groups.map(g=>el('div',{},el('span',{text:g.label}),el('span',{text:g.count+' 个'}))));
    checked=name;restore.disabled=false;
  }
  sel.addEventListener('change',check);
  const choice=openModal('从备份恢复',[el('label',{class:'field'},el('span',{text:'选择恢复时间'}),sel),summary,
    el('p',{class:'hint',text:'只替换上面列出的资料。恢复前会另存当前资料，然后关闭浏览器并重启指挥舱。请先保存未发送的草稿。'})],
    [btn('取消',()=>closeModal(null)),restore]);
  void check();
  const selected=await choice;
  if(!selected)return;
  const r = await api.backupRestore(selected);
  if (r?.ok) status('正在恢复并重启…', 'ok'); else status('恢复没成功：' + (r?.error || ''), 'warn');
}
async function setKey() {
  const url = field('本地接口地址', currentWorkspace()?.adsUrl || currentWorkspace()?.adsBase || '', '默认 127.0.0.1:50325，也可以只填端口');
  const f = el('input', { type: 'password', 'aria-label': 'API Key', spellcheck: 'false', autocomplete: 'off', placeholder: currentWorkspace()?.hasKey ? '已填写；不改就留空' : '没开 API Key 就留空' });
  const v = await openModal(clientEntry('打开 AdsPower',()=>api.openAdsClient()), [url.node, el('label', { class: 'field' }, el('span', { text: 'API Key' }), f),
    el('p', { class: 'hint', text: '地址以 AdsPower「API」页面里显示的为准，可以只填端口（例如 50325）。ADS 无界面服务必须填写有效 API Key；清除 Key 会同时关闭无界面服务选项。Key 只保存在本机，请勿发到聊天中。' })],
    [btn('取消', () => closeModal(null)), currentWorkspace()?.hasKey ? btn('清除 Key', () => closeModal({ url: url.input.value.trim(), key: '' })) : null,
     btn('保存并连接', () => closeModal({ url: url.input.value.trim(), ...(f.value.trim() ? { key: f.value.trim() } : {}) }), 'primary')].filter(Boolean));
  if (!v) return;
  status('正在连接 AdsPower…');
  await api.setAdsConfig(v);
}

// ---------- 事件
$('btnAdd').onclick = addMenu;
$('homeAdd').onclick = addMenu;
$('btnRail').onclick = () => setRail(!document.body.classList.contains('rail'));
// R64：鼠标在左边已打开的窗口上停 120 毫秒，提前叫醒它（见主进程 prewarm）
{ let hoverTimer = 0, hoverId = null;
  document.addEventListener('pointerover', ev => {
    const row = ev.target.closest?.('[data-tab]'); const id = row ? Number(row.dataset.tab) : null;
    if (id === hoverId) return;
    hoverId = id; clearTimeout(hoverTimer);
    if (id == null || !Number.isFinite(id) || id === currentWorkspace()?.activeId) return;
    hoverTimer = setTimeout(() => { if (hoverId === id) api.prewarm?.(id); }, 120);
  });
}
