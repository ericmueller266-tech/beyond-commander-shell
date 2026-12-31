let themeRequestSerial=0;
async function requestTheme(theme) {
  const serial=++themeRequestSerial;
  $('btnTheme').disabled=true;
  let result;
  try { result=await api.setTheme(theme); }
  catch { if(serial===themeRequestSerial)status('主题同步未完成，请重试或导出主题诊断。','warn');return; }
  finally { if(serial===themeRequestSerial)$('btnTheme').disabled=false; }
  if(serial!==themeRequestSerial||result?.superseded)return;
  if(!result?.ok)return status('主题设置未确认保存，请检查程序状态。','warn');
  if(result.failures){
    const failed=result.details?.find(r=>!r.verified&&r.code!=='superseded');
    const reasons={'no-connection':'调试连接不可用','no-window-context':'设置页缺少浏览器窗口上下文','theme-api-unavailable':'原生主题接口不可用','theme-service-unconfirmed':'浏览器未确认主题更改','theme-service-disconnected':'主题服务连接中断','policy-controlled':'主题受浏览器策略控制','settings-unavailable':'外观设置页不可用','settings-not-ready':'外观设置页未就绪','protocol-unavailable':'浏览器调试请求失败','runtime-error':'主题接口执行失败','theme-timeout':'主题同步超时'};
    return status((failed?.browser||'浏览器')+' 顶栏未确认：'+(reasons[failed?.code]||'主题更改未确认')+'。可在设置中导出主题诊断。','warn');
  }
  if(result.paintConfirmed===false||result.captionConfirmed===false||result.pageFailures)return status('主题已保存，部分界面绘制未确认；可在设置中导出主题诊断。','warn');
  status(result.scheme==='dark'?'已切换为深色。':'已切换为浅色。','ok');
}
// 设置里的“锁屏”一节
function lockSection() {
  const L = currentWorkspace()?.lock || { on: false, autoMinutes: 10, onSystemLock: true };
  const auto = el('div', { class: 'seg', role: 'group', 'aria-label': '离开多久自动锁上' }, ...[[0, '不自动'], [5, '5 分钟'], [10, '10 分钟'], [30, '30 分钟'], [60, '1 小时']].map(([m, t]) =>
    el('button', { 'aria-pressed': String(L.on && L.autoMinutes === m), disabled: !L.on, text: t, onclick: async ev => {
      const selected = ev.currentTarget;
      const saved = await api.setLockAuto(m);
      if (saved?.autoMinutes === m) for (const b of auto.children) b.setAttribute('aria-pressed', String(b === selected));
    } })));
  const sys = el('input', { type: 'checkbox', checked: L.on && L.onSystemLock, disabled: !L.on, 'aria-label': '电脑锁屏或睡眠时一起锁上' });
  sys.addEventListener('change', async () => {
    const desired = sys.checked;
    sys.disabled = true;
    try { const saved = await api.setLockOnSystem(desired); sys.checked = saved ? saved.onSystemLock : !desired; }
    catch { sys.checked = !desired; status('锁屏设置未保存。', 'warn'); }
    finally { sys.disabled = false; }
  });
  return el('div', { class: 'set-sec' }, el('h4', { text: '锁屏' }),
    el('div', { class: 'setrow' }, el('b', { text: '锁屏 PIN' }),
      L.on ? el('div', { class: 'btn-row' }, btn('修改', () => closeModal('lockChange')), btn('关闭锁屏', () => closeModal('lockOff'))) : btn('设置', () => closeModal('lockSet')),
      el('small', { text: L.on ? '已开启。启动指挥舱要先输 PIN；点左下角的锁可以马上锁上。锁着时所有浏览器窗口都藏起来。' : '设一个 6 位数字的 PIN：启动时要先输 PIN，离开电脑一会儿也会自动锁上。锁着时所有浏览器窗口都藏起来。' })),
    el('div', { class: 'setrow' }, el('b', { text: '离开多久自动锁上' }), auto, el('small', { text: '按整台电脑多久没有键盘、鼠标操作来算。' })),
    el('label', { class: 'setrow' }, el('b', { text: '电脑锁屏或睡眠时一起锁上' }), sys, el('small', { text: '按 Win + L 锁电脑、合上笔记本时，指挥舱也锁上。' })));
}
async function versionSection() {
  let v = null; try { v = await api.versionInfo?.(); } catch {}
  const main = v ? [`出海指挥舱 ${v.label}`, v.patch && `翻译补丁 ${v.patch}`, v.bridge && `Signal 网页桥 ${v.bridge}`].filter(Boolean).join(' · ') : '读不到版本信息';
  const copyText = v ? [
    `出海指挥舱 ${v.label}（${v.build || '未知'}）`,
    v.patch ? `翻译补丁 ${v.patch}` : '', v.bridge ? `Signal 网页桥 ${v.bridge}（随指挥舱附带的版本）` : '',
    `运行环境：${v.electron} · ${v.chromium} · ${v.os}`,
  ].filter(Boolean).join('\n') : '';
  const copy = btn('复制', async () => {
    if (!copyText) return;
    let ok = false; try { ok = !!(await api.copyText(copyText)); } catch {}
    copy.textContent = ok ? '已复制' : '复制失败';
    setTimeout(() => { copy.textContent = '复制'; }, 1600);
  });
  if (!v) copy.disabled = true;
  return el('div', { class: 'set-sec set-version' }, el('h4', { text: '版本' }), releaseSettingsRow(),
    el('div', { class: 'setrow' }, el('b', { class: 'ver-main', text: main, title: v?.build || '' }), copy,
      el('small', { text: !v ? '版本信息没读出来，重启指挥舱后再打开设置看看。' : '联系客服时，点“复制”把版本信息一起发过去。' })));
}
