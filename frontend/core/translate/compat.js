// Read once after resolving the environment. No await between this snapshot
// and subscribing to changes, and no second copy retained for the page lifetime.
let __initial = await chrome.storage.local.get([
  'gm:translate:chat-tr-all-v3:' + location.origin,
  'gm:translate:chat-tr-bubble-cache:' + location.origin,
  'bt:cache:epoch:' + location.origin
]);
const __k = k => 'gm:' + __NS + ':' + k;
const GM_setClipboard = text => globalThis.btCopyText(text);
const GM = { xmlHttpRequest: o => {
  const port = chrome.runtime.connect({ name: '__wbx_gm_xhr' });
  let done = false;
  const end = () => { done = true; try { port.disconnect(); } catch {} };
  port.onMessage.addListener(m => {
    if (done) return;
    end();
    if (m.type === 'load') o.onload && o.onload({ status: m.status, statusText: m.statusText, responseText: m.text, headers:{'retry-after':m.retryAfter,date:m.date,'x-ratelimit-reset-requests':m.resetRequests,'x-ratelimit-reset-tokens':m.resetTokens}, finalUrl: m.url });
    else if (m.type === 'timeout') o.ontimeout && o.ontimeout();
    else if (m.type === 'abort') o.onabort && o.onabort();
    else o.onerror && o.onerror({ error: m.error });
  });
  port.onDisconnect.addListener(() => { if (!done) { done = true; o.onerror && o.onerror({ error: 'disconnected' }); } });
  port.postMessage({ method: o.method || 'GET', url: o.url, headers: o.headers || {}, data: o.data, timeout: o.timeout || 0, customChannel: o.customChannel });
  return { abort() { if (done) return; end(); o.onabort && o.onabort(); } };
} };
