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
    ['认识首页','左上角的名称带你回到首页。在“待处理”查看未读，已有窗口直接点左侧图标打开。','回到首页',()=>$('btnHome').click()],
    ['添加窗口','点左上角“＋”，选网站图标会自动创建 Chrome 分身并打开网站。已有的 AdsPower 或比特环境可从下方添加。','查看添加选项',addMenu],
    ['使用 Signal','在“＋”中选信号网页端，再选“添加已有”或“新建并扫码”。网页端与桌面端共用本机 Signal 账号。','打开账号管理',()=>$('signalRow').click()],
    ['翻译和发送','开启发送保护后，中文先按回车或设置的快捷键翻译，核对译文后再发送。手动发送外语和表情会在后台核验。','查看翻译设置',settings],
    ['切换工作窗口','右键左侧窗口可查看操作，右键顶部标签可以固定。个性化中开启全局壁纸后，内嵌窗口会透出主界面背景。','去看窗口列表',()=>$('btnHome').click()],
    ['设置与帮助','从设置进入“版本与诊断”检查更新。遇到页面打不开或翻译异常时，记下时间并导出诊断包。','打开设置',settings],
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
    el('p',{class:'nt-intro',text:'从左上角“＋”添加窗口。已有窗口点左侧图标即可打开，不用重复添加。'}),
    noticeCard('diff','翻译和发送保护',null,[
      ['中文先翻译','选好发送语言，按回车翻译中文。快捷键模式下按设置的组合键。一键译发会在翻译完成后直接发送。'],
      ['外语与表情','发送语言是外语时，可以直接输入外语或表情。发送前会核对网页里的消息正文。'],
      ['发送中文原文','需要发送中文时，把当前聊天的发送语言改为“中文”。发完记得切回对方的语言。'],
      ['日语和粤语','核对翻译后的日语或粤语再发送。修改后混入中文，需要重新翻译。'],
      ['未能核验','先检查聊天记录和草稿，避免重复发送。若提示保护未就绪，暂停发送并右键窗口选择“重新载入补丁”。绿色模式不加载翻译补丁。'],
      ['翻译服务','在线翻译会把待译内容发给所选服务。使用自己的 API 密钥时，请查看服务商的计费规则。'],

    ]),
    noticeCard('crm', '客户跟进：换了名字也不会丢', null, [
      ['按号码认人', '客户资料跟着对方的账号走，不跟着显示的名字走。对方改昵称、你改备注名，打开聊天还是同一份跟进记录。'],
      ['当地情况', '填上客户所在城市，就能看到当地时间、天气、地震和灾害预警，以及当地新闻，聊天时心里有数。'],
      ['删错了能找回', '合并或删除的客户资料会先放进回收站，在客户跟进里点“找回记录”就能恢复。'],
    ]),
    noticeCard('finger','选择浏览器环境',null,[
      ['网站直达','点击网站图标会新建独立 Chrome 资料目录并直接打开该网站。需要空白分身时选择“谷歌 Chrome 分身”。'],
      ['网络环境','Chrome 分身使用本机网络，不提供指纹隔离。需要指纹隔离或代理节点时，先在 AdsPower 或比特中配置，再添加对应环境。'],
    ]),
    noticeCard('window', '窗口的几个用法', null, [
      ['消息通知','点击通知打开会话，按住向右滑、右键或点 × 可关闭。连续来消息时提示音会合并。右键侧栏窗口可关闭该窗口的提醒。'],
      ['重复提醒','从指挥舱启动翻译窗口时会请求关闭网页原生通知。已打开的环境请保存草稿，完全退出该环境后从指挥舱重开。'],
      ['释放成独立窗口', '在左侧右键一个浏览器，选“释放成独立窗口”，它会变成桌面上一个普通窗口（不带翻译和发送保护）。再在左侧点它就收回来，客户资料会保留。' + RECLAIM_PROTECTION_HINT],
      ['桌面快捷方式', '右键谷歌分身，选“创建桌面快捷方式”，以后可以直接从桌面打开这个分身。'],
      ['浏览器扩展', '顶部的扩展按钮列出这个浏览器装的扩展，点一下打开；要开关扩展，选“管理扩展程序”。'],
    ]),
    noticeCard('chat','Signal 桌面端与网页端','请先安装并打开一次官方 Signal 桌面端。',[
      ['桌面端通知','若仍有双份提醒，在 Signal 桌面端点头像，进入设置 → 通知，关闭消息通知并取消播放通知音。该设置在单独使用 Signal 时也生效，指挥舱不会代为更改。'],
      ['已有账号','点“＋”选择信号网页端，再点“添加已有”。可选择已管理的账号、本机默认目录或已发现的多开目录。导入正在运行的账号前请保存草稿。'],
      ['新建并扫码','点“新建并扫码”，用手机 Signal 的“已关联设备”扫描二维码。等待连接时不要反复创建。'],
      ['账号管理','点侧栏底部的 Signal 状态查看运行情况。打开信号桌面端时可选择同一个账号。'],
      ['导出记录','桌面端可导出已加载记录或全部可读取记录。导出期间请留在原会话。手机上尚未同步到本机的历史无法导出。'],
    ]),
    noticeCard('window','外观、更新与排障',null,[
      ['个性化','更换指挥舱 Logo 后，工作台和信号网页端会同步。全局壁纸关闭时，信号网页端保留默认背景。'],
      ['检查更新','进入设置中的“版本与诊断”，点“检查更新”。资料备份与恢复在“资料与备份”中。'],
      ['页面打不开','记下出错时间、浏览器环境和错误码，在“版本与诊断”导出诊断包。不要清空浏览器资料。'],
    ]),
    first ? el('p', { class: 'nt-foot', text: '以后可以在“设置 → 帮助 → 使用须知”里再看这份说明。' }) : null);
  const action = await openModal('使用须知', body, first ? [btn('跳过引导', () => closeModal(null)), btn('认识指挥舱', () => closeModal('tour'), 'primary')] : [btn('关闭', () => closeModal(null), 'primary')], true);
  if (first) {
    if (S) S.noticeVersion = NOTICE_VERSION;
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
    if (!S || S.noticeVersion >= NOTICE_VERSION) return;
    if (S.locked || !$('modalRoot').hidden) return setTimeout(tryShow, 1500);
    showNotice(true);
  };
  setTimeout(tryShow, 2600);
}
