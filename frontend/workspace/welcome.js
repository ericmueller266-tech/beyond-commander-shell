// ---------- 使用须知：新用户第一次打开时弹一次；以后在“设置 → 帮助 → 使用须知”里随时再看
// 已看过的用户可以从帮助重开，无需在升级后强制弹出。
const NOTICE_VERSION = 2;
const NOTICE_ICONS = {
  diff: ['M12 3.5l2.3 6.2 6.2 2.3-6.2 2.3-2.3 6.2-2.3-6.2-6.2-2.3 6.2-2.3z'],
  finger: ['M6.8 6.2A7.5 7.5 0 0 1 19.5 11.5v1.2', 'M4.6 9.4A7.5 7.5 0 0 1 5.4 7.8', 'M4.5 12.8v-1.3', 'M8.2 20.2a11 11 0 0 1-.9-4.4v-3.9a4.7 4.7 0 0 1 9.4 0v1', 'M12 11.8v4a7.6 7.6 0 0 0 2.3 5.3', 'M16.7 16.8a10.6 10.6 0 0 0 .5 3.2'],
  crm: ['M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M5 20a7 7 0 0 1 14 0'],
  window: ['M4.5 6.5A1.5 1.5 0 0 1 6 5h12a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 18 19H6a1.5 1.5 0 0 1-1.5-1.5z', 'M4.5 9h15', 'M13 13.5h4v3'],
  chat: ['M5.5 5h13A1.5 1.5 0 0 1 20 6.5v8.5a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5v-3.5h0A1.5 1.5 0 0 1 4 15V6.5A1.5 1.5 0 0 1 5.5 5z', 'M8.5 10.5h7', 'M8.5 13h4.5'],
};
function noticeCard(icon, title, lead, points) {
  return el('section', { class: 'nt-card' },
    el('div', { class: 'nt-head' }, el('span', { class: 'nt-ico' }, svg(...NOTICE_ICONS[icon])), el('h4', { text: title })),
    lead ? el('p', { class: 'nt-lead', text: lead }) : null,
    el('ul', { class: 'nt-list' }, ...points.map(([b, t]) => el('li', {}, el('b', { text: b }), el('span', { text: t })))));
}
async function commanderTour() {
  const steps = [
    ['认识首页','点左上角的名称回到首页，在“待处理”查看未读消息。已有窗口点左侧图标就能切换，不用重复添加。','回到首页',()=>$('btnHome').click()],
    ['添加窗口','点左上角“＋”。选网站图标会新建 Chrome 分身。要用已有的 AdsPower 或比特环境，请从对应的浏览器列表添加。','查看添加选项',addMenu],
    ['使用 Signal','不用 Signal 可以跳过这一步。使用信号网页端时，先安装并打开官方桌面端，再从“＋”选择“信号网页端”。关联后请让对应的桌面端保持运行。','打开账号管理',signalSettings],
    ['发第一条消息','先核对收件人和右侧的发送语言。以英语为例，默认模式下，中文按一次回车翻译，核对后再按回车发送。纯英文或表情按一次就可能发出。Shift + Enter 换行。','查看翻译设置',()=>settings({section:'translate'})],
    ['保护草稿','看不到安全框或提示保护未就绪时，先别发送。绿色模式下没有发送保护。刷新、切换模式或重新载入补丁前，先另存重要草稿。','查看使用须知',()=>showNotice(false)],
    ['找到下载的文件','点浏览器顶栏的“下载列表”查看进度，点已完成的文件定位到所在文件夹。要更改保存位置，打开“设置 → 资料与备份”。','查看文件保存位置',()=>settings({section:'data'})],
    ['更新与求助','在“设置 → 版本与诊断”检查更新或导出诊断包。需要重看引导时，打开“设置 → 帮助 → 开始引导”。','查看版本与诊断',()=>settings({section:'update'})],
  ];
  let index = 0;
  while (index < steps.length) {
    const [title, instruction, label, visit] = steps[index];
    const result = await openModal('指挥舱使用引导 · '+(index+1)+' / '+steps.length, [
      el('h4', { text: title }),
      el('p', { text: instruction }),
      btn(label, () => closeModal('visit')),
    ], [
      btn('退出引导', () => closeModal(null)),
      index > 0 && btn('上一步', () => closeModal('back')),
      btn(index === steps.length - 1 ? '完成' : '下一步', () => closeModal('next'), 'primary'),
    ]);
    if (result === 'visit') return visit();
    if (result === 'next') index++;
    else if (result === 'back') index--;
    else return;
  }
}

async function showNotice(first = false) {
  const body = el('div', { class: 'notice' },
    el('p',{class:'nt-intro',text:'点左上角“＋”添加窗口，登录后打开会话。发送前先核对收件人、右侧的发送语言和发送模式。'}),
    noticeCard('diff','翻译和发送保护','以下以发送语言为英语的普通安全框为例。',[
      ['默认模式','输入中文后按 Enter 翻译，核对译文后再按 Enter 或点发送。Shift + Enter 换行。纯外语或表情核验通过后，按一次 Enter 就会发送。'],
      ['其他模式','“回车翻译并直接发送”会在译文核验通过后自动发送。“发送前再确认一次”会多一步确认。快捷键模式请先用设置的快捷键翻译中文。'],
      ['附件和引用','发送前核对当前会话、引用和附件。配文单独检查，图片里的文字不会自动翻译或拦截。'],
      ['发送中文原文','需要发送中文时，把当前聊天的发送语言改为“中文”。发完记得切回对方的语言。'],
      ['日语和粤语','核对翻译后的日语或粤语再发送。修改后混入中文，需要重新翻译。'],
      ['未能核验','先查看聊天记录，避免重复发送。看不到安全框或提示保护未就绪时，先暂停发送。另存草稿后，可右键左侧窗口选择“重新载入补丁”。绿色模式下没有翻译和发送保护。'],
      ['谷歌小窗','点侧栏“谷歌”打开官网小窗，手动输入要翻译的内容。各窗口共用同一小窗，切换账号后请留意上次的内容。'],
      ['翻译服务','在线翻译会把待译内容发给所选服务。使用自己的 API 密钥时，请查看服务商的计费规则。'],

    ]),
    noticeCard('crm', '客户跟进与备份', null, [
      ['先核对联系人', '在支持的会话中点“客户”，核对联系人后填写备注和跟进记录。可按关键词或日期筛选。'],
      ['资料备份', '进入“设置 → 资料与备份”点“立即备份”。恢复前先保存草稿，恢复完成后会重启指挥舱。'],
      ['删错了能找回', '合并或删除的客户资料会先放进回收站，在客户跟进里点“找回记录”就能恢复。'],
    ]),
    noticeCard('finger','选择浏览器环境',null,[
      ['网站直达','点击网站图标会新建独立 Chrome 资料目录并直接打开该网站。需要空白分身时选择“谷歌 Chrome 分身”。'],
      ['网络环境','Chrome 分身使用本机网络，不提供指纹隔离。需要指纹隔离或代理节点时，先在 AdsPower 或比特中配置，再添加对应环境。'],
    ]),
    noticeCard('window', '窗口与下载', null, [
      ['下载列表','点浏览器顶栏的下载按钮查看当前环境的最近下载。点已完成的文件可打开文件位置。保存目录在“设置 → 资料与备份 → 文件保存位置”中修改。'],
      ['消息通知','点击通知打开会话，按住向右滑、右键或点 × 可关闭。连续来消息时提示音会合并。右键侧栏窗口可关闭该窗口的提醒。'],
      ['重复提醒','从指挥舱启动翻译窗口时会请求关闭网页原生通知。已打开的环境请保存草稿，完全退出该环境后从指挥舱重开。'],
      ['释放成独立窗口', '在左侧右键一个浏览器，选“释放成独立窗口”，它会变成桌面上一个普通窗口（不带翻译和发送保护）。再在左侧点它就收回来，客户资料会保留。' + RECLAIM_PROTECTION_HINT],
      ['桌面快捷方式', '右键谷歌分身，选“创建桌面快捷方式”，以后可以直接从桌面打开这个分身。'],
      ['浏览器扩展', '顶部的扩展按钮列出这个浏览器装的扩展，点一下打开；要开关扩展，选“管理扩展程序”。'],
    ]),
    noticeCard('chat','Signal 桌面端与网页端','使用信号网页端时，请保持对应账号的官方桌面端运行。网页端使用自己的消息输入区。',[
      ['桌面端通知','若仍有双份提醒，在 Signal 桌面端点头像，进入设置 → 通知，关闭消息通知并取消播放通知音。该设置在单独使用 Signal 时也生效，指挥舱不会代为更改。'],
      ['已有账号','点“＋”选择信号网页端，再点“添加已有”。可选择已管理的账号、本机默认目录或已发现的多开目录。导入正在运行的账号前请保存草稿。'],
      ['新建并扫码','点“新建并扫码”，用手机 Signal 的“已关联设备”扫描二维码。等待连接时不要反复创建。'],
      ['账号管理','点侧栏底部的 Signal 状态查看运行情况。打开信号桌面端时可选择同一个账号。'],
      ['导出记录','桌面端可导出已加载记录或全部可读取记录。导出期间请留在原会话。手机上尚未同步到本机的历史无法导出。'],
    ]),
    noticeCard('window','外观、更新与排障',null,[
      ['个性化','更换指挥舱 Logo 后，工作台和信号网页端会同步。全局壁纸关闭时，信号网页端保留默认背景。'],
      ['检查更新','进入设置中的“版本与诊断”，点“检查更新”。下载失败时，可点“浏览器下载”或“复制链接”获取最新版安装包。资料备份与恢复在“资料与备份”中。'],
      ['页面打不开','记下出错时间、浏览器环境和错误码，在“版本与诊断”导出诊断包。不要清空浏览器资料。'],
    ]),
    first ? el('p', { class: 'nt-foot', text: '以后可在“设置 → 帮助”中查看使用须知或重新开始引导。' }) : null);
  const action = await openModal('使用须知', body, first ? [btn('跳过引导', () => closeModal(null)), btn('认识指挥舱', () => closeModal('tour'), 'primary')] : [btn('关闭', () => closeModal(null), 'primary')], true);
  if (first) {
    workspaceState.noticeSeen(NOTICE_VERSION);
    try { await api.noticeSeen?.(NOTICE_VERSION); } catch {}
    if (action === 'tour') await commanderTour();
  }
}
// 第一次打开：启动动画放完、没有别的弹窗、没锁着的时候再弹
let noticeQueued = false;
function maybeNotice(s) {
  if (noticeQueued || !s || typeof s.noticeVersion !== 'number' || s.noticeVersion >= NOTICE_VERSION) return;
  noticeQueued = true;
  const tryShow = () => {
    if (!currentWorkspace() || currentWorkspace().noticeVersion >= NOTICE_VERSION) return;
    if (currentWorkspace().locked || !$('modalRoot').hidden) return setTimeout(tryShow, 1500);
    showNotice(true);
  };
  setTimeout(tryShow, 2600);
}
