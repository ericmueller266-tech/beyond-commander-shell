// Content scripts are declared in manifest.json for the Chrome build; no dynamic registration.
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== '__wbx_gm_xhr') return;
  if (!isBeyondCaller(port.sender)) { try { port.disconnect(); } catch {} return; }
  const ac = new AbortController();
  let timer = null, timedOut = false, used = false;
  port.onDisconnect.addListener(() => { clearTimeout(timer); ac.abort(); });
  port.onMessage.addListener(async m => {
    if (used) { try { port.disconnect(); } catch {} return; }
    used = true; // one request per port; content scripts open a fresh port per request
    try {
      if (!m || typeof m !== 'object' || typeof m.url !== 'string') throw Error('invalid request');
      const method = typeof m.method === 'string' ? m.method.toUpperCase() : 'GET';
      const u = new URL(m.url);
      const data = m.data;
      if (data !== undefined && (typeof data !== 'string' || data.length > 256000)) throw Error('invalid body');
      let customProfile=null;
      if(m.customChannel){
        if(!BTCustomChannels.isCustomProvider(m.customChannel)||method!=='POST')throw Error('invalid custom channel');
        const origin=new URL(port.sender.url||port.sender.tab?.url).origin,key='gm:translate:chat-tr-all-v3:'+origin;
        const saved=(await chrome.storage.local.get(key))[key];
        customProfile=BTCustomChannels.normalizeCustomProfile(m.customChannel,saved?.profiles?.[m.customChannel]);
        if(u.href!==customProfile.url)throw Error('custom endpoint changed');
        const body=JSON.parse(data);if(customProfile.apiFormat!=='gemini'&&body.model!==customProfile.model)throw Error('custom model changed');
      }else if (!isAllowedEndpoint(u, method)) throw Error('endpoint not allowed');
      if (method === 'GET' && data != null) throw Error('GET cannot have a body');
      if (m.headers != null && (typeof m.headers !== 'object' || Array.isArray(m.headers))) throw Error('invalid headers');
      const headers = new Headers();
      for (const [name, value] of Object.entries(customProfile?BTCustomChannels.customHeaders(customProfile):(m.headers||{}))) {
        if (!(HEADER_NAMES.has(name.toLowerCase())||(customProfile&&name.toLowerCase()==='api-key')) || typeof value !== 'string' || value.length > 8192 || /[\r\n]/.test(value)) throw Error('invalid headers');
        headers.set(name, value);
      }
      if (u.hostname === 'api.anthropic.com') headers.set('anthropic-dangerous-direct-browser-access', 'true');
      const rawTimeout = Number(m.timeout);
      // 本机腾讯混元在 CPU 上跑，长句要多给时间（最多 2 分钟）；其余服务最多 45 秒
      const localHy = u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.port === '8991';
      const duration = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.min(Math.max(rawTimeout,1000),localHy ? 125000 : 45000) : 22000;
      timer = setTimeout(() => { timedOut = true; ac.abort(); }, duration);
      const r = await fetch(u.href, {
        method, headers, body: method === 'GET' ? undefined : data,
        signal: ac.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
      });
      if (Number(r.headers.get('content-length')) > 2000000) throw Error('response too large');
      const responseText = await r.text();
      if (responseText.length > 2000000) throw Error('response too large');
      clearTimeout(timer);
// #target web desktop
      port.postMessage({ type: 'load', status: r.status, statusText: r.statusText, retryAfter:r.headers?.get?.('retry-after'), date:r.headers?.get?.('date'), resetRequests:r.headers?.get?.('x-ratelimit-reset-requests'), resetTokens:r.headers?.get?.('x-ratelimit-reset-tokens'), text: responseText, url: r.url });
// #endtarget
// #target compat
      port.postMessage({ type: 'load', status: r.status, statusText: r.statusText, text: responseText, url: r.url });
// #endtarget
    } catch (e) {
      clearTimeout(timer);
      // Do not reflect provider URLs, query contents, response bodies or credentials in errors.
      const type = timedOut ? 'timeout' : (e && e.name === 'AbortError') ? 'abort' : 'error';
// #target web desktop
      try { port.postMessage(type === 'error' ? { type, error: (e?.fromHost && ["网络连接中断，请稍后重试。","代理连接失败，请检查该通道的代理设置。","翻译请求超时，请稍后重试。","翻译服务地址解析失败，请检查网络。","安全连接失败，请检查网络和系统时间。"].includes(e.message)) ? e.message : 'request rejected or failed' } : { type }); } catch {}
// #endtarget
// #target compat
      try { port.postMessage(type === 'error' ? { type, error: 'request rejected or failed' } : { type }); } catch {}
// #endtarget
    }
  });
});
