function validLink(row) {
  if (typeof row?.name !== 'string' || !row.name.trim() || typeof row.url !== 'string') return false;
  try { return /^https?:$/.test(new URL(row.url).protocol); } catch { return false; }
}
async function load() {
  const counts = await store.get('bt:home:uses', {});
  if (counts && typeof counts === 'object' && !Array.isArray(counts)) uses = counts;
  // Keep readable shortcuts available without overwriting records that could not be loaded.
  const saved = await store.get(LINKS_KEY, [], null);
  links = Array.isArray(saved) ? saved.filter(validLink) : [];
  if (Array.isArray(saved) && links.length === saved.length) $('addLink').disabled = false;
  else {
    linkStatus.textContent = '快捷入口未能完整读取，已暂停编辑。请重新加载工作台后再试。';
    linkStatus.hidden = false;
  }
  const label = await store.get('bt:workspace:label', '');
  if (label) $('label').textContent = label;
  render();
}
async function saveLinks(next) {
  if ($('addLink').disabled || savingLinks) return false;
  savingLinks = true;
  adder.inert = true;
  const save = async () => {
    const latest = await store.get(LINKS_KEY, [], null);
    if (!Array.isArray(latest) || !latest.every(validLink)) throw Error();
    // 列表没有稳定的记录编号。旧页面不能代替用户决定要删除新版里的哪一条。
    if (JSON.stringify(latest) !== JSON.stringify(links)) {
      links = latest;
      render();
      linkStatus.textContent = '其他页面已更新快捷入口，请核对最新列表后重试。';
      linkStatus.hidden = false;
      return false;
    }
    if (!await store.set(LINKS_KEY, next)) throw Error();
    linkStatus.hidden = true;
    links = next;
    render();
    return true;
  };
  try {
    // 同一浏览器中的页面共用锁。旧内核仍在写入前重读。
    return await (navigator.locks?.request ? navigator.locks.request(LINKS_KEY, save) : save());
  } catch {
    linkStatus.textContent = '快捷入口保存失败，请检查存储和可用空间后重试。';
    linkStatus.hidden = false;
    return false;
  } finally {
    savingLinks = false;
    adder.inert = false;
  }
}
const bump = id => { uses[id] = (uses[id] || 0) + 1; store.set('bt:home:uses', uses); };
const q = () => $('q').value.trim().toLowerCase();
const hit = (...s) => !q() || s.join(' ').toLowerCase().includes(q());
