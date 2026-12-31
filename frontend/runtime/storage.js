function normKeys(keys) {
  if (keys == null) return { all: true, list: [], defaults: {} };
  if (typeof keys === 'string') return { list: [keys], defaults: {} };
  if (Array.isArray(keys)) return { list: keys.map(String), defaults: {} };
  if (typeof keys === 'object') return { list: Object.keys(keys), defaults: keys };
  return { list: [], defaults: {} };
}
const local = {
  get(keys, cb) {
    const k = typeof keys === 'function' ? (cb = keys, null) : keys, n = normKeys(k);
    return withCallback(host('storage.get', { all: !!n.all, keys: n.list }).then(found => {
      const out = {};
      for (const key of n.all ? Object.keys(found || {}) : n.list) {
        if (found && Object.prototype.hasOwnProperty.call(found, key)) out[key] = found[key];
        else if (Object.prototype.hasOwnProperty.call(n.defaults, key)) out[key] = clone(n.defaults[key]);
      }
      return out;
    }), cb);
  },
  set(items, cb) { return withCallback(host('storage.set', { items: clone(items) || {} }).then(() => undefined), cb); },
  remove(keys, cb) { return withCallback(host('storage.remove', { keys: [].concat(keys).map(String) }).then(() => undefined), cb); },
  clear(cb) { return withCallback(host('storage.clear', {}).then(() => undefined), cb); },
  getKeys(cb) { return withCallback(host('storage.keys', {}), cb); },
  getBytesInUse(keys, cb) { const k = typeof keys === 'function' ? (cb = keys, null) : keys; return withCallback(host('storage.bytes', { keys: k == null ? null : [].concat(k).map(String) }), cb); },
  QUOTA_BYTES: 1e12
};
// 会话存储：只在本页有效（原扩展里是“浏览器开着就在”，这里用到的都是本页自己的状态）
const sessionData = new Map();
const session = {
  async get(keys) { const n = normKeys(keys), out = {}; for (const key of n.all ? sessionData.keys() : n.list) { if (sessionData.has(key)) out[key] = clone(sessionData.get(key)); else if (key in n.defaults) out[key] = clone(n.defaults[key]); } return out; },
  async set(items) { const changes = {}; for (const [k, v] of Object.entries(items || {})) { changes[k] = { oldValue: clone(sessionData.get(k)), newValue: clone(v) }; sessionData.set(k, clone(v)); } fire(changes, 'session'); },
  async remove(keys) { const changes = {}; for (const k of [].concat(keys)) if (sessionData.has(k)) { changes[k] = { oldValue: sessionData.get(k) }; sessionData.delete(k); } if (Object.keys(changes).length) fire(changes, 'session'); },
  async clear() { const keys = [...sessionData.keys()]; return session.remove(keys); }
};
