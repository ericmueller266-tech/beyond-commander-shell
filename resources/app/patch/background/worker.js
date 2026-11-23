/* Beyond 翻译补丁 · Chrome / AdsPower 版后台。
   原 Wavebox 后台里属于 Beyond 的部分原样搬过来；Wavebox 专有接口在这里补上等价实现。 */
(() => {
  const PROFILE_KEY = 'bt:chrome:profile-id';
  let cached = null;
  if (!chrome.waveboxProfilesPrivate) chrome.waveboxProfilesPrivate = {
    async getCurrentProfile() {
      if (cached) return cached;
      const got = await chrome.storage.local.get(PROFILE_KEY);
      let id = got[PROFILE_KEY];
      if (typeof id !== 'string' || !id) { id = crypto.randomUUID(); await chrome.storage.local.set({ [PROFILE_KEY]: id }); }
      cached = { id, isOmitted: false };
      return cached;
    }
  };
  if (!chrome.waveboxPrivate) chrome.waveboxPrivate = {
    async openFolderInPlatformExplorer() { throw new Error('此浏览器不能直接打开文件夹，请在资源管理器里手动打开该路径'); }
  };
})();
importScripts('bt-log.js', 'bt-wa-audio.js', 'bt-web-audio.js', 'bt-remote-host.js', 'bt-store.js', 'bt-custom-channels.js', '../beyond-shell-v2/bt-pack.js', 'bt-data.js');

/* BEYOND SINGLE INJECTION v1 — API bridge hardened 2026-10-22 */
;(function(){try{
// Bound this private extension port to the exact top-frame chat origins where Beyond injects it.
// Chrome's onConnect listener is internal to the extension, not onConnectExternal.
function isBeyondCaller(sender) {
  if (!sender || sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab || typeof sender.url !== 'string') return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === 'https:' && (
      url.hostname === 'web.whatsapp.com' ||
      url.hostname === 'www.messenger.com' ||
      (url.hostname === 'www.facebook.com' && url.pathname.startsWith('/messages/')) ||
      (url.hostname === 'www.instagram.com' || url.hostname === 'instagram.com') ||
      url.hostname === 'voice.google.com' || url.hostname === 'www.textnow.com' || url.hostname === 'web.snapchat.com' ||
      (url.hostname === 'www.snapchat.com' && url.pathname.startsWith('/web')) ||
      url.hostname === 'www.pof.com' || url.hostname === 'pof.com'
    );
  } catch { return false; }
}
// Each service is restricted to the endpoint already used by the bundled scripts.
// A hostname-only allowlist cannot prevent requests to unrelated endpoints on that host.
const API_PATHS = new Map([
  ['translate.googleapis.com', '/translate_a/single'],
  ['api.openai.com', '/v1/chat/completions'],
  ['openrouter.ai', '/api/v1/chat/completions'],
  ['api.deepseek.com', '/chat/completions'],
  ['api.groq.com', '/openai/v1/chat/completions'],
  ['api-free.deepl.com', '/v2/translate'],
  ['api.deepl.com', '/v2/translate'],
  ['api.anthropic.com', '/v1/messages'],
  ['api.together.xyz', '/v1/chat/completions'],
  ['api.fireworks.ai', '/inference/v1/chat/completions'],
  ['api.cohere.ai', '/compatibility/v1/chat/completions'],
  ['api.cohere.com', '/v2/chat'],
  ['api.mistral.ai', '/v1/chat/completions'],
  ['geocoding-api.open-meteo.com', '/v1/search'],
  ['api.open-meteo.com', '/v1/forecast'],
  ['edge.microsoft.com', '/translate/auth'],
  ['api-edge.cognitive.microsofttranslator.com', '/translate']
]);
const GET_HOSTS = new Set(['translate.googleapis.com','geocoding-api.open-meteo.com','api.open-meteo.com','edge.microsoft.com']);
const WEATHER_HOSTS = new Set(['geocoding-api.open-meteo.com','api.open-meteo.com']);
const HEADER_NAMES = new Set(['authorization','content-type','x-api-key','x-goog-api-key','anthropic-version']);
function isAllowedEndpoint(url, method) {
  // 腾讯混元本地模型（指挥舱在本机 8991 端口启动的 llama-server）：只放行 /v1/chat/completions，且只允许 POST。
  if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '8991' && !url.username && !url.password && !url.hash) {
    return method === 'POST' && url.pathname === '/v1/chat/completions' && !url.search;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.href.length > 8192) return false;
  // 微软免费翻译：令牌只允许 GET，翻译只允许带固定参数的 POST。
  if (url.hostname === 'edge.microsoft.com') return method === 'GET' && url.pathname === '/translate/auth' && !url.search;
  if (url.hostname === 'api-edge.cognitive.microsofttranslator.com') return method === 'POST' && url.pathname === '/translate' && /^\?to=[A-Za-z-]{2,10}&api-version=3\.0$/.test(url.search);
  if (url.hostname === 'api.venice.ai') return !url.search && (method==='GET' && url.pathname==='/api/v1/models' || method==='POST' && url.pathname==='/api/v1/chat/completions');
  const pathOK = url.hostname === 'generativelanguage.googleapis.com'
    ? /^\/v1beta\/models\/(?:[a-zA-Z0-9_.~!-]|%[a-fA-F0-9]{2})+:generateContent$/.test(url.pathname)
    : url.hostname === 'api.openai.com' ? ['/v1/chat/completions', '/v1/responses'].includes(url.pathname) : API_PATHS.get(url.hostname) === url.pathname;
  if (!pathOK) return false;
  if (method === 'GET') return GET_HOSTS.has(url.hostname);
  if (method !== 'POST') return false;
  // Only Google Translate currently uses POST with application/x-www-form-urlencoded.
  if (WEATHER_HOSTS.has(url.hostname)) return false;
  return !url.search;
}
const reg = async () => {
  try {
    const list = await (await fetch(chrome.runtime.getURL('contentscript/wbx-scripts.json'))).json();
    // Explicit allowlist: no arbitrary MAIN-world injection via edited JSON.
    const allowed = new Map([
      ['wbx-crm', { js:['contentscript/bt-contact-key.js','contentscript/wbx-crm.js'], world:'ISOLATED', matches:['https://web.whatsapp.com/*','https://www.messenger.com/*','https://www.facebook.com/messages/*','https://www.instagram.com/*','https://instagram.com/*','https://voice.google.com/*','https://www.textnow.com/*','https://web.snapchat.com/*','https://www.snapchat.com/web*'] }],
      ['wbx-translate', { js:['contentscript/wbx-translate.js','contentscript/bt-wa-transcription.js','contentscript/bt-web-transcription.js'], world:'ISOLATED', matches:['https://web.whatsapp.com/*','https://www.messenger.com/*','https://www.facebook.com/messages/*','https://www.instagram.com/*','https://instagram.com/*','https://voice.google.com/*','https://www.textnow.com/*','https://web.snapchat.com/*','https://www.snapchat.com/web*','https://www.pof.com/*','https://pof.com/*'] }],
      ['wbx-guard-main', { js:'contentscript/wbx-main-send-guard.js', world:'MAIN', matches:['https://web.whatsapp.com/*','https://www.messenger.com/*','https://www.facebook.com/*','https://www.instagram.com/*','https://instagram.com/*','https://voice.google.com/*','https://www.textnow.com/*','https://web.snapchat.com/*','https://www.snapchat.com/web*','https://www.pof.com/*','https://pof.com/*'] }]
    ]);
    if (!Array.isArray(list) || list.length !== allowed.size || list.some(s => {
      const a = allowed.get(s.id);
      return !a || s.world !== a.world || !Array.isArray(s.js) ||
        JSON.stringify(s.js) !== JSON.stringify(Array.isArray(a.js) ? a.js : [a.js]) ||
        !Array.isArray(s.matches) || JSON.stringify(s.matches) !== JSON.stringify(a.matches);
    }) || new Set(list.map(s => s.id)).size !== allowed.size) throw Error('Invalid script configuration');
    const owned = [...allowed.keys(), 'wbx-builtin-crm', 'wbx-builtin-translate'];
    const old = await chrome.scripting.getRegisteredContentScripts();
    const active = new Set(old.map(s => s.id));
    const defs = list.map(s => ({
      id:s.id,js:s.js,matches:s.matches,runAt:'document_start',
      world:s.world,allFrames:false,persistAcrossSessions:true
    }));
    // Update in place: do not temporarily remove all existing protections.
    const updates = defs.filter(s => active.has(s.id));
    const additions = defs.filter(s => !active.has(s.id));
    if (updates.length) await chrome.scripting.updateContentScripts(updates);
    if (additions.length) await chrome.scripting.registerContentScripts(additions);
    const stale = owned.filter(id => active.has(id) && !allowed.has(id));
    if (stale.length) await chrome.scripting.unregisterContentScripts({ids:stale});
    console.log('[WBX-USERJS] guarded registration ready',defs.map(s=>s.id).join(','));
  } catch(e) { console.error('[WBX-USERJS] registration failed',e); }
};
const btStore = BTStorage.create(chrome.storage.local);
globalThis.__btStore = btStore; // shared write queue for the data page (bt-data.js)
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.channel !== '__bt_store_v41') return;
  if (!isBeyondCaller(sender)) { reply({ok:false,error:'保存来源无效'}); return; }
  let origin;
  try { origin = new URL(sender.url || sender.tab?.url).origin; } catch { reply({ok:false,error:'保存来源无效'}); return; }
  btStore.request(message.request, origin).then(result => reply({ok:true,...result}), error => reply({ok:false,error:error.message || '保存失败，请重试'}));
  return true;
});
// Fixed local transport. Page messages cannot choose a URL or filesystem path.
async function beyondContext(sender){
 const tab=await chrome.tabs.get(sender.tab.id);const partition=typeof tab.partitionId==='string'?tab.partitionId:''; // Chrome: one profile = one workspace
 const scope=partition===null?'unresolved-tab:'+sender.tab.id:'partition:'+partition;
 const key='bt:translation:workspace-labels:v1',labels=(await chrome.storage.local.get(key))[key]||{};
 return{scope,identified:partition!==null,label:labels[scope]||null,defaultPartition:partition===''};
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(!['__bt_translation_context_v46','__bt_translation_library_v46'].includes(message?.channel))return;
 if(!isBeyondCaller(sender)){reply({ok:false,error:'翻译设置来源无效'});return;}
 (async()=>{
  if(message.channel==='__bt_translation_context_v46'){
   const context=await beyondContext(sender);
   if(message.label!==undefined){const row=message.label;if(!row||typeof row.title!=='string'||row.title.length>40||/[\u0000-\u001f\u007f]/u.test(row.title)||!['blue','green','purple','orange','pink','teal'].includes(row.color))throw Error('工作区标记无效');const key='bt:translation:workspace-labels:v1',labels=(await chrome.storage.local.get(key))[key]||{};if(Object.keys(labels).length>=1000&&!labels[context.scope])throw Error('工作区标记过多');labels[context.scope]={title:row.title.trim(),color:row.color};await chrome.storage.local.set({[key]:labels});context.label=labels[context.scope];}
   return context;
  }
  const payload=message.request;if(!payload||!['read','mutate'].includes(payload.op)||JSON.stringify(payload).length>2*1024*1024)throw Error('统一库请求无效');
  const response=await fetch('http://127.0.0.1:7790/api/bt-translation-library',{method:'POST',headers:{'Content-Type':'application/json','X-Beyond-Channels':'1'},body:JSON.stringify(payload),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
  if(Number(response.headers.get('content-length'))>2*1024*1024)throw Error('统一库返回过大');const raw=await response.text();if(raw.length>2*1024*1024)throw Error('统一库返回过大');let data;try{data=JSON.parse(raw);}catch{throw Error('统一库返回无效，请确认面板已更新');}if(!response.ok)throw Error(typeof data.error==='string'?data.error.slice(0,200):'统一通道库暂不可用');return data;
 })().then(value=>reply({ok:true,value}),e=>reply({ok:false,error:e.message==='Failed to fetch'?'本机统一库未连接，请确认 Signal 面板已更新并启动':e.message||'统一库操作失败'}));return true;
});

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
      if(m.data!==undefined&&(typeof m.data!=='string'||m.data.length>256000))throw Error('invalid body');
      let customProfile=null;
      if(m.customChannel){
        if(!BTCustomChannels.isCustomProvider(m.customChannel)||method!=='POST')throw Error('invalid custom channel');
        const origin=new URL(port.sender.url||port.sender.tab?.url).origin,key='gm:translate:chat-tr-all-v3:'+origin;
        const saved=(await chrome.storage.local.get(key))[key];
        customProfile=BTCustomChannels.normalizeCustomProfile(m.customChannel,saved?.profiles?.[m.customChannel]);
        if(u.href!==customProfile.url)throw Error('custom endpoint changed');
        const body=JSON.parse(m.data);if(customProfile.apiFormat!=='gemini'&&body.model!==customProfile.model)throw Error('custom model changed');
      }else if (!isAllowedEndpoint(u, method)) throw Error('endpoint not allowed');
      if (m.data !== undefined && (typeof m.data !== 'string' || m.data.length > 256000)) throw Error('invalid body');
      if (method === 'GET' && m.data != null) throw Error('GET cannot have a body');
      if (m.headers != null && (typeof m.headers !== 'object' || Array.isArray(m.headers))) throw Error('invalid headers');
      const headers = new Headers();
      for (const [name, value] of Object.entries(customProfile?BTCustomChannels.customHeaders(customProfile):(m.headers||{}))) {
        if (!(HEADER_NAMES.has(name.toLowerCase())||(customProfile&&name.toLowerCase()==='api-key')) || typeof value !== 'string' || value.length > 8192 || /[\r\n]/.test(value)) throw Error('invalid headers');
        headers.set(name, value);
      }
      if (u.hostname === 'api.anthropic.com') headers.set('anthropic-dangerous-direct-browser-access', 'true');
      const rawTimeout = Number(m.timeout);
      const duration = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.min(Math.max(rawTimeout,1000),45000) : 22000;
      timer = setTimeout(() => { timedOut = true; ac.abort(); }, duration);
      const r = await fetch(u.href, {
        method, headers, body: method === 'GET' ? undefined : m.data,
        signal: ac.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
      });
      if (Number(r.headers.get('content-length')) > 2000000) throw Error('response too large');
      const responseText = await r.text();
      if (responseText.length > 2000000) throw Error('response too large');
      clearTimeout(timer);
      port.postMessage({ type: 'load', status: r.status, statusText: r.statusText, text: responseText, url: r.url });
    } catch (e) {
      clearTimeout(timer);
      // Do not reflect provider URLs, query contents, response bodies or credentials in errors.
      const type = timedOut ? 'timeout' : (e && e.name === 'AbortError') ? 'abort' : 'error';
      try { port.postMessage(type === 'error' ? { type, error: 'request rejected or failed' } : { type }); } catch {}
    }
  });
});
}catch(e){console.error('[WBX-USERJS]',e)}})();

/* BEYOND GUARD WATCHDOG v4.1 */
;(() => {
'use strict';
const guardedPatterns = chrome.runtime.getManifest().content_scripts
    .filter(group=>group.world==='MAIN' && group.js.includes('contentscript/wbx-main-send-guard.js'))
    .flatMap(group=>group.matches).map(pattern=>pattern.endsWith('*') ? pattern.slice(0,-1) : pattern);
const allowed = value => typeof value==='string' && guardedPatterns.some(prefix=>value.startsWith(prefix));
function probePage() {
  const root=document.documentElement;if(!root)return;
  const ok=!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true}));   // R48：守卫在就会取消这个事件
  let box=document.getElementById('bt-guard-missing');
  if(ok){box?.remove();return;}
  if(!box){
    box=document.createElement('div');box.id='bt-guard-missing';box.setAttribute('data-tr-owned','true');box.setAttribute('role','alert');
    box.style.cssText='position:fixed;left:12px;bottom:12px;z-index:2147483647;max-width:min(390px,90vw);padding:10px 12px;border-radius:10px;background:#b3261e;color:white;font:13px/1.5 system-ui';
    const text=document.createElement('span');text.textContent='中文发送保护未就绪或心跳过期。请先暂停发送，刷新本页；仍异常请重启软件。';box.append(text);
    const button=document.createElement('button');button.textContent='刷新本页';button.type='button';button.style.marginLeft='8px';button.onclick=()=>location.reload();box.append(button);
    (document.body||root).append(box);
  }
}
const timers=new Map();
async function probe(tabId,url){try{if(!allowed(url||(await chrome.tabs.get(tabId)).url))return;await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',func:probePage});}catch{}}
function schedule(id,url){for(const t of timers.get(id)||[])clearTimeout(t);timers.set(id,[1500,6000].map(ms=>setTimeout(()=>probe(id,url),ms)));}
chrome.tabs.onUpdated.addListener((id,info,tab)=>{if(info.status==='complete'&&allowed(tab?.url))schedule(id,tab.url);});
chrome.tabs.onActivated.addListener(({tabId})=>probe(tabId));
chrome.tabs.onRemoved.addListener(id=>{for(const t of timers.get(id)||[])clearTimeout(t);timers.delete(id);});
chrome.webNavigation?.onHistoryStateUpdated.addListener(d=>{if(d.frameId===0&&allowed(d.url))schedule(d.tabId,d.url);});
// While the worker is alive check visible chat tabs only. A sleeping worker checks again on activation.
setInterval(()=>chrome.tabs.query({active:true}).then(tabs=>{for(const t of tabs)if(t.id!=null&&allowed(t.url))probe(t.id,t.url);}).catch(()=>{}),15000);
chrome.tabs.query({}).then(tabs=>{for(const t of tabs)if(t.id!=null&&allowed(t.url))schedule(t.id,t.url);}).catch(()=>{});
})();
/* /BEYOND GUARD WATCHDOG v4.1 */



/* Signal 入口：每个 Chrome 分身 / AdsPower 环境就是一个工作区，各自绑定自己的 Signal 账号 */
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.channel !== '__bt_signal_scope_v49') return;
  const local = u => { try { const x = new URL(u); return x.protocol === 'http:' && x.hostname === '127.0.0.1' && Number(x.port) > 1024 && !x.username && !x.password; } catch { return false; } };
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !local(sender.url)) { respond({ ok: false, error: '此入口仅供翻译器内的 Signal 使用。' }); return; }
  (async () => {
    if (message.action === 'home') { await chrome.tabs.update(sender.tab.id, { url: chrome.runtime.getURL('home.html') }); return { ok: true }; }
    if (message.action !== 'scope') throw new Error('请求无效');
    const profile = await chrome.waveboxProfilesPrivate.getCurrentProfile();
    const stored = (await chrome.storage.local.get('bt:workspace:label'))['bt:workspace:label'];
    const context = { profileId: profile.id, identityId: profile.id, partitionId: '', label: String(stored || '本浏览器分身').slice(0, 120), groupId: null };
    return { ok: true, workspace: { ...context, scope: 'bt49:' + encodeURIComponent(context.profileId) + ':' + encodeURIComponent(context.partitionId) } };
  })().then(respond, e => respond({ ok: false, error: e.message || '翻译器连接失败' }));
  return true;
});

/* BEYOND LATE INJECT v1 (R31)
   有两种情况，页面里没有补丁的脚本：右边的翻译竖栏不出来，客户跟进、拦中文也都没有。
   1. 在网站里点进聊天页：比如在 Facebook 首页点 Messenger，网址变成 /messages/…，但页面没有重新加载，
      浏览器只在“打开页面”那一刻按网址装脚本，这时候不会再装。
   2. 页面先打开、补丁后装上（浏览器启动时恢复的标签页等）。
   发现页面对得上、脚本却没在跑，就补装一份。每个脚本开头都会看“已经有一份在跑”就不再跑，不会装重。 */
;(() => {
'use strict';
const groups = () => (chrome.runtime.getManifest().content_scripts || []).filter(g => Array.isArray(g.js) && g.js.length && Array.isArray(g.matches) && g.matches.length);
const toRegex = p => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
const matches = (g, url) => g.matches.some(p => { try { return toRegex(p).test(url); } catch { return false; } });
// 每组脚本靠哪个标记判断“已经在跑”
const loadedKey = g => g.world === 'MAIN' ? (g.js.some(f => /send-guard/.test(f)) ? 'guard' : '') :
  g.js.some(f => /wbx-translate\.js$/.test(f)) ? 'translate' : g.js.some(f => /wbx-crm\.js$/.test(f)) ? 'crm' : '';
const checking = new Map(), failedTabs = new Set();
// Only a Boolean crosses the extension boundary. Page URLs and chat contents stay private.
globalThis.btPatchPagesNeedAttention = () => failedTabs.size > 0;
async function ensureScripts(tabId, url, attempt = 0) {
  if (tabId == null) return;
  const ticket = {};
  checking.set(tabId, ticket);
  let eligible = false;
  try {
    url = url || (await chrome.tabs.get(tabId)).url;
    const wanted = groups().filter(g => loadedKey(g) && matches(g, url));
    if (!wanted.length) { if (checking.get(tabId) === ticket) failedTabs.delete(tabId); return; }
    eligible = true;
    const [probe] = await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',
      func:() => ({url:location.href,loaded:Object.keys(globalThis.__btLoaded||{}),failed:Object.entries(globalThis.__btLoaded||{}).filter(([,status])=>status==='failed').map(([key])=>key),guard:!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true}))})});
    if (!probe?.result) throw Error('no document');
    for (const g of wanted) {
      if (checking.get(tabId) !== ticket) return;
      const k = loadedKey(g), page = probe.result;
      if (matches(g,page.url) && page.failed?.includes(k)) throw Error('initialization failed');
      if (!matches(g,page.url) || (k === 'guard' ? page.guard : page.loaded.includes(k))) continue;
      // Pin the repair to the document just inspected whenever the kernel supports it.
      const target = probe.documentId ? {tabId,documentIds:[probe.documentId]} : {tabId,frameIds:[0]};
      await chrome.scripting.executeScript({target,world:g.world==='MAIN'?'MAIN':'ISOLATED',files:g.js});
    }
    if (checking.get(tabId) === ticket) failedTabs.delete(tabId);
  } catch {
    if (checking.get(tabId) !== ticket || !eligible) return;
    if (attempt < 1) soon(tabId,'',3000,attempt + 1);
    else failedTabs.add(tabId);
  } finally {
    if (checking.get(tabId) === ticket) checking.delete(tabId);
  }
}
const later = new Map();
function soon(tabId, url, ms, attempt = 0) { checking.delete(tabId); clearTimeout(later.get(tabId)); later.set(tabId, setTimeout(() => { later.delete(tabId); ensureScripts(tabId, url, attempt); }, ms)); }
chrome.webNavigation?.onHistoryStateUpdated.addListener(d => { if (d.frameId === 0) soon(d.tabId, d.url, 300); });
chrome.webNavigation?.onCompleted.addListener(d => { if (d.frameId === 0) soon(d.tabId, d.url, 1200); });
chrome.tabs.onActivated.addListener(({ tabId }) => soon(tabId, '', 200));
chrome.tabs.onRemoved.addListener(id => { clearTimeout(later.get(id)); later.delete(id); checking.delete(id); failedTabs.delete(id); });
// 补丁刚装上（或者后台刚醒）：看一遍已经开着的页面
chrome.tabs.query({}).then(tabs => { for (const t of tabs) if (t.id != null && t.status === 'complete') soon(t.id, t.url, 500); }).catch(() => {});
})();

// The page may ask for library items only. Bridge addresses come from the local panel.
const drawerSites=new Set(['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com','voice.google.com','www.textnow.com','www.snapchat.com','web.snapchat.com','www.pof.com','pof.com']);
const drawerHeaders={'X-Beyond-Media':'1'};
async function drawerFetch(url,timeout=25000,headers=drawerHeaders){
 const r=await fetch(url,{headers,redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(timeout)});
 if(!r.ok)throw Error('媒体服务返回 '+r.status);return r;
}
async function drawerBridgeList(){
 const p='http://127.0.0.1:7790';
 let rows;
 try{rows=(await (await drawerFetch(p+'/api/bt-media-bridges',9000)).json()).bridges;}
 catch{try{rows=(await (await drawerFetch(p+'/api/state',9000,{'X-Signal-Panel':'1'})).json()).accounts.filter(a=>a.running);}
 catch{throw Error('请从指挥舱启动 Signal 控制面板。更新后首次使用请重新打开面板。');}}
 return (rows||[]).flatMap(row=>{try{const u=new URL(row.url);
 if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.username||u.password||Number(u.port)<1024||u.port==='7790')return [];
 return [{name:String(row.name||'Signal').slice(0,60),origin:u.origin}];}catch{return [];}});
}
async function drawerBytes(r,max){
 const type=(r.headers.get('content-type')||'').split(';')[0].toLowerCase();
 if(!['image/jpeg','image/png','image/gif','image/webp','image/avif','video/mp4','video/webm'].includes(type))throw Error('该预览格式暂不可用');
 const reader=r.body.getReader(),parts=[];let size=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('素材超过预览大小限制');}parts.push(value);}}finally{reader.releaseLock();}
 const all=new Uint8Array(size);let offset=0;for(const part of parts){all.set(part,offset);offset+=part.length;}
 let raw='';for(let i=0;i<size;i+=24576)raw+=String.fromCharCode(...all.subarray(i,i+24576));
 return {contentType:type,base64:btoa(raw)};
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
 if(m?.channel!=='bt-drawer-v2'||sender.id!==chrome.runtime.id||sender.frameId!==0||!sender.tab)return;
 let url;try{url=new URL(sender.url);}catch{return;}
 if(url.protocol!=='https:'||!drawerSites.has(url.hostname))return;
 const key='drawer:'+sender.tab.id;
 (async()=>{
   if(m.action==='connect'){const list=await drawerBridgeList();if(!list.length)throw Error('请先在 Signal 控制面板启动一个网页桥，再点重试。');
     await chrome.storage.session.set({[key]:{list,doc:sender.documentId||sender.url,expires:Date.now()+1800000}});
     return {accounts:list.map(b=>b.name)};}
   const session=(await chrome.storage.session.get(key))[key],bridge=session?.list?.[m.account];
   if(!bridge||session.doc!==(sender.documentId||sender.url)||session.expires<Date.now())throw Error('连接已过期，请重新打开媒体栏。');
   const origin=bridge.origin;
   if(m.action==='ocr'){
     if(typeof m.base64!=='string'||m.base64.length>34952536||!/^image\/(png|jpeg|webp|bmp|gif)$/i.test(String(m.contentType||'')))throw Error('图片无效或格式不支持');
     const r=await fetch('http://127.0.0.1:7791/ocr',{method:'POST',headers:{'Content-Type':m.contentType,'X-Beyond-Ocr':'1','Origin':chrome.runtime.getURL('').replace(/\/$/,'')},body:Uint8Array.from(atob(m.base64),c=>c.charCodeAt(0)),redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30000)});
     const data=await r.json().catch(()=>({}));if(!r.ok||!data.ok)throw Error(data.error||'本地 OCR 服务不可用');return {text:String(data.text||'').slice(0,20000)};
   }
   if(m.action==='list'){
     const src=['rg','ph','gp','recent'].includes(m.src)?m.src:'rg',q=String(m.q||'').trim().slice(0,80);
     const offset=Math.min(1200,Math.max(0,Number(m.offset)||0)),route=src==='recent'?'/api/adult-gif/recent':'/api/adult-gif/search?'+new URLSearchParams({src,q,order:'trending',offset:String(offset),limit:'12'});
     const data=await(await drawerFetch(origin+route)).json();
     if(src!=='recent'&&data.sourceQuery!==q)throw Error('搜索结果与关键词不匹配，请重试');
     const items=(data.results||[]).filter(x=>x?.id&&typeof x.id==='string').slice(0,src==='recent'?60:12);
     return {items:items.map(x=>({id:x.id,title:String(x.title||'媒体').slice(0,160),thumb:x.previewKind==='video'?'':x.preview?.url,full:x.full?.url||x.preview?.url})),more:!!data.more,warning:data.queryWarning||''};}
   if(m.action==='preview'){
     const src=new URL(String(m.url));
     if(src.protocol!=='https:'||src.username||src.password)throw Error('预览地址无效');
     // The bridge validates provider CDN hosts and follows only approved redirects.
     const r=await drawerFetch(origin+'/api/adult-gif/preview?url='+encodeURIComponent(src.href));
     return drawerBytes(r,m.small?2*1024*1024:25*1024*1024);}
   if(m.action==='file'&&/^[a-zA-Z0-9_-]{1,80}$/.test(m.id)&&['gif','video'].includes(m.format)){
     return (await drawerFetch(origin+'/api/picker/file?'+new URLSearchParams({id:m.id,format:m.format}),115000)).json();}
   throw Error('不支持的媒体操作');
 })().then(value=>reply({ok:true,value}),e=>reply({ok:false,error:e.message}));return true;
});
chrome.tabs.onRemoved.addListener(id=>{void chrome.storage.session.remove('drawer:'+id);});
