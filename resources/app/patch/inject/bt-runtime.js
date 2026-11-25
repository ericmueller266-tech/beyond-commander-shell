/* Beyond 补丁注入运行时（指挥舱直接注入，不再依赖浏览器扩展）
 *
 * 指挥舱通过调试连接把这个文件和补丁脚本放进每个网页的隔离环境（网页自己的脚本看不到）。
 * 这里提供补丁脚本原来要靠扩展才有的接口：chrome.storage / chrome.runtime 消息和端口 / chrome.tabs / chrome.scripting / chrome.debugger。
 * 原来的扩展后台（background/*.js）也在这个隔离环境里运行，每个网页一份。
 *
 * 和指挥舱的通信：不打开 Runtime 调试域（那是网页能检测到的痕迹）。
 * 网页侧把请求放进队列，指挥舱用一个一直挂着的 Runtime.evaluate（__btPump）取走；回复用 Runtime.evaluate 调 __btReply。
 */
(() => {
'use strict';
if (globalThis.__btRuntime) return;
const EXT_ID = 'cpkfemlfalbifibiffapobllbcekbgmc';
const EXT_ORIGIN = 'chrome-extension://' + EXT_ID;
// 原扩展自带的页面（工作台、翻译数据页）改由指挥舱在这个不存在的地址上直接回内容
const PAGE_HOST = 'https://beyond-commander.invalid';
const MANIFEST = globalThis.__btManifest || {};
const TOP = (() => { try { return window.top === window; } catch { return false; } })();

// ---------- 和指挥舱之间的队列 ----------
const queue = [], pending = new Map();
let wake = null, seq = 0;
// 指挥舱最后一次来取请求的时间：超过 45 秒没来 = 指挥舱断开了（例如异常退出），聊天要锁住（输入锁会问这里）
let lastPump = Date.now();
function post(message) {
  queue.push(message);
  if (wake) { const w = wake; wake = null; w(); }
}
globalThis.__btPump = () => (lastPump = Date.now(), queue.length) ? Promise.resolve(queue.splice(0)) :
  new Promise(resolve => {
    const timer = setTimeout(() => { if (wake === go) wake = null; resolve([]); }, 20000);   // 心跳：指挥舱据此知道页面还在
    const go = () => { clearTimeout(timer); resolve(queue.splice(0)); };
    wake = go;
  });
globalThis.__btReply = (id, ok, value) => {
  const task = pending.get(id); if (!task) return;
  pending.delete(id);
  ok ? task.resolve(value) : task.reject(Object.assign(new Error(String(value || 'host error')), { fromHost: true }));
};
function host(op, data, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error('指挥舱未响应（' + op + '）')); }, timeout);
    pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
    post({ id, op, data });
  });
}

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

// ---------- chrome.storage ----------
const onChanged = events();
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
function fire(changes, area) {
  for (const f of [...onChanged.list]) { try { f(clone(changes), area); } catch (e) { console.error('[bt] storage listener', e); } }
}

// ---------- chrome.runtime：消息和端口（发送方和接收方都在本页） ----------
const onMessage = events(), onConnect = events();
const tabId = Math.floor(Math.random() * 1e9) + 1;
const documentId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).replace(/-/g, '').toUpperCase();
const tabInfo = () => ({ id: tabId, index: 0, windowId: 1, active: !document.hidden, highlighted: true, pinned: false, incognito: false,
  status: document.readyState === 'complete' ? 'complete' : 'loading', url: location.href, title: document.title, discarded: false, frozen: false });
const sender = () => ({ id: EXT_ID, url: location.href, origin: location.origin, frameId: TOP ? 0 : 1, documentId, tab: tabInfo() });

function sendMessage(...args) {
  let cb; if (typeof args[args.length - 1] === 'function') cb = args.pop();
  const message = args.length > 1 && typeof args[0] === 'string' ? args[1] : args[0];
  const p = new Promise((resolve, reject) => {
    // 和浏览器一样异步投递
    setTimeout(() => {
      const msg = clone(message), from = sender();
      let answered = false, waiting = false;
      const reply = v => { if (answered) return; answered = true; resolve(clone(v)); };
      for (const f of [...onMessage.list]) {
        let r; try { r = f(msg, from, reply); } catch (e) { console.error('[bt] message listener', e); continue; }
        if (answered) return;
        if (r === true) waiting = true;
        else if (r && typeof r.then === 'function') { waiting = true; r.then(reply, e => { if (!answered) { answered = true; reject(e); } }); }
      }
      if (!answered && !waiting) reject(new Error('Could not establish connection. Receiving end does not exist.'));
    }, 0);
  });
  return withCallback(p, cb);
}
function makePortPair(name) {
  const a = { name, sender: undefined, onMessage: events(), onDisconnect: events() }, b = { name, sender: sender(), onMessage: events(), onDisconnect: events() };
  let open = true;
  const link = (from, to) => {
    from.postMessage = m => {
      if (!open) throw new Error('Attempting to use a disconnected port object');
      const copy = clone(m);
      setTimeout(() => { if (open) for (const f of [...to.onMessage.list]) { try { f(copy, to); } catch (e) { console.error('[bt] port listener', e); } } }, 0);
    };
    from.disconnect = () => {
      if (!open) return; open = false;
      setTimeout(() => { for (const f of [...to.onDisconnect.list]) { try { f(to); } catch {} } }, 0);
    };
  };
  link(a, b); link(b, a);
  return [a, b];
}
function connect(...args) {
  const info = args.find(x => x && typeof x === 'object') || {};
  const [mine, theirs] = makePortPair(String(info.name || ''));
  setTimeout(() => {
    if (!onConnect.list.size) { mine.disconnect(); return; }
    for (const f of [...onConnect.list]) { try { f(theirs); } catch (e) { console.error('[bt] connect listener', e); } }
  }, 0);
  return mine;
}

// ---------- 后台代码用的 fetch：跨站请求交给指挥舱发（本机网络），同站请求照旧在网页里发 ----------
const b64ToBytes = b64 => { const s = atob(b64 || ''), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };
const bytesToB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 24576) s += String.fromCharCode(...bytes.subarray(i, i + 24576)); return btoa(s); };
async function bgFetch(input, init = {}) {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input), location.href);
  if (url.origin === EXT_ORIGIN) return new Response('', { status: 404 });
  if (url.origin === PAGE_HOST) return fetch(url.href, init);   // 补丁自己的文件
  if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin === location.origin) return fetch(input, init);
  const signal = init.signal || req?.signal;
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  const headers = {};
  new Headers(init.headers || req?.headers || {}).forEach((v, k) => { headers[k] = v; });
  let body = init.body;
  if (body != null && typeof body !== 'string') body = bytesToB64(new Uint8Array(await new Response(body).arrayBuffer()));
  const call = host('fetch', { url: url.href, method: String(init.method || req?.method || 'GET').toUpperCase(), headers,
    body: body == null ? null : body, bodyB64: body != null && typeof init.body !== 'string', redirect: init.redirect || 'follow' }, 130000);
  const result = await (signal ? Promise.race([call, new Promise((_, reject) => signal.addEventListener('abort',
    () => reject(signal.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted.', 'AbortError')), { once: true }))]) : call);
  const status = result.status >= 200 && result.status <= 599 ? result.status : 502;
  const res = new Response([101, 204, 205, 304].includes(status) ? null : b64ToBytes(result.body), { status, statusText: result.statusText || '', headers: result.headers || {} });
  Object.defineProperty(res, 'url', { value: result.url || url.href });
  return res;
}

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

const chromeShim = {
  runtime: {
    id: EXT_ID,
    get lastError() { return lastError; },
    getURL: p => PAGE_HOST + '/' + String(p || '').replace(/^\//, ''),
    getManifest: () => clone(MANIFEST),
    sendMessage, connect, onMessage, onConnect,
    onInstalled: events(), onStartup: events()
  },
  storage: { local, session, onChanged },
  tabs, scripting, debugger: debuggerApi
};
globalThis.chrome = chromeShim;

// 指挥舱自己的页面（工作台、翻译数据页）：页面脚本在网页环境里，没有扩展接口。
// 网页环境里的小转接（bundle-main.js）用 DOM 事件把调用传过来，这里代为执行。只在这个地址上启用。
if (location.origin === PAGE_HOST && TOP) {
  document.addEventListener('bt-page-call', async e => {
    let req; try { req = JSON.parse(e.detail); } catch { return; }
    let ok = true, value;
    try {
      const a = req.args || [];
      if (req.api === 'storage.get') value = await local.get(a[0] == null ? null : a[0]);
      else if (req.api === 'storage.set') value = await local.set(a[0] || {});
      else if (req.api === 'storage.remove') value = await local.remove(a[0]);
      else if (req.api === 'sendMessage') value = await sendMessage(a[0]);
      else throw new Error('不支持的调用');
    } catch (err) { ok = false; value = String(err && err.message || err); }
    document.dispatchEvent(new CustomEvent('bt-page-reply', { detail: JSON.stringify({ id: req.id, ok, value: value === undefined ? null : value }) }));
  });
  onChanged.addListener((changes, area) => document.dispatchEvent(new CustomEvent('bt-page-storage', { detail: JSON.stringify({ changes, area }) })));
}

// 指挥舱推过来的事件：同一个浏览器环境里任何网页改了存储，所有网页都会收到
globalThis.__btEvent = (type, data) => {
  if (type === 'storage') fire(data || {}, 'local');
};

// ---------- 补丁插入的 <style>：网站的内容安全策略（CSP）不允许内联样式时会被拦，还会把违规报告发给网站 ----------
// 扩展的隔离环境不受网页 CSP 管，注入的隔离环境受管。办法：补丁建的 <style> 改成浏览器不当样式处理的类型（不触发 CSP），
// 内容放进“可构造样式表”（document.adoptedStyleSheets，不受 CSP 管）；元素还在原处，补丁原来按 id 找它、改它的写法都照旧。
const bridged = new Set();
function rootFor(el) { const r = el.isConnected ? el.getRootNode() : null; return r && 'adoptedStyleSheets' in r ? r : null; }
function syncStyles() {
  for (const b of bridged) {
    const root = rootFor(b.el);
    if (root !== b.root) {
      if (b.root) try { b.root.adoptedStyleSheets = b.root.adoptedStyleSheets.filter(x => x !== b.sheet); } catch {}
      if (root) try { root.adoptedStyleSheets = [...root.adoptedStyleSheets, b.sheet]; } catch {}
      b.root = root;
    }
  }
}
function bridgeStyle(el) {
  if (el.ownerDocument !== document) return el;   // 别的文档（框架里）照旧
  try { el.type = 'text/bt-css'; } catch { return el; }
  const b = { el, sheet: new CSSStyleSheet(), root: null, text: null };
  const sync = () => { const t = el.textContent || ''; if (t !== b.text) { b.text = t; try { b.sheet.replaceSync(t); } catch {} } };
  sync();
  new MutationObserver(() => { sync(); syncStyles(); }).observe(el, { childList: true, characterData: true, subtree: true });
  bridged.add(b);
  return el;
}
{
  const create = Document.prototype.createElement;
  Document.prototype.createElement = function (tag, options) {
    const el = create.call(this, tag, options);
    return String(tag).toLowerCase() === 'style' ? bridgeStyle(el) : el;
  };
  // 插进 / 移出页面时跟着挂上 / 摘下样式表（插入时不触发元素自身的变化，这里定时对一下，元素很少）
  const watch = new MutationObserver(syncStyles);
  const start = () => { if (document.documentElement) watch.observe(document.documentElement, { childList: true, subtree: true }); };
  document.documentElement ? start() : document.addEventListener('readystatechange', start, { once: true });
  setInterval(syncStyles, 1000);
}

// ---------- 网址匹配（manifest 的 matches 写法） ----------
// 和 Chrome 一样：写法里没写端口的，任何端口都算。例如 http://127.0.0.1/* 也要匹配 Signal 页面 http://127.0.0.1:7790/…
// （原来不认端口，Signal 页面上的补丁脚本一直没运行：从工作台打开 Signal 总是“连不上指挥舱”）
const escapeRx = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
const toRegex = p => {
  const m = /^([^:/]+):\/\/([^/]*)(\/.*)$/.exec(p);
  if (!m || /:(?:\d+|\*)$/.test(m[2])) return new RegExp('^' + escapeRx(p) + '$');
  return new RegExp('^' + escapeRx(m[1] + '://' + m[2]) + '(?::\\d+)?' + escapeRx(m[3]) + '$');
};
function matches(patterns, href) {
  return patterns.some(p => {
    try {
      // https://*.facebook.com/* 也匹配 https://facebook.com/
      return toRegex(p).test(href) || (/^\w+:\/\/\*\./.test(p) && toRegex(p.replace('*.', '')).test(href));
    } catch { return false; }
  });
}

// ---------- 补丁脚本：按网址在文档开始时运行；站内跳转（不刷新）后再按新网址补跑（脚本自己会防重复） ----------
const groups = [];
let background = null, backgroundRan = false;
function runFiles(files) {
  for (const [name, fn] of files) {
    try { fn.call(globalThis); } catch (e) { console.error('[bt] ' + name, e); }
  }
}
function runMatching() {
  const href = location.href;
  let any = false;
  for (const g of groups) {
    if (!TOP && !g.allFrames) continue;
    if (!matches(g.matches, href)) continue;
    any = true;
    if (g.done) continue;
    g.done = true;   // 每个文档只跑一次：第一次网址对上时（含站内跳转后才对上的情况）
    if (g.needsBackground && !backgroundRan && background && TOP) { backgroundRan = true; runFiles(background); }
    runFiles(g.files);
  }
  if (any) post({ id: 0, op: 'hello', data: { url: location.origin } });
}
let lastHref = '';
function watchUrl() {
  if (location.href === lastHref) return;
  lastHref = location.href;
  runMatching();
}

globalThis.__btRuntime = {
  matches,
  background(files) { background = files; },
  group(def, files) { groups.push({ matches: def.matches || [], allFrames: !!def.allFrames, needsBackground: def.background !== false, files, done: false }); },
  start() {
    watchUrl();
    if (TOP) { setInterval(watchUrl, 1000); addEventListener('popstate', watchUrl); addEventListener('hashchange', watchUrl); }
  },
  bgFetch,
  host,
  // 只有顶层页面和指挥舱直接通信；框架里的跟着顶层走
  hostAlive: () => !TOP || Date.now() - lastPump < 45000
};
})();
