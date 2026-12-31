const subText = w => w.type === 'chrome' ? (w.note || LOCAL_NOTE) : w.type === 'ads' ? `编号 ${w.serial || '-'}${w.note ? '，' + w.note : ''}` : w.type === 'bit' ? `比特编号 ${w.seq || '-'}${(w.note || w.remark) ? '，' + (w.note || w.remark) : ''}` : (KIND[w.type]?.label || '外部窗口');
function openOrSelect(w) {
  if (w.state === 'open' && w.tabId != null) api.select(w.tabId);
  else if (w.key && w.state === 'starting' && w.type !== 'signalDesktop') api.selectStarting(w.key);
  else if (w.key) api.openWs(w.key);
}

// ---------- 右键菜单（系统菜单：会显示在嵌入的浏览器上面，不用先把浏览器藏起来）
function paintWorkspaceBadge(node, key, sample) {
  if (!node || !key) return node;
  node.dataset.badgeWorkspace = key;
  const color = sample ?? store.get('cmd:badgeColor:' + key, '');
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
    node.style.removeProperty('background');
    node.style.removeProperty('color');
    return node;
  }
  const [r,g,b] = color.slice(1).match(/../g).map(hex => {
    const n = parseInt(hex,16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  node.style.setProperty('background', color, 'important');
  node.style.setProperty('color', 0.2126*r + 0.7152*g + 0.0722*b > 0.179 ? '#000' : '#fff', 'important');
  return node;
}
async function editWorkspaceBadge(w) {
  const key = 'cmd:badgeColor:' + w.key;
  const saved = store.get(key, '');
  const picker = el('input', {type:'text', maxlength:7, 'aria-label':'通知角标颜色',
    value:/^#[0-9a-f]{6}$/i.test(saved) ? saved : '#e5484d'});
  const palette = el('div'), preview = el('span',{text:'5'});
  palette.style.cssText='display:grid;grid-template-columns:repeat(7,1fr);gap:10px;margin:12px 0';
  preview.style.cssText='display:grid;place-items:center;border-radius:20px;min-width:28px;height:28px;font-weight:700';
  const field=el('div',{},preview,picker);
  field.style.cssText='display:flex;align-items:center;gap:12px';
  const save=btn('保存',()=>closeModal(picker.value),'primary');
  function update(){
    save.disabled=!/^#[0-9a-f]{6}$/i.test(picker.value);
    if(!save.disabled)paintWorkspaceBadge(preview,w.key,picker.value);
    for(const b of palette.children)b.style.outline=b.title===picker.value.toLowerCase()?'2px solid currentColor':'none';
  }
  picker.oninput=update;
  for(const hex of ['#e5484d','#e73486','#a559ef','#5651ec','#236bf0','#008fbe','#029d88','#4baa55','#88cc33','#ffca28','#ff8827','#30394a','#a4b5d5','#ffffff']){
    const b=el('button',{type:'button',title:hex,'aria-label':hex,onclick:()=>{picker.value=hex;update();}});
    b.style.cssText='appearance:none;background:'+hex+';border:1px solid #8394ad44;outline-offset:2px;border-radius:10px;min-width:0;padding:0;height:32px';
    palette.append(b);
  }
  update();
  const result = await openModal('「' + nm(w) + '」的通知角标颜色', [palette,field], [
    btn('取消', () => closeModal(null)), btn('恢复默认', () => closeModal('')),save
  ]);
  if (result === null || (result !== '' && !/^#[0-9a-f]{6}$/i.test(result))) return;
  store.set(key,result);
  for (const badge of document.querySelectorAll('[data-badge-workspace]')) {
    if (badge.dataset.badgeWorkspace === w.key) paintWorkspaceBadge(badge,w.key);
  }
}
async function wsMenu(w) {
  const bucket = SidebarOrder.sectionOf(w);
  const peers = SidebarOrder.ordered(currentWorkspace().workspaces.filter(other => SidebarOrder.sectionOf(other) === bucket), currentWorkspace().sidebarOrder?.[bucket], other => other.key);
  const index = peers.findIndex(other => other.key === w.key);
  const open = w.state === 'open';
  const items = [
    { id: 'open', icon: I.go, label: open ? '切换到这个窗口' : w.state === 'starting' ? '打开后切换到这个窗口' : '打开' },
    open && !w.ordinary && ['chrome','ads','bit'].includes(w.type) ? { id:'reloadPatch',icon:I.gear,label:'重新载入补丁' } : null,
    open && ['chrome','ads','bit'].includes(w.type) ? { id:'repairWa',icon:I.gear,label:'修复 WhatsApp 加载（不用重新扫码）…' } : null,   // BT_WA_REPAIR_V1
    open && w.tabId === currentWorkspace().activeId ? { id: 'repairInput', icon: I.edit, label: '恢复聊天输入法' } : null,
    open ? { id: 'close', icon: I.close, label: '关闭窗口…' } : null,
    open && ['chrome', 'ads', 'bit'].includes(w.type) && !w.ordinary ? { id: 'release', icon: I.go, label: '释放成独立窗口…' } : null,
    w.state === 'released' ? { id: 'reclaim', icon: I.go, label: '收回指挥舱' } : null,
    { sep: true },
    w.type === 'chrome' ? { id: 'chromeMode', icon: I.gear, label: w.ordinary ? '启用全套补丁…' : '兼容选项：手动管理扩展…', enabled: w.state === 'closed' } : null,
    w.type === 'chrome' && w.ordinary ? { id: 'setupPatch', icon: I.gear, label: '手动装翻译补丁…' } : null,
    w.type === 'chrome' ? { id: 'shortcut', icon: I.go, label: '创建桌面快捷方式' } : null,
    { id: 'badgeColor', icon: I.image, label: '通知角标颜色…' },
    { id: 'notifications', icon: I.gear, label: w.muted ? '开启此浏览器通知' : '关闭此浏览器通知' },
    // R56：随指挥舱启动（打勾 = 每次打开指挥舱自动把这个窗口也打开）
    ['chrome', 'ads', 'bit', 'signal'].includes(w.type) ? { id: 'autoLaunch', icon: I.gear, label: '随指挥舱启动', checked: !!currentWorkspace().autoLaunch?.[w.key] } : null,
    // 绿色模式（只多开）：这个窗口单独设置，或跟随设置里的全局开关
    ['chrome', 'ads', 'bit', 'signal', 'signalDesktop'].includes(w.type) ? (() => { const own = !!currentWorkspace().greenOverrides && Object.prototype.hasOwnProperty.call(currentWorkspace().greenOverrides, w.key); return { icon: I.gear, label: '绿色模式：' + (greenOf(w) ? '开' : '关') + (own ? '' : '（跟随全局）'), sub: [
      { id: 'green:follow', label: '跟随全局设置（现在' + (currentWorkspace().greenMode ? '开' : '关') + '）', checked: !own },
      { id: 'green:on', label: '开：只多开，网页里不放任何指挥舱功能', checked: own && currentWorkspace().greenOverrides[w.key] === true },
      { id: 'green:off', label: '关：照常带翻译、发送前检查、客户跟进', checked: own && currentWorkspace().greenOverrides[w.key] === false },
    ] }; })() : null,
    // R55：后台运行方式。默认切走 15 秒后自动省电（照常收消息）；常用的设“保持活跃”；不急的设“深度静默”
    ['chrome', 'ads', 'bit', 'signal'].includes(w.type) ? { icon: I.gear, label: '后台运行：' + ({ keep: '保持活跃', deep: '深度静默' }[currentWorkspace().bgModes?.[w.key]] || '自动省电'), sub: [
      { id: 'bg:auto', label: '自动省电（切走 15 秒后让出 CPU，照常收消息）', checked: !currentWorkspace().bgModes?.[w.key] },
      { id: 'bg:keep', label: '保持活跃（常用窗口，切走也全速）', checked: currentWorkspace().bgModes?.[w.key] === 'keep' },
      { id: 'bg:deep', label: '深度静默（切走 1 分钟后冻结网页，几乎不占 CPU；不收新消息，切回来马上更新）', checked: currentWorkspace().bgModes?.[w.key] === 'deep' },
    ] } : null,
    { id: 'rename', icon: I.rename, label: '重命名…' },
    { id: 'note', icon: I.edit, label: w.note ? '修改备注…' : '添加备注…' },
    { id: 'icon', icon: I.image, label: '更换图标…' },
    { id: 'up', icon: I.up, label: '上移一位', enabled: index > 0 },
    { id: 'down', icon: I.down, label: '下移一位', enabled: index >= 0 && index < peers.length - 1 },
    { icon: I.folder, label: '移到分组', sub: [
      ...(currentWorkspace().groups || []).map(g => ({ id: 'grp:' + g.id, label: g.name, checked: w.group === g.id })),
      ...((currentWorkspace().groups || []).length ? [{ sep: true }] : []),
      { id: 'grp:new', icon: I.plus, label: '新建分组并移进去…' },
      { id: 'grp:none', label: '移出自定义分组', enabled: !!w.group },
    ] },
    w.type === 'ads' ? { id: 'adsui', icon: I.gear, label: '在 AdsPower 里改代理、指纹' } : null,
    w.type === 'bit' ? { id: 'bitui', icon: I.gear, label: '在比特浏览器里改代理、指纹' } : null,
    open ? { id: 'data', icon: I.data, label: '这个窗口的资料与备份' } : null,
    { sep: true },
    w.type === 'chrome' ? { id: 'del', icon: I.trash, label: '删除分身…', danger: true } : { id: 'remove', icon: I.remove, label: '从列表移除…', danger: true },
  ].filter(Boolean);
  const desktop=w.type==='signalDesktop';
  const menu=desktop?items.filter(i=>!['data','repairInput'].includes(i.id)):items;
  if(desktop)menu.splice(1,0,{id:'sdShortcut',icon:I.go,label:'添加桌面快捷方式（直接打开官方 Signal 这个账号）'});
  if(desktop&&open){
    const at=menu.findIndex(i=>i.id==='close');
    menu.splice(at,1,{id:'sdReload',icon:I.gear,label:'重新载入补丁'},{id:'sdRelease',icon:I.go,label:'独立打开（停用补丁）'},{id:'sdHide',icon:I.close,label:'关闭桌面视图'});
  }
  if(desktop){
    const index=menu.findIndex(i=>i.id==='notifications');
    menu.splice(index,1,{id:'notifications',icon:I.gear,label:w.muted?'显示指挥舱未读提醒':'隐藏指挥舱未读提醒'},
      {id:'autoLaunch',icon:I.gear,label:'随指挥舱启动',checked:!!currentWorkspace().autoLaunch?.[w.key]},
      {id:'sdAccounts',icon:I.gear,label:'信号账号管理…'});
  }
  const id=await ctxMenu(menu);
  if(desktop&&id==='sdAccounts')return signalSettings();
  if(desktop&&id==='sdShortcut')return api.sdAction(w.key,'shortcut');
  if(desktop&&['sdReload','sdRelease','sdHide','remove'].includes(id)){
    if(id==='remove'&&!await openModal('从列表移除',[el('p',{text:'仅移除桌面入口，网页端账号和聊天资料保留。'})],[btn('取消',()=>closeModal(false)),btn('移除',()=>closeModal(true),'primary')]))return;
    if(id==='sdRelease'&&!await openModal('释放成独立窗口',[el('p',{text:'独立窗口不再提供指挥舱的翻译和中文拦截。网页桥仍可用。'}),el('p',{text:RECLAIM_PROTECTION_HINT})],[btn('取消',()=>closeModal(false)),btn('释放',()=>closeModal(true),'primary')]))return;
    return api.sdAction(w.key,({sdReload:'reload',sdRelease:'release',sdHide:'hide',remove:'remove'})[id]);
  }
  if (id === 'open') openOrSelect(w);
  else if (id === 'badgeColor') await editWorkspaceBadge(w);
  else if (id === 'notifications') await api.setBrowserNotifications(w.key, !!w.muted);
  else if (id && id.startsWith('bg:')) await api.setBgMode(w.key, id.slice(3));
  else if (id && id.startsWith('green:') && await confirmGreenSwitch(nm(w))) await api.setGreenMode({ key: w.key, value: id === 'green:on' ? true : id === 'green:off' ? false : null });
  else if (id === 'autoLaunch') await api.setAutoLaunch(w.key, !currentWorkspace().autoLaunch?.[w.key]);
  else if (id === 'repairWa') {
    const target=workspaceNav.targetFor(w.tabId);
    if(!target){status('请先切换到这个窗口，并打开 WhatsApp 网页再修复。');return;}
    if(!await confirmBox('修复 WhatsApp 加载？',[el('p',{text:'适用于 WhatsApp 网页一直转圈、白屏、停在加载界面。'}),el('p',{text:'会清理「'+nm(w)+'」里 WhatsApp 网页自己的后台服务和缓存，然后刷新。登录不受影响，不用重新扫码；聊天记录在手机上，也不受影响。未发送的文字请先保存。'})],'修复'))return;
    try{ if(!await api.nav('repairWa',{tabId:w.tabId,target})) status('没能修复：请确认当前标签页是 WhatsApp 网页。','warn'); }catch{ status('没能修复，请刷新网页后重试。','warn'); }
  }
  else if (id === 'reloadPatch') {
    const target=workspaceNav.targetFor(w.tabId);
    if(!target){status('请先切换到这个窗口，等网页打开后再试。');return;}
    if(!await confirmBox('重新载入补丁？',[el('p',{text:'将刷新「'+nm(w)+'」当前标签页，未发送的文字可能丢失。请先保存输入内容。其他标签页不受影响。'})],'重新载入'))return;
    try{
      if(await api.nav('reloadPatch',{tabId:w.tabId,target}))status('正在刷新当前网页并重新载入补丁…');
      else status('未刷新。请确认当前标签页没有切换，且补丁已启用。');
    }catch{status('网页暂时没有响应，请稍后重试。');}
  }
  else if (id === 'repairInput') await api.repairChatInput(w.tabId);
  else if (id === 'close') confirmClose(w);
  else if (id === 'chromeMode') {
    const ordinary = !w.ordinary;
    const ok = await confirmBox(ordinary ? '用普通 Chrome 打开这个分身？' : '为这个分身启用全套补丁？',
      [el('p', { text: ordinary ? CHROME_MODE_HELP : '下次打开时由指挥舱自动加载翻译补丁，并恢复跨窗口的客户跟进同步和顶栏联动。' })], '切换');
    if (ok && await api.setOrdinaryChrome(w.key, ordinary)) {
      if (ordinary) await setupChromePatch(w.key); else status('下次打开将自动加载全套补丁。', 'ok');
    }
  }
  else if (id === 'setupPatch') await setupChromePatch(w.key);
  else if (id === 'shortcut') await createChromeShortcut(w);
  else if (id === 'release') await releaseWindow(w);
  else if (id === 'reclaim') { status('正在收回「' + nm(w) + '」…'); await api.reclaimWs(w.key); }
  else if (id === 'rename') renameWs(w);
  else if (id === 'note') editNote(w);
  else if (id === 'icon') editIcon(w);
  else if (id === 'up' || id === 'down') moveInSidebar(bucket, w.key, peers[index + (id === 'up' ? -1 : 1)]?.key, id === 'up' ? 'before' : 'after');
  else if (id === 'grp:new') newGroup(w.key);
  else if (id === 'grp:none') api.setGroup(w.key, null);
  else if (id && id.startsWith('grp:')) api.setGroup(w.key, id.slice(4));
  else if (id === 'adsui') { status(`在 AdsPower 里找到编号 ${w.serial || '-'} 的环境，点“编辑”即可改代理和指纹。`); api.adsEditor(); }
  else if (id === 'bitui') { status(`在比特浏览器里找到编号 ${w.seq || '-'} 的环境，点“编辑”即可改代理和指纹。`); api.bitEditor(); }
  else if (id === 'data') { await api.select(w.tabId); api.openDataPage(); }
  else if (id === 'del') confirmDeleteChrome(w);
  else if (id === 'remove') (w.type === 'bit' ? confirmRemoveBit(w) : confirmRemoveAds(w));
}
async function extMenu(x) {
  const id = await ctxMenu([{ id: 'open', icon: I.go, label: '切换到这个窗口' }, { sep: true }, { id: 'back', icon: I.back, label: '放回桌面…', danger: true }]);
  if (id === 'open') api.select(x.id); else if (id === 'back') confirmRelease(x);
}
