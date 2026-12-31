// ---------- chrome.scripting / chrome.debugger / chrome.tabs ----------
const scripting = {
  async executeScript(o) {
    if (!o || !o.func) return [];                    // 补装脚本文件：注入版里脚本一开始就在，不需要
    if (o.world === 'MAIN') {
      const result = await host('execMain', { src: String(o.func), args: clone(o.args || []) });
      return [{ frameId: 0, documentId, result }];
    }
    return [{ frameId: 0, documentId, result: await o.func(...(o.args || [])) }];
  },
  async registerContentScripts() {}, async updateContentScripts() {}, async unregisterContentScripts() {}, async getRegisteredContentScripts() { return []; }
};
const debuggerApi = {
  attach(target, version, cb) { const p = Promise.resolve(); return withCallback(p, cb); },
  detach(target, cb) { return withCallback(Promise.resolve(), cb); },
  sendCommand(target, method, params, cb) { return withCallback(host('dbg', { method, params: clone(params || {}) }), cb); }
};
const tabs = {
  get(id, cb) { return withCallback(Promise.resolve(tabInfo()), cb); },
  getCurrent(cb) { return withCallback(Promise.resolve(tabInfo()), cb); },
  query(q, cb) { return withCallback(Promise.resolve([tabInfo()]), cb); },
  update(id, props, cb) { if (props && props.url) location.href = String(props.url); return withCallback(Promise.resolve(tabInfo()), cb); },
  create(props, cb) { return withCallback(host('openUrl', { url: String(props && props.url || '') }).then(() => ({})), cb); },
  onRemoved: events(), onActivated: events(), onUpdated: events()
};
