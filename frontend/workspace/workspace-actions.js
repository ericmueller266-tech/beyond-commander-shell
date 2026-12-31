// ---------- 行内操作（都先二次确认）
async function renameWs(w) {
  const f = field('名称', nm(w), w.type === 'chrome' ? `只改指挥舱里显示的名字，分身文件夹（${w.name}）不变。留空恢复原名。` : '留空恢复原名。');
  const sync = el('input', { type: 'checkbox', checked: true, 'aria-label': '同时改 AdsPower 里的名字' });
  const syncRow = w.type === 'ads' ? el('label', { class: 'check-row' }, sync, el('span', { text: '同时改 AdsPower 里的环境名称' })) : null;
  f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) closeModal(f.input.value.trim()); });
  const v = await openModal(`重命名「${nm(w)}」`, [f.node, syncRow].filter(Boolean), [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value.trim()), 'primary')]);
  if (v === null || v === undefined) return;
  await api.rename(w.key, v, w.type === 'ads' && sync.checked && !!v);
}
async function editNote(w) {
  const f = field(`「${nm(w)}」的备注`, w.note || '', '留空就是清除备注');
  f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) closeModal(f.input.value.trim()); });
  const v = await openModal('编辑备注', [f.node], [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value.trim()), 'primary')]);
  if (v !== null && v !== undefined) await api.setNote(w.key, v);
}
async function confirmClose(w) {
  const ok = await confirmBox('确认关闭吗？', [el('p', { text: `关闭「${nm(w)}」的窗口。` }), el('p', { text: ['chrome', 'signal'].includes(w.type) ? '登录状态和资料会保存好，下次点它会重新打开。' : w.type === 'bit' ? '环境会通过比特浏览器正常关闭，下次点它会重新打开。' : '环境会通过 AdsPower 正常关闭，下次点它会重新打开。' })], '关闭');
  if (ok) await api.closeWs(w.key);
}
const RECLAIM_PROTECTION_HINT = '收回后若仍处于绿色模式，中文发送保护仍然关闭。请关闭绿色模式，等发送保护就绪后再发送。';
async function releaseWindow(w) {
  const go = await openModal('释放成独立窗口', [
    el('p', { text: '「' + nm(w) + '」会从指挥舱里拿出来，变成桌面上一个普通的浏览器窗口，登录状态都在。' }),
    el('p', { text: '独立窗口里没有翻译、中文发送保护和客户跟进。点击左侧窗口或右键选「收回指挥舱」，会先关闭独立窗口再收回，客户资料会保留。' }),
    el('p', { text: RECLAIM_PROTECTION_HINT }),
  ], [btn('取消', () => closeModal(false)), btn('释放', () => closeModal(true), 'primary')]);
  if (!go) return;
  status('正在释放「' + nm(w) + '」…');
  try { await api.releaseWs(w.key); } catch {}
}
async function createChromeShortcut(w) {
  let r = null;
  try { r = await api.chromeShortcut(w.name); } catch {}
  if (!r || !r.ok) { status((r && r.error) || '没能创建快捷方式。', 'warn'); return; }
  await openModal('已创建桌面快捷方式', [
    el('p', { text: '桌面上的「' + r.file.replace(/\.lnk$/i, '') + '」会直接用 Chrome 打开这个分身，登录状态都在。' }),
    el('p', { text: '卸载指挥舱时选择保留资料，这个快捷方式照样能用。从快捷方式打开时没有指挥舱的翻译和客户跟进。' }),
    r.open ? el('p', { class: 'warnbox', text: '这个分身现在正在指挥舱里打开着。同一个分身同时只能开一份：要用快捷方式时，先在指挥舱里关掉它。' }) : null,
  ].filter(Boolean), [btn('知道了', () => closeModal(true), 'primary')]);
}
async function confirmDeleteChrome(w) {
  const root = currentWorkspace().profilesRoot;
  const ok = await confirmBox('确认删除这个分身吗？', [el('p', { text: `删除谷歌 Chrome 分身「${nm(w)}」。` }),
    el('p', { class: 'warnbox', text: `将永久删除，无法恢复：文件夹 ${root}\\${w.name}，以及它的登录状态、翻译设置、API Key 和客户资料。` }),
    w.state === 'open' ? el('p', { text: '它现在开着，会先关闭再删除。' }) : null], '删除', true);
  if (ok) await api.deleteChrome(w.name, root);
}
async function confirmRemoveAds(w) {
  const ok = await confirmBox('确认从列表移除吗？', [el('p', { text: `把「${nm(w)}」从指挥舱的列表里移除。` }),
    el('p', { text: '只是不在这里显示，AdsPower 里的环境和数据不会被删除。想加回来：添加窗口 → AdsPower 环境。' }),
    w.state === 'open' ? el('p', { text: '它现在开着，会先关闭。' }) : null], '移除');
  if (ok) await api.removeAds(w.userId);
}
async function confirmRelease(x) {
  const ok = await confirmBox('确认放回桌面吗？', [el('p', { text: `把「${x.name}」从指挥舱里拿出来，放回桌面。窗口不会被关闭。` })], '放回桌面');
  if (ok) await api.closeTab(x.id);
}
async function askQuit() {
  // 锁着时（任务栏上关窗口、Alt+F4）：和锁屏右上角的 × 一样，连着两次才退出；不弹看不见的确认框
  if (currentWorkspace()?.locked) { $('lockClose').onclick(); return; }
  const saved = store.get('cmd:closeAction', 'ask');
  if (saved === 'quit') { await api.quit(); return; }
  if (saved === 'tray' && await api.win('tray')) return;
  const remember = el('input', { type: 'checkbox' });
  const action = await openModal('关闭' + $('commanderName').textContent, [
    el('p', { text: '收进托盘后，当前工作区继续运行。点击右下角的指挥舱图标可恢复窗口。' }),
    el('p', { text: '选择退出会关闭已打开的分身和环境，并释放收进来的外部窗口。' }),
    el('label', {}, remember, ' 记住此选择')
  ], [btn('取消', () => closeModal(null)),
      btn('退出指挥舱', () => closeModal('quit')),
      btn('收进托盘', async () => { if (await api.win('tray')) closeModal('tray'); }, 'primary')]);
  if (action !== 'quit' && action !== 'tray') return;
  store.set('cmd:closeAction', remember.checked ? action : 'ask');
  if (action === 'quit') await api.quit();
}

// ---------- 工具
async function capture() {
  if (!currentWorkspace()?.embedding) return status('当前环境不支持窗口嵌入。', 'warn');
  const list = await api.captureList() || [];
  if (!list.length) return status('桌面上没有正在独立运行的 Chrome / AdsPower 浏览器窗口。', 'warn');
  const box = el('div', { class: 'pick' }, list.map(w => el('label', {}, el('input', { type: 'checkbox', value: String(w.hwnd) }), el('span', { text: w.title }),
    el('span', { class: 'sub', text: w.proc === 'chrome.exe' ? 'Chrome' : 'AdsPower 浏览器' }))));
  const v = await openModal('收进外部窗口', [el('p', { text: '勾选要收进指挥舱的窗口。放回桌面时原样还给你，不会被关闭。' }), box],
    [btn('取消', () => closeModal(null)), btn('收进来', () => closeModal([...box.querySelectorAll('input:checked')].map(i => list.find(w => String(w.hwnd) === i.value))), 'primary')]);
  if (v?.length) await api.capture(v);
}
