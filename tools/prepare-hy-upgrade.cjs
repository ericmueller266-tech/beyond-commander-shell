const fs = require('node:fs');
const path = require('node:path');

// 写明：本地离线翻译只作过渡，想要更好的翻译体验请用 AI 的 API 密钥（用户要求）
// 腾讯混元换成 8 位模型（Q8_0，约 1.9 GB，比 4 位准）：下载说明改成新大小；已装 4 位的点「腾讯混元」可以升级到 8 位（见 Core.C_Engines.cs hyUpgrade）
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-hy-upgrade.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareHyUpgrade(ui) {
  const file = path.join(ui, 'app.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const a = s.indexOf("  if (h.installed) {\n    const ok = await confirmBox('腾讯混元翻译模型', [");
  const b = a < 0 ? -1 : s.indexOf("    return;\n  }\n", a);
  if (!s.includes('bt.hyUpgrade()')) {
    if (a < 0 || b < 0) throw Error('app.js changed shape; update tools/prepare-hy-upgrade.cjs (hyClick installed)');
    s = s.slice(0, a) + `  if (h.installed) {
    const bits = h.bits === 4 ? '4 位（旧版，较不准）' : '8 位';
    const v = await openModal('腾讯混元翻译模型', [
      el('p', { text: h.running ? '运行中。在翻译设置里把通道选成“腾讯混元”就会用它；翻译在这台电脑上完成，不走外网。' : h.starting ? '正在启动（加载模型要几秒到几十秒）。' : (h.error || '已下载，但没在运行。重启指挥舱会自动启动。') }),
      el('p', { text: '模型：Hy-MT2 1.8B · ' + bits + '。保存位置：' + (h.dir || 'LocalHY') + '。' }),
      el('p', { class: 'hint', text: '为了更好的翻译体验，请在翻译设置里填 AI 的 API 密钥、用 AI 翻译。本地离线翻译（腾讯混元）只作过渡使用；觉得翻得不好，就换成 API 用 AI 翻译。' }),
      h.bits === 4 ? el('p', { text: '可以升级到 8 位模型：翻译更准，要下载约 1.9 GB，运行时多占约 0.8 GB 内存，速度稍慢一点。下载期间照常用现在的模型翻译，下完自动换上并删掉旧的。' }) : null,
    ], [btn('删除模型', () => closeModal('remove')), h.bits === 4 ? btn('升级到 8 位', () => closeModal('upgrade'), 'primary') : null, btn('关闭', () => closeModal(null))].filter(Boolean));
    if (v === 'upgrade') await bt.hyUpgrade();
    else if (v === 'remove' && await confirmBox('删除腾讯混元模型？', [el('p', { text: '删除后翻译设置里的“腾讯混元”就用不了了，以后还能再下载。' })], '删除', true)) await bt.hyRemove();
` + s.slice(b);
    fs.writeFileSync(file, s);
  }
  edit(file, [
    ["可选：点一下下载到指挥舱目录（约 1.2 GB）", "可选：点一下下载到指挥舱目录（约 2 GB）。本地离线翻译只作过渡，想翻得更好请用 AI 的 API 密钥"],
    ["运行中：翻译设置里选“腾讯混元”就会用它，不走外网。点一下可以删除", "运行中：翻译设置里选“腾讯混元”就会用它，不走外网。本地离线翻译只作过渡，觉得翻得不好请换 API 用 AI 翻译。点一下查看"],
    ["    h.error ? el('p', { text: '上次没成功：' + h.error }) : null], '下载');",
     "    el('p', { class: 'hint', text: '为了更好的翻译体验，请在翻译设置里填 AI 的 API 密钥、用 AI 翻译。本地离线翻译（腾讯混元）只作过渡使用；觉得翻得不好，就换成 API 用 AI 翻译。' }),\n    h.error ? el('p', { text: '上次没成功：' + h.error }) : null], '下载');"],
    ["el('p', { text: '要下载约 1.2 GB（模型 + 运行程序），保存到指挥舱目录下的 LocalHY 文件夹；运行时大约占 1.5 GB 内存。下载快慢看网络，可以随时取消或删除。' }),",
     "el('p', { text: '要下载约 2 GB（8 位模型 + 运行程序），保存到指挥舱目录下的 LocalHY 文件夹；运行时大约占 2.3 GB 内存。下载快慢看网络，可以随时取消或删除。' }),"],
  ]);
};
