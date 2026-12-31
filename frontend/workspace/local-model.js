// R38：腾讯混元本地翻译模型（可选）。点这个标签：没下载 → 问要不要下载；下载中 → 可以取消；下载好了 → 看状态 / 删除
function hyChip(h) {
  h = h || {};
  const state = h.busy ? (h.step || '准备中') + (h.pct ? ' ' + h.pct + '%' : h.mb ? ' ' + h.mb + ' MB' : '') : h.running ? '' : h.starting ? '启动中' : h.needRuntime ? '缺运行库' : h.installed ? '未启动' : '未下载';
  const tip = h.busy ? '正在下载，点一下可以取消' : h.running ? '运行中：翻译设置里选“腾讯混元”就会用它，不走外网。本地离线翻译只作过渡，觉得翻得不好请换 API 用 AI 翻译。点一下查看' : h.error ? h.error : h.installed ? '已下载。点一下查看' : '可选：点一下下载到指挥舱目录（约 2 GB）。本地离线翻译只作过渡，想翻得更好请用 AI 的 API 密钥';
  const chip = el('button', { type: 'button', class: 'engine engine-btn' + (h.running ? ' ok' : ''), title: '腾讯混元：' + tip, onclick: () => hyClick(h) }, el('i'), el('b', { text: '腾讯混元' }), state ? el('span', { class: h.busy || h.starting ? 'engine-progress' : '', text: state }) : null);
  return chip;
}
async function hyClick(h) {
  if (h.busy) { if (await confirmBox('取消下载腾讯混元？', [el('p', { text: '已经下载的部分会删掉，下次要重新下载。' })], '取消下载', true)) await bt.hyCancel(); return; }
  if (h.installed && h.needRuntime) {   // R61：缺微软运行库
    const ok = await confirmBox('腾讯混元需要微软运行库', [
      el('p', { text: '这台电脑没装微软 VC++ 运行库，腾讯混元的运行程序启动不了（重新下载模型也没用）。' }),
      el('p', { text: '点“安装”会从微软官网下载安装包（约 25 MB）并安装，Windows 会弹一次管理员确认，请点“是”。装好后自动启动腾讯混元。' })], '安装');
    if (ok) await bt.hyInstallRuntime();
    return;
  }
  if (h.installed) {
    const bits = h.bits === 4 ? '4 位（旧版，较不准）' : '8 位';
    const v = await openModal('腾讯混元翻译模型', [
      el('p', { text: h.running ? '运行中。在翻译设置里把通道选成“腾讯混元”就会用它；翻译在这台电脑上完成，不走外网。' : h.starting ? '正在启动（加载模型要几秒到几十秒）。' : (h.error || '已下载，但没在运行。重启指挥舱会自动启动。') }),
      el('p', { text: '模型：Hy-MT2 1.8B · ' + bits + '。保存位置：' + (h.dir || 'LocalHY') + '。' }),
      el('p', { class: 'hint', text: '为了更好的翻译体验，请在翻译设置里填 AI 的 API 密钥、用 AI 翻译。本地离线翻译（腾讯混元）只作过渡使用；觉得翻得不好，就换成 API 用 AI 翻译。' }),
      h.bits === 4 ? el('p', { text: '可以升级到 8 位模型：翻译更准，要下载约 1.9 GB，运行时多占约 0.8 GB 内存，速度稍慢一点。下载期间照常用现在的模型翻译，下完自动换上并删掉旧的。' }) : null,
    ], [btn('删除模型', () => closeModal('remove')), h.bits === 4 ? btn('升级到 8 位', () => closeModal('upgrade'), 'primary') : null, btn('关闭', () => closeModal(null))].filter(Boolean));
    if (v === 'upgrade') await bt.hyUpgrade();
    else if (v === 'remove' && await confirmBox('删除腾讯混元模型？', [el('p', { text: '删除后翻译设置里的“腾讯混元”就用不了了，以后还能再下载。' })], '删除', true)) await bt.hyRemove();
    return;
  }
  const ok = await confirmBox('下载腾讯混元翻译模型？', [
    el('p', { text: '腾讯开源的 Hy-MT2 1.8B 翻译模型，免费，下载后在这台电脑上离线翻译。一个模型支持各语言互译，口语比内置的小引擎自然，但更慢（每句大约 1–3 秒）。' }),
    el('p', { text: '要下载约 2 GB（8 位模型 + 运行程序），保存到指挥舱目录下的 LocalHY 文件夹；运行时大约占 2.3 GB 内存。下载快慢看网络，可以随时取消或删除。' }),
    el('p', { class: 'hint', text: '为了更好的翻译体验，请在翻译设置里填 AI 的 API 密钥、用 AI 翻译。本地离线翻译（腾讯混元）只作过渡使用；觉得翻得不好，就换成 API 用 AI 翻译。' }),
    h.error ? el('p', { text: '上次没成功：' + h.error }) : null], '下载');
  if (ok) await bt.hyInstall();
}
