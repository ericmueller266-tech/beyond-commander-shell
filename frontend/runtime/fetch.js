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
  const result = await host('fetch', { url: url.href, method: String(init.method || req?.method || 'GET').toUpperCase(), headers,
    body: body == null ? null : body, bodyB64: body != null && typeof init.body !== 'string', redirect: init.redirect || 'follow' }, 130000, signal);
  const status = result.status >= 200 && result.status <= 599 ? result.status : 502;
  const res = new Response([101, 204, 205, 304].includes(status) ? null : b64ToBytes(result.body), { status, statusText: result.statusText || '', headers: result.headers || {} });
  Object.defineProperty(res, 'url', { value: result.url || url.href });
  return res;
}
