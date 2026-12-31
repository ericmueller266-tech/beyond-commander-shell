// ---------- chrome.runtime.lastError ----------
let lastError;
function withCallback(promise, cb) {
  if (typeof cb !== 'function') return promise;
  promise.then(v => { lastError = undefined; try { cb(v); } finally { lastError = undefined; } },
               e => { lastError = { message: String(e && e.message || e) }; try { cb(undefined); } finally { lastError = undefined; } });
}
const events = () => {
  const list = new Set();
  return { list, addListener: f => list.add(f), removeListener: f => list.delete(f), hasListener: f => list.has(f), hasListeners: () => list.size > 0 };
};
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
