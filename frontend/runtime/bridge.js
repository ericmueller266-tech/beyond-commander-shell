// ---------- 和指挥舱之间的队列 ----------
// Keep delivery order across ordinary calls and id-less notifications.
// A timed out request can be withdrawn in O(1) until the pump takes it.
const queue = new Map(), pending = new Map();
let wake = null, seq = 0;
// 指挥舱最后一次来取请求的时间：超过 45 秒没来 = 指挥舱断开了（例如异常退出），聊天要锁住（输入锁会问这里）
let lastPump = Date.now();
function post(message) {
  queue.set(message.id || message, message);
  if (wake) { const w = wake; wake = null; w(); }
}
function takeBatch() {
  const batch = Array.from(queue.values());
  queue.clear();
  return batch;
}
// #target web desktop
let registration;
// #endtarget
globalThis.__btPump = reconnect => {
  lastPump = Date.now();
// #target web desktop
  if (reconnect && TOP && registration && registration.data.url === location.origin) {
    queue.delete(registration);
    return Promise.resolve([registration, ...takeBatch()]);
  }
// #endtarget
  return queue.size ? Promise.resolve(takeBatch()) : new Promise(resolve => {
    const timer = setTimeout(() => { if (wake === go) wake = null; resolve([]); }, 20000);   // 心跳：指挥舱据此知道页面还在
    const go = () => { clearTimeout(timer); resolve(takeBatch()); };
    wake = go;
  });
};
globalThis.__btReply = (id, ok, value) => {
  const task = pending.get(id); if (!task) return;
  pending.delete(id);
  ok ? task.resolve(value) : task.reject(Object.assign(new Error(String(value || 'host error')), { fromHost: true }));
};
function host(op, data, timeout = 60000, signal) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    function withdraw(error) {
      if (!pending.delete(id)) return;
      // A request already taken by the host cannot be recalled. Its late
      // reply must not resolve another call after a reconnect.
      queue.delete(id);
      finish();
      reject(error);
    }
    function abort() {
      withdraw(signal.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted.', 'AbortError'));
    }
    const timer = setTimeout(() => withdraw(new Error('指挥舱未响应（' + op + '）')), timeout);
    pending.set(id, { resolve: v => { finish(); resolve(v); }, reject: e => { finish(); reject(e); } });
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, {once:true});
    post({ id, op, data });
  });
}
