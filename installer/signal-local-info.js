// 客户跟进「当地动态」（Signal 网页端）：按客户自己说的城市查当地时间、天气、极端天气、地震、新闻。点了才查，30 分钟缓存。
// 和 WhatsApp 等网页的客户跟进同一套数据：Open-Meteo（地名、天气）、美国国家气象局（美国官方预警）、美国地质调查局（地震）、Google 新闻（当地新闻）。
// 只发送城市名和坐标。
const cache = new Map();
let busy = 0;
const code = c => ({0:'晴',1:'大致晴',2:'局部多云',3:'阴',45:'雾',48:'雾凇',51:'小毛毛雨',53:'毛毛雨',55:'大毛毛雨',61:'小雨',63:'中雨',65:'大雨',66:'冻雨',67:'强冻雨',71:'小雪',73:'中雪',75:'大雪',77:'雪粒',80:'阵雨',81:'强阵雨',82:'暴雨',85:'阵雪',86:'强阵雪',95:'雷暴',96:'雷暴伴冰雹',99:'强雷暴伴冰雹'})[c] || '';
const km = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
const decode = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
export function parseNews(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map(([, item]) => {
    const tag = t => decode((item.match(new RegExp('<' + t + '[^>]*>([\\s\\S]*?)</' + t + '>')) || [])[1] || '');
    return { title: tag('title').replace(/ - [^-]+$/, ''), link: tag('link'), source: tag('source'), time: Date.parse(tag('pubDate')) || 0 };
  }).filter(n => n.title && /^https:\/\//.test(n.link));
}
export async function localInfo(city, fetcher = fetch) {
  if (typeof city !== 'string' || !city.trim() || city.length > 200) throw new Error('请先在“城市”里填客户告诉你的城市');
  city = city.trim();
  const hit = cache.get(city.toLowerCase());
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.value;
  if (busy >= 2) throw new Error('查询繁忙，稍后再试');
  busy++;
  const fetchText = async (url, headers = {}) => {
    try {
      const r = await fetcher(url, { signal: AbortSignal.timeout(12000), redirect: 'follow', headers });
      if (!r.ok) return null;
      const text = await r.text();
      return text.length > 3000000 ? null : text;
    } catch { return null; }
  };
  const json = async (url, headers) => { const t = await fetchText(url, headers); try { return t ? JSON.parse(t) : null; } catch { return null; } };
  try {
    const geoUrl = lang => 'https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({ name: city, count: '1', language: lang });
    const [zh, en] = await Promise.all([json(geoUrl('zh')), json(geoUrl('en'))]);
    const g = zh?.results?.[0], ge = en?.results?.[0] || g;
    if (!g) throw new Error('没查到这个城市，请核对“城市”里填的名字（可以写英文，例如 Houston, Texas）');
    const lat = g.latitude, lon = g.longitude, us = g.country_code === 'US';
    const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    const [wx, quakes, alerts, rss] = await Promise.all([
      json('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ latitude: String(lat), longitude: String(lon), current: 'temperature_2m,weather_code', daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_gusts_10m_max', forecast_days: '3', timezone: 'auto' })),
      json('https://earthquake.usgs.gov/fdsnws/event/1/query?' + new URLSearchParams({ format: 'geojson', latitude: String(lat), longitude: String(lon), maxradiuskm: '300', minmagnitude: '4', orderby: 'time', limit: '5', starttime: since })),
      us ? json('https://api.weather.gov/alerts/active?point=' + lat.toFixed(4) + ',' + lon.toFixed(4), { 'User-Agent': 'BeyondCommander (follow-up panel)', Accept: 'application/geo+json' }) : null,
      fetchText('https://news.google.com/rss/search?' + new URLSearchParams({ q: '"' + ge.name + '"' + (ge.admin1 && ge.admin1 !== ge.name ? ' ' + ge.admin1 : '') + ' when:7d', hl: 'en-US', gl: 'US', ceid: 'US:en' })),
    ]);
    const v = { lat, lon, place: [g.name, g.admin1, g.country].filter(Boolean).join('，'), tz: g.timezone || '', us };
    if (wx?.current) v.weather = { temp: wx.current.temperature_2m, desc: code(wx.current.weather_code) };
    const d = wx?.daily;
    if (Array.isArray(d?.time)) {
      v.days = d.time.slice(0, 2).map((t, i) => ({ day: i ? '明天' : '今天', max: d.temperature_2m_max?.[i], min: d.temperature_2m_min?.[i], desc: code(d.weather_code?.[i]) }));
      v.forecastWarn = d.time.map((t, i) => {
        const hit = [];
        if (d.weather_code?.[i] >= 95) hit.push('雷暴');
        if (d.precipitation_sum?.[i] >= 50) hit.push('暴雨（' + Math.round(d.precipitation_sum?.[i]) + ' 毫米）');
        if (d.snowfall_sum?.[i] >= 10) hit.push('大雪（' + Math.round(d.snowfall_sum?.[i]) + ' 厘米）');
        if (d.wind_gusts_10m_max?.[i] >= 75) hit.push('大风（阵风 ' + Math.round(d.wind_gusts_10m_max?.[i]) + ' 公里/小时）');
        if (d.temperature_2m_max?.[i] >= 38) hit.push('高温 ' + Math.round(d.temperature_2m_max?.[i]) + '°C');
        if (d.temperature_2m_min?.[i] <= -15) hit.push('严寒 ' + Math.round(d.temperature_2m_min?.[i]) + '°C');
        return hit.length ? (['今天', '明天', '后天'][i] || t) + '：' + hit.join('、') : '';
      }).filter(Boolean);
    }
    if (alerts?.features) v.alerts = alerts.features.slice(0, 4).map(f => ({ title: f.properties?.event || '', area: f.properties?.areaDesc || '', until: f.properties?.ends || f.properties?.expires || '' })).filter(a => a.title);
    if (quakes?.features) v.quakes = quakes.features.filter(f => f?.properties && Number.isFinite(f.geometry?.coordinates?.[0]) && Number.isFinite(f.geometry?.coordinates?.[1])).map(f => ({ mag: f.properties.mag, place: f.properties.place || '', time: f.properties.time, url: f.properties.url, km: Math.round(km(lat, lon, f.geometry?.coordinates?.[1], f.geometry?.coordinates?.[0])) }));
    if (rss) v.news = parseNews(rss);
    if (cache.size >= 100) cache.delete(cache.keys().next().value);
    cache.set(city.toLowerCase(), { at: Date.now(), value: v });
    return v;
  } finally { busy--; }
}
