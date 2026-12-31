async function newAds() {
  // R49：先选图标（可跳过），再去 AdsPower 里建；建好保存、自动加进来时用这个图标
  const pick = iconPicker('ads');
  const r = await openModal('新建 ADS 环境', [el('p', { text: '接下来会打开 AdsPower 的新建页面，在那里填代理、指纹并保存；保存后环境会自动加进左侧列表。' }), pick.node],
    [btn('取消', () => closeModal(null)), btn('去 AdsPower 新建', () => closeModal({ icon: pick.get() }), 'primary')]);
  if (!r) return;
  pendingAdsIcon = r.icon ? { icon: r.icon, at: Date.now(), before: new Set((currentWorkspace()?.workspaces || []).filter(w => w.type === 'ads').map(w => w.key)) } : null;
  status('正在打开 AdsPower…');
  await api.adsEditor(true);
}
// R67 C#：“添加已有环境”一个都没得选时照实说：没连上 / 读列表出错 / 客户端里一个环境都没有 / 真的都加进来了
function emptyEnvText(kind) {
  const e = currentWorkspace()?.engines || {}, ads = kind === 'ads', app = ads ? 'AdsPower' : '比特浏览器';
  const all = (ads ? currentWorkspace()?.adsAll : currentWorkspace()?.bitAll) || [], err = ads ? e.adsListError : e.bitListError;
  if (!(ads ? e.ads : e.bit)) return `还没连上${app}，读不到里面的环境。请先打开${app}并登录（本地 API 要开着），再点一次。`;
  if (err) return `读取${app}的环境列表失败：${err}`;
  if (!all.length) return `${app}里还没有环境（读到 0 个）。要新建环境，先在${app}里建好，再回来添加。`;
  return `${app}里的环境都已经加进来了。要新建环境，先在${app}里建好，再回来添加。`;
}
async function addAds() {
  await api.reloadAds();
  const fresh = await api.state(); if (fresh) render(fresh);
  const avail = currentWorkspace().adsAll.filter(a => !a.added);
  const search = el('input', { type: 'search', placeholder: '搜索名称或编号', 'aria-label': '搜索环境', spellcheck: 'false' });
  const box = el('div', { class: 'pick', 'aria-label': '已有环境' });
  const picked = new Set();
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = avail.filter(a => matches(q, a.name, a.serial, a.group));
    box.replaceChildren(...(items.length ? items.map(a => {
      const cb = el('input', { type: 'checkbox', value: a.id, checked: picked.has(a.id) });
      cb.addEventListener('change', () => { cb.checked ? picked.add(a.id) : picked.delete(a.id); addBtn.textContent = picked.size ? `加入列表（${picked.size}）` : '加入列表'; });
      return el('label', {}, cb, el('span', { text: a.name || '环境 ' + a.serial }), el('span', { class: 'sub', text: '编号 ' + a.serial + (a.group ? '，' + a.group : '') }));
    }) : [el('p', { class: 'pick-empty', text: '没有匹配的环境。' })]));
  };
  const addBtn = btn('加入列表', () => { if (picked.size) closeModal({ ids: [...picked] }); else status('先勾选要加入的环境。', 'warn'); }, 'primary');
  search.addEventListener('input', draw); draw();
  const pick = iconPicker('ads');
  const r = await openModal('添加已有 ADS 环境', [
    el('p', { text: avail.length ? '勾选要加进左侧列表的环境（可多选）。要新建环境，先在 AdsPower 里建好，再回来添加。' : emptyEnvText('ads') }),
    avail.length ? el('label', { class: 'field' }, search) : null, avail.length ? box : null, avail.length ? pick.node : null,
  ], [btn('取消', () => closeModal(null)), avail.length ? addBtn : null], true);
  if (!r) return;
  if (r.ids?.length) { await applyIcon(r.ids.map(id => 'ads:' + id), pick.get()); await api.addAds(avail.filter(a => r.ids.includes(a.id)).map(a => ({ id: a.id, name: a.name, serial: a.serial }))); status(`已加入 ${r.ids.length} 个环境，点左侧的环境就能打开。`, 'ok'); }
}

// ---------- 比特浏览器：新建 / 添加已有 / 从列表移除
async function newBit() {
  const n = field('环境名称', '', '比如：美国客户-01'), remark = field('备注（可选）', '', '方便自己辨认');
  const type = el('select', { 'aria-label': '代理类型' }, ...[['noproxy', '不使用代理'], ['http', 'HTTP'], ['https', 'HTTPS'], ['socks5', 'SOCKS5'], ['ssh', 'SSH']].map(([v, t]) => el('option', { value: v, text: t })));
  const host = field('代理地址', '', '比如：1.2.3.4'), port = field('端口', '', '比如：1080'), user = field('代理账号（可选）'), pass = el('input', { type: 'password', 'aria-label': '代理密码（可选）', autocomplete: 'off' });
  const proxyBox = el('div', { class: 'bit-proxy', hidden: true }, host.node, port.node, user.node, el('label', { class: 'field' }, el('span', { text: '代理密码（可选）' }), pass));
  type.addEventListener('change', () => { proxyBox.hidden = type.value === 'noproxy'; });
  const err = el('div', { class: 'err' });
  const ok = () => {
    const name = n.input.value.trim();
    if (!name) { err.textContent = '请填写环境名称'; n.input.focus(); return; }
    if (name.length > 60) { err.textContent = '名称太长了'; n.input.focus(); return; }
    let proxy = null;
    if (type.value !== 'noproxy') {
      const h = host.input.value.trim(), pt = port.input.value.trim();
      if (!h) { err.textContent = '请填写代理地址'; host.input.focus(); return; }
      if (!/^\d{1,5}$/.test(pt) || +pt < 1 || +pt > 65535) { err.textContent = '端口要是 1–65535 的数字'; port.input.focus(); return; }
      proxy = { type: type.value, host: h, port: pt, user: user.input.value.trim(), pass: pass.value };
    }
    closeModal({ name, remark: remark.input.value.trim(), proxy });
  };
  for (const f of [n, remark, host, port, user]) f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) ok(); });
  const pick = iconPicker('bit');
  const r = await openModal('新建比特环境', [n.node, remark.node, pick.node, el('label', { class: 'field' }, el('span', { text: '代理' }), type), proxyBox,
    el('p', { class: 'hint', text: '指纹由比特浏览器按默认随机生成；更细的指纹、代理设置，建好后右键环境 →“在比特浏览器里改代理、指纹”。' }), err],
    [btn('取消', () => closeModal(null)), btn('新建并打开', ok, 'primary')]);
  if (!r) return;
  status('正在比特浏览器里新建环境…');
  const res = await api.createBit(r);
  if (res?.id) { await applyIcon(['bit:' + res.id], pick.get()); status(`已新建「${r.name}」，正在打开…`, 'ok'); }
}
async function addBit() {
  status('正在读取比特浏览器里的环境…');
  await api.reloadBit();
  const fresh = await api.state(); if (fresh) render(fresh);
  if (!currentWorkspace()?.engines?.bit) return status('比特浏览器还没连上：请打开并登录比特浏览器，确认“本地 API”已开启（设置里可以改接口地址和 Key）。', 'warn');
  const avail = (currentWorkspace().bitAll || []).filter(b => !b.added);
  const search = el('input', { type: 'search', placeholder: '搜索名称、编号或备注', 'aria-label': '搜索环境', spellcheck: 'false' });
  const box = el('div', { class: 'pick', 'aria-label': '已有环境' });
  const picked = new Set();
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = avail.filter(b => matches(q, b.name, b.seq, b.remark, b.group));
    box.replaceChildren(...(items.length ? items.slice(0, 300).map(b => {
      const cb = el('input', { type: 'checkbox', value: b.id, checked: picked.has(b.id) });
      cb.addEventListener('change', () => { cb.checked ? picked.add(b.id) : picked.delete(b.id); addBtn.textContent = picked.size ? `加入列表（${picked.size}）` : '加入列表'; });
      return el('label', {}, cb, el('span', { text: b.name || '比特环境 ' + b.seq }), el('span', { class: 'sub', text: '编号 ' + (b.seq || '-') + (b.group ? '，' + b.group : '') + (b.remark ? '，' + b.remark : '') }));
    }) : [el('p', { class: 'pick-empty', text: '没有匹配的环境。' })]));
  };
  const addBtn = btn('加入列表', () => { if (picked.size) closeModal({ ids: [...picked] }); else status('先勾选要加入的环境。', 'warn'); }, 'primary');
  search.addEventListener('input', draw); draw();
  const pick = iconPicker('bit');
  const r = await openModal('添加已有比特环境', [
    el('p', { text: avail.length ? '勾选要加进左侧列表的环境（可多选）。要新建环境，先在比特浏览器里建好，再回来添加。' : emptyEnvText('bit') }),
    avail.length ? el('label', { class: 'field' }, search) : null, avail.length ? box : null, avail.length ? pick.node : null,
  ], [btn('取消', () => closeModal(null)), avail.length ? addBtn : null], true);
  if (!r?.ids?.length) return;
  await applyIcon(r.ids.map(id => 'bit:' + id), pick.get());
  await api.addBit(avail.filter(b => r.ids.includes(b.id)).map(b => ({ id: b.id, name: b.name, seq: b.seq, remark: b.remark })));
  status(`已加入 ${r.ids.length} 个比特环境，点左侧的环境就能打开。`, 'ok');
}
async function confirmRemoveBit(w) {
  const ok = await confirmBox('确认从列表移除吗？', [el('p', { text: `把「${nm(w)}」从指挥舱的列表里移除。` }),
    el('p', { text: '只是不在这里显示，比特浏览器里的环境和数据不会被删除。想加回来：添加窗口 → 添加已有比特环境。' }),
    w.state === 'open' ? el('p', { text: '它现在开着，会先关闭。' }) : null], '移除');
  if (ok) await api.removeBit(w.bitId);
}
function clientEntry(text,launch){
  const button=btn(text,async()=>{
    if(button.disabled)return;
    button.disabled=true;
    try{await launch()}catch{status('打开失败，请检查客户端是否正在运行。')}finally{button.disabled=false}
  });
  const row=el('span',{},el('span',{text:text.slice(2).trim()}),button);
  row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap';
  return row;
}
async function bitSettings() {
  const url = field('本地接口地址', currentWorkspace()?.bitUrl || '', '默认 127.0.0.1:54345');
  const key = el('input', { type: 'password', 'aria-label': 'API Key', spellcheck: 'false', autocomplete: 'off', placeholder: currentWorkspace()?.hasBitKey ? '已填写；不改就留空' : '没开 API Key 就留空' });
  const v = await openModal(clientEntry('打开比特浏览器',()=>api.bitEditor()), [url.node, el('label', { class: 'field' }, el('span', { text: 'API Key（可选）' }), key),
    el('p', { class: 'hint', text: '以比特浏览器“设置 → 本地 API”里显示的地址为准；没开 API Key 就不用填。Key 只保存在本机，请勿发到聊天中。' })],
    [btn('取消', () => closeModal(null)), currentWorkspace()?.hasBitKey ? btn('清除 Key', () => closeModal({ url: url.input.value.trim(), key: '' })) : null, btn('保存并连接', () => closeModal({ url: url.input.value.trim(), ...(key.value.trim() ? { key: key.value.trim() } : {}) }), 'primary')].filter(Boolean));
  if (!v) return;
  status('正在连接比特浏览器…');
  await api.setBitConfig(v);
}
