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
  ['earthquake.usgs.gov', '/fdsnws/event/1/query'],
  ['api.weather.gov', '/alerts/active'],
  ['news.google.com', '/rss/search'],
  ['edge.microsoft.com', '/translate/translatetext']
]);
const GET_HOSTS = new Set(['translate.googleapis.com','geocoding-api.open-meteo.com','api.open-meteo.com','earthquake.usgs.gov','api.weather.gov','news.google.com']);
const WEATHER_HOSTS = new Set(['geocoding-api.open-meteo.com','api.open-meteo.com','earthquake.usgs.gov','api.weather.gov','news.google.com']);
const HEADER_NAMES = new Set(['accept','user-agent','authorization','content-type','x-api-key','x-goog-api-key','anthropic-version']);
function isAllowedEndpoint(url, method) {
  // 腾讯混元本地模型（指挥舱在本机 8991 端口启动的 llama-server）：只放行 /v1/chat/completions，且只允许 POST。
  if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '8991' && !url.username && !url.password && !url.hash) {
    return method === 'POST' && url.pathname === '/v1/chat/completions' && !url.search;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.href.length > 8192) return false;
  // 微软免费翻译：Edge 浏览器自带翻译现在用的接口（旧的“先取令牌”接口 edge.microsoft.com/translate/auth 和
  // api-edge.cognitive.microsofttranslator.com 微软已停用）。只允许带固定参数的 POST；from 留空 = 自动识别，原文明确是中文时是 zh-Hans。
  if (url.hostname === 'edge.microsoft.com') return method === 'POST' && url.pathname === '/translate/translatetext' && /^\?from=(?:[A-Za-z-]{2,10})?&to=[A-Za-z-]{2,10}&isEnterpriseClient=false$/.test(url.search);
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
