// Optional RedGIFs extension. No bridge, Signal, or filesystem dependencies.
// RedGIFs /v2 is an unofficial interface and may change or restrict usage.
const API = 'https://api.redgifs.com/v2';
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  accept: 'application/json',
  referer: 'https://www.redgifs.com/',
};
export const ADULT_MEDIA_LIMIT = 20 * 1024 * 1024;
const TERM_MAP = new Map([
  ['撩骚', 'tease'], ['调情', 'flirty'], ['情色', 'erotic'], ['成人', 'adult'], ['色情', 'porn'],
  ['做爱', 'sex'], ['性爱', 'sex'], ['爱爱', 'sex'], ['口交', 'blowjob'], ['舔', 'licking'],
  ['接吻', 'kissing'], ['舌吻', 'french kiss'], ['内衣', 'lingerie'], ['丝袜', 'stockings'],
  ['黑丝', 'black stockings'], ['巨乳', 'big tits'], ['大奶', 'big tits'], ['奶子', 'tits'],
  ['屁股', 'ass'], ['翘臀', 'ass'], ['逼', 'pussy'], ['阴部', 'pussy'], ['鸡巴', 'dick'],
  ['肉棒', 'dick'], ['自慰', 'masturbation'], ['潮吹', 'squirting'], ['射精', 'cum'],
  ['女同', 'lesbian'], ['男同', 'gay'], ['亚洲', 'asian'], ['制服', 'uniform'],
  // Explicit Chinese search labels. Long phrases precede shorter synonyms to prevent collisions.
  ['肛门性交', 'anal'], ['肛交', 'anal'], ['肛门', 'anal'], ['后庭', 'anal'], ['菊花', 'anal'],
  ['后入', 'doggystyle'], ['狗爬式', 'doggystyle'], ['狗趴', 'doggystyle'],
  ['阴茎', 'dick'], ['阴道', 'pussy'], ['乳房', 'tits'], ['乳头', 'nipples'],
  ['大胸', 'big tits'], ['双乳', 'tits'], ['深喉', 'deepthroat'], ['足交', 'footjob'],
  ['脚交', 'footjob'], ['手交', 'handjob'], ['手淫', 'masturbation'],
  ['多人', 'group'], ['三人', 'threesome'], ['情趣', 'sexy'], ['裸露', 'nude'],
  ['裸体', 'nude'], ['反差', 'amateur'], ['诱惑', 'seduction'],
  // Role-play / scenes (adult performers). "学生" maps to uniform/cosplay, never to age terms.
  ['学生装', 'uniform'], ['学生', 'uniform'], ['校服', 'uniform'], ['角色扮演', 'cosplay'], ['护士', 'nurse'], ['女仆', 'maid'],
  ['空姐', 'stewardess'], ['秘书', 'secretary'], ['老师', 'teacher'], ['人妻', 'milf'], ['熟女', 'milf'], ['少妇', 'milf'],
  ['素人', 'amateur'], ['自拍', 'amateur'], ['情侣', 'couple'], ['骑乘', 'riding'], ['颜射', 'facial'], ['内射', 'creampie'],
  ['乳交', 'titfuck'], ['美腿', 'legs'], ['美足', 'feet'], ['高跟', 'heels'], ['比基尼', 'bikini'], ['浴室', 'shower'],
  ['户外', 'outdoor'], ['按摩', 'massage'], ['健身', 'fitness'], ['瑜伽', 'yoga'], ['主播', 'cam'], ['跳舞', 'dance'],

]);

// Hard safety line for every source: nothing that points to minors, and no gore / violence / non-consent.
// Applied to the search text (Chinese and English) and to each result's title / tags.
const BLOCK_CN = /(未成年|萝莉|蘿莉|正太|幼女|幼童|幼儿|幼兒|儿童|兒童|小学|小學|初中|高中|童女|童男|血腥|流血|暴力|强奸|強姦|强暴|迷奸|虐待|酷刑|尸体|屍體|杀人|殺人|分尸|自残)/;
const BLOCK_EN = /\b(teens?|preteens?|kids?|child(?:ren)?|minors?|underage|under-age|loli(?:ta)?|shota|jailbait|gore|gory|blood(?:y)?|violen(?:ce|t)|rape[ds]?|raping|abuse[ds]?|torture[ds]?|snuff|murder|corpse|beheading|non-?consent(?:ual)?)\b/i;
export function blockedAdultText(value) { const s = String(value || ''); return BLOCK_CN.test(s) || BLOCK_EN.test(s); }
const itemText = it => [it?.title, it?.slug, it?.content_description, ...(Array.isArray(it?.tags) ? it.tags : [])].filter(Boolean).join(' ');
export function normalizeAdultQuery(raw) {
  const source = String(raw || '').trim().slice(0, 80);
  if (!source) return { source, translated: '' };
  let translated = source.toLowerCase();
  for (const [cn, en] of TERM_MAP) translated = translated.replaceAll(cn, ` ${en} `);
  translated = translated.replace(/[，、；;|/]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/[\u3400-\u9fff]/u.test(translated)) return {source, translated};
  // Unrecognized Chinese words are kept; no external paid translator dependency.
  return {source, translated};
}
export function isRedgifsHost(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && (u.hostname === 'redgifs.com' || u.hostname.endsWith('.redgifs.com'))
      && !u.username && !u.password && !u.port;
  } catch { return false; }
}
// R6：多来源。每个来源只允许它自己的媒体主机（预览代理和下载都只认这些，防止变成开放代理）
const SOURCE_HOSTS = {
  rg: ['redgifs.com'], gp: ['giphy.com'],
  ph: ['pornhub.com', 'phncdn.com'],
};
export function adultHostSource(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    for (const [src, hosts] of Object.entries(SOURCE_HOSTS)) if (hosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h))) return src;
  } catch {}
  return null;
}
function validGifId(id) {return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);}
function usableUrl(url) {return typeof url === 'string' && !!adultHostSource(url);}
const REFERER = { rg: 'https://www.redgifs.com/', ph: 'https://www.pornhub.com/', gp: 'https://giphy.com/' };
const refererFor = url => REFERER[adultHostSource(url)] || HEADERS.referer;
export function redgifsPreview(item) {
  if (!item || !validGifId(item.id)) return null;
  const urls = item.urls || {};
  const imagePreviews = [...new Set([urls.thumbnail, urls.poster, urls.vthumbnail].filter(usableUrl))];
  const full = [urls.sd, urls.hd, urls.gif, imagePreviews[0]].find(usableUrl);
  if (!full) return null;
  const preview = imagePreviews[0] || full;
  const w = Number(item.width) || 0, h = Number(item.height) || 0;
  return {
    id: item.id,
    title: String(item.title || item.slug || '').slice(0, 140),
    kind: /\.(?:mp4|webm)(?:[?#]|$)/i.test(full) ? 'video' : 'image',
    previewKind: /\.(?:mp4|webm)(?:[?#]|$)/i.test(preview) ? 'video' : 'image',
    preview: {url: preview, w, h}, previewAlternates: imagePreviews.slice(1,3).filter(u => /\.(?:jpe?g|png|gif|webp|avif)(?:[?#]|$)/i.test(u)),
    full: {url: full, w, h},
  };
}
function typeOfMedia(contentType, url) {
  const type = String(contentType || '').split(';', 1)[0].trim().toLowerCase();
  if (['video/mp4', 'video/webm', 'image/gif', 'image/webp', 'image/jpeg', 'image/png', 'image/avif'].includes(type)) return type;
  if (/\.mp4(?:[?#]|$)/i.test(url)) return 'video/mp4';
  if (/\.webm(?:[?#]|$)/i.test(url)) return 'video/webm';
  if (/\.gif(?:[?#]|$)/i.test(url)) return 'image/gif';
  if (/\.webp(?:[?#]|$)/i.test(url)) return 'image/webp';
  if (/\.png(?:[?#]|$)/i.test(url)) return 'image/png';
  if (/\.avif(?:[?#]|$)/i.test(url)) return 'image/avif';
  if (/\.jpe?g(?:[?#]|$)/i.test(url)) return 'image/jpeg';
  return null;
}
function mediaMagicMatches(buf, type) {
  if (type === 'video/mp4') return buf.length > 12 && buf.toString('ascii', 4, 8) === 'ftyp';
  if (type === 'video/webm') return buf.length > 4 && buf.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (type === 'image/gif') return buf.length > 6 && /^GIF8[79]a$/.test(buf.toString('ascii', 0, 6));
  if (type === 'image/png') return buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (type === 'image/jpeg') return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (type === 'image/webp') return buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return false;
}
function outputName(title, type) {
  const slug = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42).replace(/^-+|-+$/g, '') || 'adult-gif';
  const ext = {'video/mp4':'.mp4','video/webm':'.webm','image/gif':'.gif','image/webp':'.webp','image/png':'.png','image/jpeg':'.jpg'}[type];
  return `${slug}${ext}`;
}
function failure(code) { const error = new Error(code); error.code = code; return error; }
async function readLimited(response, maxBytes) {
  const length = Number(response.headers.get('content-length'));
  if (length > maxBytes) {await response.body?.cancel().catch(() => {}); throw failure('adult-media-too-large');}
  if (!response.body?.getReader) throw failure('adult-media-unreadable');
  const reader = response.body.getReader();
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw failure('adult-media-too-large');
      chunks.push(value);
    }
  } catch (error) {await reader.cancel().catch(() => {}); throw error;}
  finally {reader.releaseLock();}
  return Buffer.concat(chunks.map(x => Buffer.from(x)), total);
}
export function createAdultGifService({fetcher = globalThis.fetch, translator = null, maxBytes = ADULT_MEDIA_LIMIT, giphyKey = () => '', recentFile = null, fs = null} = {}) {
  // Search-only translation; never sends chat content or touches the Signal bridge.
  // A bounded in-memory cache prevents repeat translations on every RedGIFs page.
  const translatedSearches = new Map();
  const tagSuggestionCache = new Map();
  const SEARCH_ORDERS = new Set(['trending', 'latest']);
  const stopWords = new Set(['a','an','the','and','or','of','to','in','on','at','by','with','for','from','is','are','this','that','someone','person']);
  // The search endpoint matches RedGIFs tags, not arbitrary English descriptions.
  // When natural-language translation yields no useful tag, offer platform-provided
  // tag suggestions to the user. Never switch to unrelated trending content.
  function suggestionQueries(value) {
    const query = String(value || '').toLowerCase().trim().slice(0, 120);
    if (!query) return [];
    const words = (query.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) || []).filter(x => !stopWords.has(x));
    const phrases = [query];
    if (words.length >= 3) phrases.push(words.slice(-2).join(' '));
    if (words.length >= 2) phrases.push(words[0]);
    return [...new Set(phrases)].filter(x => x.length >= 2).slice(0, 3);
  }
  function cleanSuggestions(data) {
    const suggestions = Array.isArray(data) ? data : Array.isArray(data?.suggestions) ? data.suggestions : Array.isArray(data?.tags) ? data.tags : [];
    const unique = new Set();
    const out = [];
    for (const entry of suggestions) {
      const name = String((typeof entry === 'string' ? entry : entry?.text ?? entry?.name) || '').trim().slice(0, 60);
      if (!name || !/^[a-z0-9][a-z0-9 '\-/&.]{1,59}$/i.test(name) || unique.has(name.toLowerCase())) continue;
      unique.add(name.toLowerCase());
      out.push({name, count:Number.isFinite(Number(entry?.gifs)) ? Math.max(0,Math.floor(Number(entry.gifs))) : null});
      if (out.length >= 8) break;
    }
    return out;
  }
  async function resolveSearchTerms(raw) {
    const normalized = normalizeAdultQuery(raw);
    if (!/[\u3400-\u9fff]/u.test(normalized.translated)) return {...normalized, queryWarning:null};
    if (typeof translator !== 'function') return {...normalized, queryWarning:'translation-unavailable'};
    const key = normalized.translated;
    let entry = translatedSearches.get(key);
    if (!entry || entry.expiresAt < Date.now()) {
      const promise = Promise.resolve().then(() => translator(key)).then(result => {
        const word = String(result || '').trim().replace(/\s+/g,' ').slice(0,120);
        // An untranslated Han phrase must never become a tag search or default trending.
        if (!word || /[\u3400-\u9fff]/u.test(word) || !/[a-z]/i.test(word)) throw Error('translation-unavailable');
        return word;
      });
      entry = {promise, expiresAt:Date.now() + 30 * 60 * 1000};
      translatedSearches.set(key,entry);
      // Do not grow indefinitely with arbitrary searches.
      if (translatedSearches.size > 100) translatedSearches.delete(translatedSearches.keys().next().value);
    }
    try {return {source:normalized.source,translated:await entry.promise, queryWarning:null};}
    catch {
      // Do not cache a failed translation; next manual search can retry.
      if (translatedSearches.get(key) === entry) translatedSearches.delete(key);
      return {...normalized, queryWarning:'translation-unavailable'};
    }
  }

  let token = '', tokenUntil = 0, tokenPending = null;
  async function getToken(refresh = false) {
    if (!refresh && token && Date.now() < tokenUntil) return token;
    if (tokenPending) return tokenPending;
    tokenPending = (async () => {
      const response = await fetcher(`${API}/auth/temporary`, {
        headers: HEADERS, signal: AbortSignal.timeout(10000), redirect: 'error',
      });
      if (!response.ok) throw failure(`redgifs-auth-${response.status}`);
      const data = await response.json();
      if (typeof data?.token !== 'string' || data.token.length < 10) throw failure('redgifs-auth-invalid');
      token = data.token; tokenUntil = Date.now() + 25 * 60 * 1000;
      return token;
    })();
    try { return await tokenPending; } finally { tokenPending = null; }
  }
  async function json(endpoint, retry = true) {
    const bearer = await getToken();
    const response = await fetcher(`${API}${endpoint}`, {
      headers: {...HEADERS, authorization: `Bearer ${bearer}`},
      signal: AbortSignal.timeout(12000), redirect: 'error',
    });
    if ((response.status === 401 || response.status === 403) && retry) {
      token = ''; tokenUntil = 0;
      return json(endpoint, false);
    }
    if (!response.ok) throw failure(`redgifs-${response.status}`);
    return response.json();
  }
  async function suggest(rawQuery) {
    const resolved = await resolveSearchTerms(rawQuery);
    if (resolved.queryWarning || !resolved.translated) return {...resolved, suggestions:[]};
    const key = resolved.translated.toLowerCase();
    let entry = tagSuggestionCache.get(key);
    if (!entry || Date.now() >= entry.expiresAt) {
      const promise = (async () => {
        for (const phrase of suggestionQueries(key)) {
          try {
            const data = await json(`/search/suggest?query=${encodeURIComponent(phrase)}`);
            const suggestions = cleanSuggestions(data);
            if (suggestions.length) return suggestions;
          } catch { /* optional suggestions cannot break the normal GIF search */ }
        }
        return [];
      })();
      entry = {promise, expiresAt: Date.now() + 10 * 60 * 1000};
      tagSuggestionCache.set(key, entry);
      if (tagSuggestionCache.size > 80) tagSuggestionCache.delete(tagSuggestionCache.keys().next().value);
    }
    return {...resolved, suggestions:await entry.promise};
  }
  function matchesQuery(text,query) {
    const words = value => String(value||'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
    const tags=new Set(words(text));
    return words(query).every(term=>tags.has(term));
  }
  async function search(rawQuery, limit = 30, offset = 0, order = 'trending') {
    order = SEARCH_ORDERS.has(order) ? order : 'trending';
    limit = Math.min(30, Math.max(1, Math.floor(Number(limit) || 30)));
    offset = Math.min(limit * 49, Math.max(0, Math.floor(Number(offset) || 0)));
    const page = Math.floor(offset / limit) + 1;
    const {source,translated,queryWarning} = await resolveSearchTerms(rawQuery);
    if (blockedAdultText(source) || blockedAdultText(translated)) return {
      ok:true,results:[],count:0,page,pages:0,total:0,more:false,
      sourceQuery:source,translatedQuery:'',queryWarning:'blocked-term',order,poweredBy:'RedGIFs',
    };
    // RedGIFs searches by English tags. Never silently request trending content
    // when Chinese translation is unavailable.
    if (queryWarning) return {
      ok:true,results:[],count:0,page,pages:0,total:0,more:false,
      sourceQuery:source,translatedQuery:'',queryWarning,order,poweredBy:'RedGIFs',
    };
    const params = new URLSearchParams({type:'g',count:String(limit),page:String(page),order});
    if (translated) params.set('tags',translated);
    const data = await json(`/gifs/search?${params}`);
    const list = Array.isArray(data?.gifs) ? data.gifs : [];
    const results = list.filter(it => !blockedAdultText(itemText(it)) && matchesQuery(itemText(it),translated)).map(redgifsPreview).filter(Boolean);
    // RedGIFs is an undocumented API. Some deployments return short pages even
    // when more pages exist. Never infer exhaustion merely from count<limit.
    const pagesRaw = Number(data?.pages);
    const totalRaw = Number(data?.total);
    const pages = Number.isFinite(pagesRaw) && pagesRaw > 0 ? Math.floor(pagesRaw) : null;
    const total = Number.isFinite(totalRaw) && totalRaw > 0 ? Math.floor(totalRaw) : null;
    const more = list.length > 0 && page < 50 && (
      pages !== null ? page < pages : total !== null ? page * limit < total : true
    );
    return {
      ok:true,results,count:list.length,page,pages,total,more,
      sourceQuery:source,translatedQuery:translated,order,poweredBy:'RedGIFs',
    };
  }
  async function fetchApprovedMedia(url) {
    let current = url;
    for (let i=0; i<4; i++) {
      if (!usableUrl(current)) throw failure('adult-media-bad-host');
      const response = await fetcher(current, {
        headers: {'user-agent':HEADERS['user-agent'], referer:refererFor(current)},
        signal:AbortSignal.timeout(60000), redirect:'manual',   // R6.2：Pornhub 动图常有好几 MB，18 秒在慢网络上不够
      });
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) throw failure('adult-media-bad-redirect');
        current = new URL(location, current).href;
        continue;
      }
      if (!response.ok) throw failure(`adult-media-http-${response.status}`);
      const type = typeOfMedia(response.headers.get('content-type'), current);
      if (!type) {await response.body?.cancel().catch(() => {}); throw failure('adult-media-bad-type');}
      const bytes = await readLimited(response, maxBytes);
      if (!mediaMagicMatches(bytes, type)) throw failure('adult-media-invalid-data');
      return {bytes,type};
    }
    throw failure('adult-media-redirect-loop');
  }
  // Proxy media previews through the local bridge: RedGIFs CDNs may deny direct
  // browser embeds. Strict host and redirect validation prevent open-proxy/SSRF.
  async function preview(url, range = '') {
    if (!usableUrl(url) || url.length > 4096) throw failure('adult-preview-bad-url');
    const match = typeof range === 'string' && /^bytes=(\d+)-(\d*)$/.exec(range.trim());
    let safeRange = '';
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : start + 2 * 1024 * 1024 - 1;
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start && start < 1024 * 1024 * 1024) {
        safeRange = `bytes=${start}-${Math.min(end, start + 2 * 1024 * 1024 - 1)}`;
      }
    }
    let current = url;
    for (let i = 0; i < 4; i++) {
      if (!usableUrl(current)) throw failure('adult-preview-bad-host');
      // R6.2：只限“多久开始回数据”（15 秒）；数据流慢慢来不再整体 18 秒就掐断——Pornhub 的动图大，网络慢时以前常在半路被掐。
      // 传输中途多久没数据由 server.js 管（idle 20 秒），浏览器关掉预览时也会立刻停掉上游下载。
      const controller = new AbortController();
      const headTimer = setTimeout(() => controller.abort(), 15000);
      let response;
      try {
        response = await fetcher(current, {
          headers: {
            'user-agent': HEADERS['user-agent'], referer: refererFor(current),
            ...(safeRange ? {range: safeRange} : {}),
          },
          signal: controller.signal, redirect: 'manual',
        });
      } finally { clearTimeout(headTimer); }
      if ([301,302,303,307,308].includes(response.status)) {
        const redirect = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!redirect) throw failure('adult-preview-bad-redirect');
        current = new URL(redirect,current).href;
        continue;
      }
      if (![200,206].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        throw failure(`adult-preview-http-${response.status}`);
      }
      const type = typeOfMedia(response.headers.get('content-type'),current);
      if (!type || !/^(?:image|video)\//.test(type)) {
        await response.body?.cancel().catch(() => {});
        throw failure('adult-preview-bad-type');
      }
      // 上游不认分段请求、直接回整个文件（200）时，按整个文件的上限放行，不再当成“太大”报错
      const maxBytes = safeRange && response.status === 206 ? 3 * 1024 * 1024 : type.startsWith('image/') ? 5 * 1024 * 1024 : 20 * 1024 * 1024;
      const lengthHeader = response.headers.get('content-length');
      const length = lengthHeader === null ? null : Number(lengthHeader);
      if (length !== null && Number.isFinite(length) && length > maxBytes) {
        await response.body?.cancel().catch(() => {});
        throw failure('adult-preview-too-large');
      }
      if (!response.body) throw failure('adult-preview-no-body');
      return {
        response, type, maxBytes, status: response.status,
        contentLength: length !== null && Number.isSafeInteger(length) && length >= 0 ? length : null,
        contentRange: response.status === 206 ? response.headers.get('content-range') : null,
        abort: () => controller.abort(),
      };
    }
    throw failure('adult-preview-redirect-loop');
  }
  async function media(id) {
    if (!validGifId(id)) throw failure('bad-id');
    const data = await json(`/gifs/${encodeURIComponent(id)}`);
    const meta = data?.gif || data;
    const urls = meta?.urls || {};
    // Prefer smaller mp4, then hd and fallback. Never trust arbitrary client URL.
    const candidates = [urls.sd,urls.hd,urls.gif].filter(usableUrl);
    if (!candidates.length) throw failure('no-rendition');
    let lastError;
    for (const url of [...new Set(candidates)]) {
      try {
        const file = await fetchApprovedMedia(url);
        return {fileName:outputName(meta?.title,file.type),contentType:file.type,base64:file.bytes.toString('base64'),
          width:Number(meta?.width)||undefined,height:Number(meta?.height)||undefined};
      } catch (err) {
        lastError = err;
        // Invalid host/redirect/data must never be bypassed by retrying another link.
        if (['adult-media-bad-host','adult-media-bad-redirect','adult-media-redirect-loop','adult-media-invalid-data'].includes(err.code)) break;
      }
    }
    throw lastError || failure('adult-media-unavailable');
  }
  // ---------------- R6：更多来源（Pornhub GIF / GIPHY R 级）+ 常用 ----------------
  // id 带来源前缀：ph- / gp-（RedGIFs 的 id 只有字母，不带前缀）。搜到的条目在服务器里记一会儿，发送时按 id 找回原地址；
  // 发出去的记进“常用”（存在网页桥目录的 adult-gif-recent.json，最多 120 条），以后从常用里点就能再发。
  const items = new Map();   // id -> {src,title,preview,full,kind,previewKind,w,h}
  function keep(item) { items.set(item.id, item); if (items.size > 3000) items.delete(items.keys().next().value); return item; }
  const empty = (src, extra = {}) => ({ok:true, results:[], count:0, page:1, pages:0, total:0, more:false, poweredBy:src, ...extra});
  const isVid = u => /\.(?:mp4|webm)(?:[?#]|$)/i.test(u || '');
  function pack(src, id, title, preview, full, w, h) {
    if (!validGifId(id) || !usableUrl(full) || (preview && !usableUrl(preview))) return null;
    if (blockedAdultText(title)) return null;
    return keep({id, src, title:String(title || '').slice(0, 140), kind: isVid(full) ? 'video' : 'image', previewKind: isVid(preview || full) ? 'video' : 'image',
      preview:{url: preview || full, w, h}, previewAlternates:[], full:{url: full, w, h}});
  }
  async function getJson(url) {
    const r = await fetcher(url, {headers:{'user-agent':HEADERS['user-agent'], accept:'application/json'}, signal:AbortSignal.timeout(12000), redirect:'follow'});
    if (!r.ok) throw failure('adult-src-http-' + r.status);
    return r.json();
  }
  // GIPHY：官方接口，R 级（性感 / 挑逗为主，不露骨）。用网页桥已经保存的 GIPHY 密钥
  async function giphySearch(q, limit, offset) {
    const key = giphyKey(); if (!key) return empty('GIPHY', {queryWarning:'giphy-key-missing'});
    const base = 'https://api.giphy.com/v1/gifs/';
    const data = await getJson(q ? `${base}search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}&rating=r&lang=en`
      : `${base}trending?api_key=${encodeURIComponent(key)}&limit=${limit}&offset=${offset}&rating=r`);
    const list = Array.isArray(data?.data) ? data.data : [];
    const results = list.map(g => { const im = g.images || {}; const fw = im.fixed_width || {}, o = im.original || {};
      return pack('gp', 'gp-' + g.id, g.title, fw.webp || fw.url || o.url, o.mp4 || o.url, Number(o.width) || 0, Number(o.height) || 0); }).filter(Boolean);
    const total = Number(data?.pagination?.total_count) || 0;
    return {ok:true, results, count:list.length, page:Math.floor(offset / limit) + 1, pages:null, total, more:list.length > 0 && offset + list.length < Math.min(total || 4999, 4999), poweredBy:'GIPHY'};
  }
  async function giphyResolve(id) {
    const key = giphyKey(); if (!key) throw failure('giphy-key-missing');
    const g = (await getJson(`https://api.giphy.com/v1/gifs/${encodeURIComponent(id.slice(3))}?api_key=${encodeURIComponent(key)}`))?.data;
    const o = g?.images?.original || {};
    return pack('gp', id, g?.title, g?.images?.fixed_width?.webp || o.url, o.mp4 || o.url, Number(o.width) || 0, Number(o.height) || 0);
  }
  // Tenor：谷歌 2026-06-30 关掉了对外接口，不再接入
  // Pornhub GIF：没有公开接口，读它的 GIF 搜索页（带“已满 18 岁”的 cookie）。页面改版会失效，失败时在面板里提示
  const PH_HEADERS = {'user-agent':HEADERS['user-agent'], accept:'text/html', cookie:'age_verified=1; accessAgeDisclaimerPH=1; platform=pc', referer:'https://www.pornhub.com/'};
  async function getHtml(url) {
    const r = await fetcher(url, {headers:PH_HEADERS, signal:AbortSignal.timeout(15000), redirect:'follow'});
    if (!r.ok) throw failure('pornhub-http-' + r.status);
    return r.text();
  }
  const decodeHtml = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  // R6.1：每条只在它自己的那一块 HTML 里找图片、编号和标题。
  // 以前在前后 4000 个字符里找“第一个”封面图，常常拿到前一条的封面：列表里看到的和点进去播放的不是同一个。
  // 现在：编号取自视频地址本身；封面必须在同一块里、而且和视频是同一个编号，否则列表里直接用视频本身预览（保证一致）。
  // media.44：每条动图在哪个列表里。页面顶部的导航菜单（ul.dropdownPhotosList / gifsMenuItems）每页都放着几条热门动图，
  // 不是本页内容：以前一起读进来，搜什么都混着同样那几条。搜索页只认结果列表 ul.gifsSearch
  // 某个 class 的 <ul> 在页面里从哪到哪（数着里面嵌套的 <ul>，找到它自己的 </ul>：结果列表里的广告块也有小列表）
  function ulRanges(html, cls) {
    const out = [], open = new RegExp('<ul\\b[^>]*\\sclass="[^"]*\\b' + cls + '\\b[^"]*"[^>]*>', 'g'); let m;
    while ((m = open.exec(html))) {
      const tag = /<(\/?)ul\b[^>]*>/gi; tag.lastIndex = m.index + m[0].length;
      let depth = 1, t = null;
      while (depth && (t = tag.exec(html))) depth += t[1] ? -1 : 1;
      out.push([m.index, depth || !t ? html.length : t.index]);
    }
    return out;
  }
  const inside = (ranges, at) => ranges.some(([a, b]) => at > a && at < b);
  function parsePornhub(html) {
    const out = [], seenIds = new Set();
    const menus = [...ulRanges(html, 'dropdownPhotosList'), ...ulRanges(html, 'gifsMenuItems')], results = ulRanges(html, 'gifsSearch');
    const re = /data-mp4="([^"]+)"/g; let m;
    while ((m = re.exec(html))) {
      if (inside(menus, m.index) || (results.length && !inside(results, m.index))) continue;
      const mp4 = decodeHtml(m[1]);
      const liStart = html.lastIndexOf('<li', m.index), next = html.indexOf('<li', m.index);
      const start = liStart >= 0 && m.index - liStart < 4000 ? liStart : Math.max(0, m.index - 1200);
      const block = html.slice(start, next > m.index && next - m.index < 4000 ? next : m.index + 1200);
      const idm = /\/(\d{3,12})[a-z]?\.(?:mp4|webm)(?:[?#]|$)/.exec(mp4) || /\/gif\/(\d{3,12})/.exec(block);
      if (!idm || seenIds.has(idm[1])) continue;
      const id = idm[1]; seenIds.add(id);
      const webm = /data-webm="([^"]+)"/.exec(block);
      let poster = '';
      for (const pm of block.matchAll(/(?:data-poster|poster|data-src|data-thumb_url|src)="(https:\/\/[^"]+\.(?:jpe?g|gif|webp))"/g)) {
        const u = decodeHtml(pm[1]); if (u.includes(id)) { poster = u; break; }
      }
      const title = /(?:alt|title|data-gif-title)="([^"]{1,200})"/.exec(block);
      out.push({id, mp4, webm: webm ? decodeHtml(webm[1]) : '', poster, title: title ? decodeHtml(title[1]) : ''});
    }
    return out;
  }
  // media.44：搜索页单独读。搜不到时 Pornhub 回 404 + “No Results Found”，页面上还放着一批不相干的热门动图
  async function getSearchHtml(url) {
    const r = await fetcher(url, {headers:PH_HEADERS, signal:AbortSignal.timeout(15000), redirect:'follow'});
    if (r.status === 404) return {status:404, html:await r.text()};
    if (!r.ok) throw failure('pornhub-http-' + r.status);
    return {status:r.status, html:await r.text()};
  }
  async function pornhubSearch(q, limit, offset, order) {
    const page = Math.floor(offset / limit) + 1;
    let html, counted = null;
    if (q) {
      const got = await getSearchHtml(`https://www.pornhub.com/gifs/search?search=${encodeURIComponent(q)}&page=${page}`);
      // 搜不到：页面上那批热门动图不是搜索结果，一条也不显示
      if (got.status === 404 || /No Results Found/i.test(got.html)) return {ok:true, results:[], count:0, page, pages:0, total:0, more:false, poweredBy:'Pornhub'};
      html = got.html;
      // 真正的结果页带“Showing 1-37 of 611416”这样的计数：结果是 Pornhub 自己按相关度搜出来的，标题里往往没有搜索词。
      // 以前按标题筛，几乎全被筛掉（搜 blowjob 显示 0 条）。认不出是结果页时，才退回按标题筛（宁可少，不放不相干的）
      const c = /Showing\s+\d+\s*-\s*\d+\s+of\s+([\d,]+)/i.exec(html);
      counted = c ? Number(c[1].replace(/,/g, '')) || 0 : null;
    } else {
      html = await getHtml(`https://www.pornhub.com/gifs${order === 'latest' ? '?o=mr&' : '?'}page=${page}`);
    }
    let list = parsePornhub(html), relaxedQuery = '';
    if (!list.length && !/gif/i.test(html)) throw failure('pornhub-unreadable');
    if (q && counted === null) list = list.filter(item => matchesQuery(item.title,q));
    const results = list.map(x => {
      const it = pack('ph', 'ph-' + x.id, x.title, x.poster || x.mp4, x.mp4 || x.webm, 0, 0);
      if (it && x.webm && x.mp4 && usableUrl(x.webm)) it.fullAlternates = [x.webm];   // mp4 打不开时预览改试 webm
      return it;
    }).filter(Boolean);
    return {ok:true, results, count:list.length, page, pages:null, total:null, more:list.length > 0 && page < 50 && !relaxedQuery, poweredBy:'Pornhub', ...(relaxedQuery ? {relaxedQuery} : {})};
  }
  async function pornhubResolve(id) {
    const html = await getHtml(`https://www.pornhub.com/gif/${id.slice(3)}`);
    const one = parsePornhub(html).find(x => 'ph-' + x.id === id);   // 只认编号对得上的，不拿页面上“相关推荐”里的别的动图凑数
    const og = /<meta[^>]+property="og:video(?::url)?"[^>]+content="([^"]+)"/.exec(html);
    const ogUrl = og ? decodeHtml(og[1]) : '';
    const full = one?.mp4 || (ogUrl.includes(id.slice(3)) ? ogUrl : '');
    return pack('ph', id, one?.title, one?.poster || full, full, 0, 0);
  }
  const SOURCES = {
    gp: {search: giphySearch, resolve: giphyResolve, label: 'GIPHY'},
    ph: {search: pornhubSearch, resolve: pornhubResolve, label: 'Pornhub'},
  };
  async function searchAny(src, rawQuery, limit = 30, offset = 0, order = 'trending') {
    if (!SOURCES[src]) return search(rawQuery, limit, offset, order);
    limit = Math.min(30, Math.max(1, Math.floor(Number(limit) || 30)));
    offset = Math.min(limit * 49, Math.max(0, Math.floor(Number(offset) || 0)));
    const {source, translated, queryWarning} = await resolveSearchTerms(rawQuery);
    const base = {sourceQuery:source, translatedQuery:translated, order:SEARCH_ORDERS.has(order) ? order : 'trending'};
    if (blockedAdultText(source) || blockedAdultText(translated)) return {...empty(SOURCES[src].label), ...base, translatedQuery:'', queryWarning:'blocked-term'};
    if (queryWarning) return {...empty(SOURCES[src].label), ...base, translatedQuery:'', queryWarning};
    const r = await SOURCES[src].search(translated, limit, offset, base.order);
    if (translated && src === 'gp') {
      const results=r.results.filter(item=>matchesQuery(item.title,translated));
      return {...r,...base,results};
    }
    return {...r, ...base};
  }
  // ---- 常用
  let recentList = null;
  function loadRecent() {
    if (recentList) return recentList;
    recentList = [];
    try { if (fs && recentFile) { const d = JSON.parse(fs.readFileSync(recentFile, 'utf8')); if (Array.isArray(d)) recentList = d.filter(x => x && validGifId(x.id) && usableUrl(x.full?.url)).slice(0, 120).map(fixPhPreview); } } catch {}
    return recentList;
  }
  function saveRecent() {
    if (!fs || !recentFile) return;
    try { const tmp = recentFile + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(recentList)); fs.renameSync(tmp, recentFile); } catch {}
  }
  // R6.1：旧版记下的 Pornhub 常用，封面可能是隔壁那条的：封面和视频编号对不上就改用视频本身预览（发出去的一直是视频那条，没变）
  function fixPhPreview(x) {
    if (x.src !== 'ph') return x;
    const n = /\/(\d{3,12})[a-z]?\.(?:mp4|webm)(?:[?#]|$)/.exec(x.full.url)?.[1];
    if (!n || String(x.preview?.url || '').includes(n)) return x;
    return {...x, preview: {...x.full}, previewKind: 'video'};
  }
  function remember(id) {
    const it = items.get(id); if (!it) return false;
    const list = loadRecent().filter(x => x.id !== id);
    list.unshift({...it, usedAt: Date.now()}); recentList = list.slice(0, 120); saveRecent(); return true;
  }
  function recent() { return {ok:true, results: loadRecent().filter(x => !blockedAdultText(x.title)).map(x => keep({...x})), more:false, poweredBy:'常用'}; }
  function forget(id) { const before = loadRecent().length; recentList = loadRecent().filter(x => x.id !== id); if (recentList.length !== before) saveRecent(); return true; }
  async function mediaAny(id) {
    if (!validGifId(id)) throw failure('bad-id');
    const src = /^(gp|ph)-/.exec(id)?.[1];
    if (!src) { const r = await media(id); if (!items.has(id)) { const rec = loadRecent().find(x => x.id === id); if (rec) keep(rec); } return r; }
    let it = items.get(id) || loadRecent().find(x => x.id === id);
    if (!it) it = await SOURCES[src].resolve(id);
    if (!it) throw failure('adult-media-unavailable');
    keep(it);
    const file = await fetchApprovedMedia(it.full.url);
    return {fileName: outputName(it.title || src, file.type), contentType: file.type, base64: file.bytes.toString('base64'), width: it.full.w || undefined, height: it.full.h || undefined};
  }
  // RedGIFs 搜到的条目也记下来，发出去才能进常用
  async function searchKeep(...a) { const r = await searchAny(...a); for (const x of r.results || []) keep({src: x.src || 'rg', ...x}); return r; }
  return {search: (q, l, o, ord, src = 'rg') => searchKeep(src, q, l, o, ord), suggest, media: mediaAny, preview, remember, recent, forget, sources: () => ({gp: !!giphyKey(), ph: true, rg: true})};
}
