async function signalSettings() {
  const origin = 'http://127.0.0.1:7790';
  const box = el('div', { class: 'signal-settings' });
  const notice = el('p', { role: 'status' });
  const retry = btn('重新连接', connect);
  const feedback = el('div', { class: 'signal-feedback' }, notice, retry);
  box.append(feedback);
  let frame, timer;
  function connect() {
    clearTimeout(timer);
    frame?.remove();
    feedback.hidden = false;
    retry.hidden = true;
    notice.textContent = '正在连接本机 Signal 面板…';
    frame = el('iframe', { title: 'Signal 账号管理', hidden: true, referrerpolicy: 'origin',
      sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
      allow: 'clipboard-write', src: origin + '/?manage=1&embed=cockpit' });
    box.append(frame);
    timer = setTimeout(() => {
      notice.textContent = '尚未连上内置账号管理。请确认本机 Signal 面板已启动并已更新。';
      retry.hidden = false;
    }, 7000);
  }
  function ready(event) {
    if (event.origin !== origin || event.source !== frame?.contentWindow || event.data !== 'bt-signal-settings-ready') return;
    clearTimeout(timer);
    feedback.hidden = true;
    frame.hidden = false;
  }
  window.addEventListener('message', ready);
  let result;
  try {
    const closed = openModal('设置 · Signal 账号管理', [box], [
      btn('返回设置', () => closeModal('settings'), 'ghost'), btn('关闭', () => closeModal(null), 'primary')], true);
    connect();
    result = await closed;
  } finally {
    clearTimeout(timer);
    window.removeEventListener('message', ready);
    frame?.remove();
  }
  if (result === 'settings') return settings();
}
