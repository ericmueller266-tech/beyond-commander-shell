/* 出海指挥舱：网页通知改由指挥舱弹出（右下角指挥舱自己的通知，点一下跳到这个窗口和对应的聊天）。
 * 网页环境里把 Notification 换成同样用法的版本：网页照常 new Notification(...)，但不交给 Chrome 弹，
 * 而是把标题和正文交给指挥舱（通过隔离环境转交，见 bt-runtime.js 里的 bt-page-notify）。
 * 用户点了指挥舱的通知：指挥舱先切到这个窗口，再发 bt-page-notify-click，这里替网页触发它自己的 onclick（网页会打开对应聊天）。 */
(() => {
'use strict';
if (window.top !== window || typeof window.Notification !== 'function') return;
// 已经装过就不再装（问一声：装过的那份会把这个事件取消）
if (!document.dispatchEvent(new Event('bt-notify-ready', { cancelable: true }))) return;
document.addEventListener('bt-notify-ready', e => e.preventDefault());
const Real = window.Notification;
const live = new Map(), fields = new WeakMap();
let seq = 0;
function send(id, title, o) {
  let detail;
  try {
    detail = JSON.stringify({ id, title: String(title ?? '').slice(0, 200), body: String(o?.body ?? '').slice(0, 600), tag: String(o?.tag ?? '').slice(0, 120) });
  } catch { return; }
  document.dispatchEvent(new CustomEvent('bt-page-notify', { detail }));
}
function fire(n, type) {
  const ev = new Event(type, { cancelable: type === 'click' });
  try { const h = n['on' + type]; if (typeof h === 'function') h.call(n, ev); } catch (e) { setTimeout(() => { throw e; }); }
  n.dispatchEvent(ev);
}
class Notification extends EventTarget {
  constructor(title, options) {
    super();
    if (arguments.length < 1) throw new TypeError("Failed to construct 'Notification': 1 argument required, but only 0 present.");
    const o = options || {};
    fields.set(this, {
      title: String(title), body: String(o.body ?? ''), tag: String(o.tag ?? ''), icon: String(o.icon ?? ''), image: String(o.image ?? ''),
      badge: String(o.badge ?? ''), dir: o.dir || 'auto', lang: String(o.lang ?? ''), data: o.data ?? null, silent: o.silent ?? null,
      requireInteraction: !!o.requireInteraction, renotify: !!o.renotify, timestamp: Number(o.timestamp) || Date.now(),
      actions: Array.isArray(o.actions) ? o.actions.slice() : [], vibrate: Array.isArray(o.vibrate) ? o.vibrate.slice() : [],
    });
    this.onclick = this.onshow = this.onclose = this.onerror = null;
    const id = ++seq;
    live.set(id, this);
    if (live.size > 60) live.delete(live.keys().next().value);
    send(id, title, o);
    setTimeout(() => fire(this, 'show'), 0);
  }
  close() {
    for (const [k, n] of live) if (n === this) { live.delete(k); setTimeout(() => fire(this, 'close'), 0); }
  }
  static get permission() { return 'granted'; }
  static requestPermission(cb) { try { if (typeof cb === 'function') cb('granted'); } catch {} return Promise.resolve('granted'); }
  static get maxActions() { return Real.maxActions ?? 2; }
}
for (const f of ['title', 'body', 'tag', 'icon', 'image', 'badge', 'dir', 'lang', 'data', 'silent', 'requireInteraction', 'renotify', 'timestamp', 'actions', 'vibrate'])
  Object.defineProperty(Notification.prototype, f, { get() { return fields.get(this)?.[f]; }, configurable: true, enumerable: true });
const desc = Object.getOwnPropertyDescriptor(window, 'Notification') || { writable: true, configurable: true, enumerable: false };
Object.defineProperty(window, 'Notification', { ...desc, value: Notification });

// 网页问“通知权限”时也说已允许（否则有的网站会一直提示“打开桌面通知”）
const perms = navigator.permissions;
if (perms && typeof perms.query === 'function') {
  const query = perms.query;
  perms.query = function (d) {
    return query.call(this, d).then(st => {
      if (d && d.name === 'notifications') { try { Object.defineProperty(st, 'state', { get: () => 'granted', configurable: true }); } catch {} }
      return st;
    });
  };
}
// 用 Service Worker 弹的通知（网页开着时）：同样交给指挥舱；点了只切到这个窗口
const SWR = window.ServiceWorkerRegistration;
if (SWR && SWR.prototype && typeof SWR.prototype.showNotification === 'function') {
  SWR.prototype.showNotification = function (title, options) { send(0, title, options || {}); return Promise.resolve(); };
}

document.addEventListener('bt-page-notify-click', e => {
  const id = Number(e.detail), n = live.get(id);
  if (!n) return;
  try { window.focus(); } catch {}
  fire(n, 'click');
});
})();
