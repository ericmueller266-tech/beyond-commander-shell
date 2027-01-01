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
    // 消息异步投递，参数和来源必须属于调用时的会话。序列化失败也要交还调用者。
    const msg = clone(message), from = sender();
    setTimeout(() => {
      let answered = false, waiting = false;
      const reply = v => {
        if (answered) return;
        answered = true;
        try { resolve(clone(v)); } catch (error) { reject(error); }
      };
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
