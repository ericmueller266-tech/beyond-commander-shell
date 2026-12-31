// ---------- R24 锁屏：6 位 PIN。锁着时主进程把浏览器全藏起来，这里盖一层锁屏
// 6 个格子：其实是一个透明的输入框盖在上面（点哪都能输、能粘贴），格子只负责显示圆点
function pinBoxes(onFull, label = 'PIN', small = false) {
  const input = el('input', { class: 'pin-input', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', 'aria-label': label, spellcheck: 'false' });
  const cells = Array.from({ length: 6 }, () => el('i'));
  const node = el('label', { class: 'pin' + (small ? ' pin-sm' : '') }, input, ...cells);
  const paint = () => {
    const n = input.value.length, focused = document.activeElement === input;
    cells.forEach((c, i) => { c.classList.toggle('on', i < n); c.classList.toggle('cur', focused && i === Math.min(n, 5)); });
  };
  input.addEventListener('input', () => {
    const v = input.value.replace(/\D/g, '').slice(0, 6);
    if (v !== input.value) input.value = v;
    paint();
    if (v.length === 6) onFull?.(v);
  });
  input.addEventListener('focus', paint); input.addEventListener('blur', paint);
  return { node, input, get value() { return input.value; }, clear() { input.value = ''; paint(); }, focus() { input.focus(); paint(); }, shake() { node.classList.remove('shake'); void node.offsetWidth; node.classList.add('shake'); } };
}
let lockShown = false, lockWaitTimer = 0, lockQuitArmed = 0;
const lockPin = pinBoxes(pin => tryUnlock(pin), '解锁 PIN');
$('lockPin').append(lockPin.node);
function lockReset() {
  clearInterval(lockWaitTimer); lockWaitTimer = 0; lockQuitArmed = 0;
  lockPin.input.disabled = false; lockPin.clear();
  $('lockErr').textContent = ''; $('lockSub').textContent = '输入 6 位 PIN 解锁';
  $('lockHelp').hidden = true; $('lockPin').hidden = false; $('lockForgot').hidden = false;
}
function renderLock(s) {
  const on = !!s.locked;
  document.body.classList.toggle('locked', on);
  if (on === lockShown) return;
  lockShown = on;
  $('lock').hidden = !on;
  if (on) { closeMenu(); lockReset(); setTimeout(() => { if (lockShown) lockPin.focus(); }, 30); }
  else lockReset();
}
async function tryUnlock(pin) {
  const r = await api.unlock(pin);
  if (r?.ok) return;                                   // 主进程推状态过来时锁屏就收起
  lockPin.clear(); lockPin.shake();
  if (r?.wait) {
    let left = r.wait; lockPin.input.disabled = true;
    const tick = () => { $('lockErr').textContent = `输错太多次了，${left} 秒后再试。`; if (left-- <= 0) { clearInterval(lockWaitTimer); lockWaitTimer = 0; lockPin.input.disabled = false; $('lockErr').textContent = ''; lockPin.focus(); } };
    clearInterval(lockWaitTimer); tick(); lockWaitTimer = setInterval(tick, 1000);
  } else {
    $('lockErr').textContent = r && r.left != null ? `PIN 不对，还能再试 ${r.left} 次。` : 'PIN 不对。';
    lockPin.focus();
  }
}
$('lock').addEventListener('mousedown', ev => { if (!ev.target.closest('button, .lock-help')) setTimeout(() => lockPin.focus(), 0); });
window.addEventListener('focus', () => { if (lockShown && !lockPin.input.disabled) lockPin.focus(); });
$('lockMin').onclick = () => api.win('min');
$('lockMax').onclick = () => api.win('max');
// 锁屏上的 ×：点两下才退出（防误点）
$('lockClose').onclick = () => {
  if (Date.now() < lockQuitArmed) { api.quit(); return; }
  lockQuitArmed = Date.now() + 3000; $('lockSub').textContent = '再点一次 × 退出指挥舱';
  setTimeout(() => { if (Date.now() >= lockQuitArmed && lockShown && $('lockSub').textContent.startsWith('再点一次')) $('lockSub').textContent = '输入 6 位 PIN 解锁'; }, 3100);
};
$('lockForgot').onclick = () => { $('lockHelp').hidden = false; $('lockPin').hidden = true; $('lockForgot').hidden = true; $('lockErr').textContent = ''; $('lockSub').textContent = '忘记 PIN'; };
$('lockHelpBack').onclick = () => { lockReset(); lockPin.focus(); };
$('lockQuit').onclick = () => api.quit();

// 设置 / 修改 / 关闭锁屏 PIN
async function lockDialog(mode) {
  const err = el('p', { class: 'lock-dlg-err', role: 'alert' });
  const cur = mode !== 'set' ? pinBoxes(() => (nw ? nw.focus() : submit()), '现在的 PIN', true) : null;
  const nw = mode !== 'off' ? pinBoxes(() => again.focus(), '新 PIN', true) : null;
  const again = mode !== 'off' ? pinBoxes(() => submit(), '再输一次新 PIN', true) : null;
  const field = (label, p) => el('div', { class: 'pin-field' }, el('span', { text: label }), p.node);
  let busy = false;
  async function submit() {
    if (busy) return;
    if (cur && cur.value.length !== 6) { err.textContent = '先输入现在的 PIN。'; cur.focus(); return; }
    if (nw && nw.value.length !== 6) { err.textContent = '新 PIN 要 6 位数字。'; nw.focus(); return; }
    if (nw && nw.value !== again.value) { err.textContent = '两次输入的新 PIN 不一样。'; again.clear(); again.shake(); again.focus(); return; }
    const mine = dialogs.owner;
    busy = true;
    let r;
    try { r = mode === 'off' ? await api.clearLock(cur.value) : await api.setLockPin(nw.value, cur ? cur.value : ''); }
    catch { r = null; }
    finally { busy = false; }
    if (mine !== dialogs.owner) return;
    if (r?.ok) { closeModal(true); status(mode === 'off' ? '已关闭锁屏。' : mode === 'set' ? '锁屏 PIN 已设置。点左下角的锁可以马上锁上。' : '锁屏 PIN 已修改。', 'ok'); return; }
    err.textContent = r?.error || '没有成功，再试一次。';
    if (cur) { cur.clear(); cur.shake(); cur.focus(); }
  }
  const title = mode === 'set' ? '设置锁屏 PIN' : mode === 'change' ? '修改锁屏 PIN' : '关闭锁屏';
  const intro = mode === 'set' ? '设一个 6 位数字的 PIN。之后启动指挥舱要先输 PIN；离开电脑一会儿、电脑锁屏或睡眠时也会自动锁上。锁着时所有浏览器窗口都藏起来。'
    : mode === 'change' ? '先输现在的 PIN，再设新的。' : '输入现在的 PIN，关闭后启动和离开电脑时都不再锁。';
  const p = openModal(title, [el('p', { text: intro }), cur && field('现在的 PIN', cur), nw && field('新 PIN', nw), again && field('再输一次', again), err].filter(Boolean),
    [btn('取消', () => closeModal(null)), btn(mode === 'off' ? '关闭锁屏' : '保存', submit, mode === 'off' ? 'danger' : 'primary')]);
  setTimeout(() => (cur || nw).focus(), 40);
  return p;
}
$('btnLock').onclick = () => { if (currentWorkspace()?.lock?.on) api.lockNow(); else lockDialog('set'); };
