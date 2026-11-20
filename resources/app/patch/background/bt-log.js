/* Beyond Translator · background error log (UI 5.10). Only errors from Beyond's own modules are kept,
   in chrome.storage.local['bt:log:后台'] (last 200), exported from the chat page's 翻译 panel. */
(function () {
  'use strict';
  const KEY = 'bt:log:后台', VERSION = '5.13.6';
  let buf = [], timer = null;
  const red = s => String(s ?? '').replace(/\b(?:sk|rk|pk|gsk|xai|AIza)[-_A-Za-z0-9]{8,}/g, '[密钥已隐藏]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[长串已隐藏]').slice(0, 600);
  const own = s => /bt-[a-z-]+\.js|beyond-shell/.test(String(s || ''));
  async function flush() {
    clearTimeout(timer); timer = null;
    const add = buf; buf = [];
    if (!add.length) return;
    try { const cur = (await chrome.storage.local.get(KEY))[KEY]; await chrome.storage.local.set({ [KEY]: (Array.isArray(cur) ? cur : []).concat(add).slice(-200) }); } catch {}
  }
  function log(level, msg) { buf.push({ t: Date.now(), l: level, m: red(msg), v: VERSION }); if (buf.length > 100) buf.splice(0, buf.length - 100); if (!timer) timer = setTimeout(flush, 3000); }
  self.addEventListener('error', e => { if (own(e.filename) || own(e.error && e.error.stack)) log('error', (e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno); });
  self.addEventListener('unhandledrejection', e => { const st = e.reason && e.reason.stack; if (own(st)) log('error', '未处理的异常：' + ((e.reason && e.reason.message) || e.reason) + '\n' + String(st).slice(0, 400)); });
  self.btLog = log;
})();
