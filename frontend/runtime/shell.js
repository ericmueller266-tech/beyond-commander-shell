// 指挥舱自己的页面（工作台、翻译数据页）：页面脚本在网页环境里，没有扩展接口。
// 网页环境里的小转接（bundle-main.js）用 DOM 事件把调用传过来，这里代为执行。只在这个地址上启用。
if (location.origin === PAGE_HOST && TOP) {
  document.addEventListener('bt-page-call', async e => {
    let req; try { req = JSON.parse(e.detail); } catch { return; }
    let ok = true, value;
    try {
      const a = req.args || [];
      if (req.api === 'storage.get') value = await local.get(a[0] == null ? null : a[0]);
      else if (req.api === 'storage.set') value = await local.set(a[0] || {});
      else if (req.api === 'storage.remove') value = await local.remove(a[0]);
      else if (req.api === 'sendMessage') value = await sendMessage(a[0]);
      else throw new Error('不支持的调用');
    } catch (err) { ok = false; value = String(err && err.message || err); }
    document.dispatchEvent(new CustomEvent('bt-page-reply', { detail: JSON.stringify({ id: req.id, ok, value: value === undefined ? null : value }) }));
  });
  onChanged.addListener((changes, area) => document.dispatchEvent(new CustomEvent('bt-page-storage', { detail: JSON.stringify({ changes, area }) })));
}

// 指挥舱推过来的事件：同一个浏览器环境里任何网页改了存储，所有网页都会收到
globalThis.__btEvent = (type, data) => {
// #target web desktop
  if (type === 'storage') return fire(data || {}, 'local');
// #endtarget
// #target compat
  if (type === 'storage') fire(data || {}, 'local');
// #endtarget
};
