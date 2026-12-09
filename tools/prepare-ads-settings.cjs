const fs = require('node:fs');
const path = require('node:path');

// AdsPower 设置：以前只有 API Key 一个框，填不了本地接口端口。改成和比特浏览器一样：本地接口地址（可以只填端口）+ API Key。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-ads-settings.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareAdsSettings(ui) {
  edit(path.join(ui, 'app.js'), [
    ["el('div', { class: 'setrow' }, el('b', { text: 'AdsPower API Key' }), btn(S?.hasKey ? '修改' : '填写', () => closeModal('key')),\n        el('small', { text: (S?.hasKey ? '已填写。' : '未填写。') + '启用 ADS 无界面服务时必须填写；Key 只在本机保存。' })),",
     "el('div', { class: 'setrow' }, el('b', { text: 'AdsPower' }), btn('接口与 Key', () => closeModal('key')),\n        el('small', { text: '本地接口：' + (S?.adsUrl || S?.adsBase || '自动（127.0.0.1:50325）') + '；API Key ' + (S?.hasKey ? '已填写' : '未填写') + '（启用无界面服务时必须填写，只在本机保存）。' })),"],
    [`async function setKey() {
  const f = el('input', { type: 'password', 'aria-label': 'API Key', spellcheck: 'false' });
  f.addEventListener('keydown', ev => { if (ev.key === 'Enter') closeModal(f.value.trim()); });
  const k = await openModal('AdsPower API Key', [el('label', { class: 'field' }, el('span', { text: 'API Key' }), f),
    el('p', { class: 'hint', text: 'ADS 无界面服务必须填写有效 API Key。留空会同时关闭无界面服务选项；Key 只保存在本机，请勿发到聊天中。' })],
    [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.value.trim()), 'primary')]);
  if (k !== null && k !== undefined) await api.setKey(k);
}`,
`async function setKey() {
  const url = field('本地接口地址', S?.adsUrl || S?.adsBase || '', '默认 127.0.0.1:50325，也可以只填端口');
  const f = el('input', { type: 'password', 'aria-label': 'API Key', spellcheck: 'false', autocomplete: 'off', placeholder: S?.hasKey ? '已填写；不改就留空' : '没开 API Key 就留空' });
  const v = await openModal('AdsPower', [url.node, el('label', { class: 'field' }, el('span', { text: 'API Key' }), f),
    el('p', { class: 'hint', text: '地址以 AdsPower「API」页面里显示的为准，可以只填端口（例如 50325）。ADS 无界面服务必须填写有效 API Key；清除 Key 会同时关闭无界面服务选项。Key 只保存在本机，请勿发到聊天中。' })],
    [btn('取消', () => closeModal(null)), S?.hasKey ? btn('清除 Key', () => closeModal({ url: url.input.value.trim(), key: '' })) : null,
     btn('保存并连接', () => closeModal({ url: url.input.value.trim(), ...(f.value.trim() ? { key: f.value.trim() } : {}) }), 'primary')].filter(Boolean));
  if (!v) return;
  status('正在连接 AdsPower…');
  await api.setAdsConfig(v);
}`],
  ]);
};
