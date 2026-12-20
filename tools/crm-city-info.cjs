const fs = require('node:fs');
const path = require('node:path');

// 客户跟进：按客户自己说的城市（手动填的“城市”）看当地情况，点了才查：
// - 当地时间（没选时区时按城市自动填上）、天气和今明两天最高最低温
// - 极端天气：美国用国家气象局（NWS）的官方预警；其他地方按天气预报提示（暴雨、大风、高温、严寒、雷暴、大雪），写明不是官方预警
// - 地震：美国地质调查局（USGS）公开数据，最近 7 天、300 公里内、4 级以上
// - 新闻：Google 新闻搜这个城市最近 7 天的标题，点开看原文
// 只把城市名和坐标发给这些公开服务；不定位客户、不看监控。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/crm-city-info.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const HELPERS = fs.readFileSync(path.join(__dirname,'assets/city-view.js'),'utf8')+`
    // ===== 客户所在地：时间、天气、预警、地震、新闻（点了才查，30 分钟缓存）=====
    const crmCityCache = new Map();
    function crmGet(url, headers) {
        return new Promise(resolve => GM.xmlHttpRequest({ method: 'GET', url, timeout: 12000, headers: headers || {},
            onload(r) { resolve(r.status >= 200 && r.status < 300 ? r.responseText : null); }, onerror() { resolve(null); }, ontimeout() { resolve(null); } }));
    }
    const crmJson = async (url, headers) => { const t = await crmGet(url, headers); try { return t ? JSON.parse(t) : null; } catch { return null; } };
    function crmKm(a, b, c, d) { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); }
    async function crmCityInfo(city) {
        const k = city.toLowerCase(), hit = crmCityCache.get(k);
        if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.v;
        // 中文地名用来显示，英文地名用来搜新闻（以前拿“麻薩諸塞州”这种中文名去搜英文新闻，总是“没有找到”）
        const [zh, en] = await Promise.all([
            crmJson('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(city) + '&count=1&language=zh'),
            crmJson('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(city) + '&count=1&language=en')]);
        const geo = zh?.results?.[0], geoEn = en?.results?.[0] || geo;
        if (!geo) return null;
        const lat = geo.latitude, lon = geo.longitude, v = { place: [geo.name, geo.admin1, geo.country].filter(Boolean).join('，'), tz: geo.timezone || '', us: geo.country_code === 'US', lat, lon };
        const [wx, quakes, alerts, rss] = await Promise.all([
            crmJson('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon + '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_gusts_10m_max&forecast_days=3&timezone=auto'),
            crmJson('https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=' + lat + '&longitude=' + lon + '&maxradiuskm=300&minmagnitude=4&orderby=time&limit=5&starttime=' + new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)),
            v.us ? crmJson('https://api.weather.gov/alerts/active?point=' + lat.toFixed(4) + ',' + lon.toFixed(4), { 'User-Agent': 'BeyondCommander (follow-up panel)', Accept: 'application/geo+json' }) : Promise.resolve(null),
            // 当地的大事都要（事故、治安、政策、灾害……）：只按城市名搜最近 7 天，不限类别
            crmGet('https://news.google.com/rss/search?q=' + encodeURIComponent('"' + geoEn.name + '"' + (geoEn.admin1 && geoEn.admin1 !== geoEn.name ? ' ' + geoEn.admin1 : '') + ' when:7d') + '&hl=zh-CN&gl=US&ceid=US:zh-Hans'),
        ]);
        if (wx?.current) v.weather = { temp: wx.current.temperature_2m, desc: weatherCodeToText(wx.current.weather_code) };
        const d = wx?.daily;
        if (d?.time) {
            v.days = d.time.slice(0, 2).map((t, i) => ({ day: i ? '明天' : '今天', max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], desc: weatherCodeToText(d.weather_code[i]) }));
            const warn = [];
            d.time.forEach((t, i) => {
                const when = ['今天', '明天', '后天'][i] || t, hit = [];
                if (d.weather_code[i] >= 95) hit.push('雷暴');
                if (d.precipitation_sum[i] >= 50) hit.push('暴雨（' + Math.round(d.precipitation_sum[i]) + ' 毫米）');
                if (d.snowfall_sum[i] >= 10) hit.push('大雪（' + Math.round(d.snowfall_sum[i]) + ' 厘米）');
                if (d.wind_gusts_10m_max[i] >= 75) hit.push('大风（阵风 ' + Math.round(d.wind_gusts_10m_max[i]) + ' 公里/小时）');
                if (d.temperature_2m_max[i] >= 38) hit.push('高温 ' + Math.round(d.temperature_2m_max[i]) + '°C');
                if (d.temperature_2m_min[i] <= -15) hit.push('严寒 ' + Math.round(d.temperature_2m_min[i]) + '°C');
                if (hit.length) warn.push(when + '：' + hit.join('、'));
            });
            v.forecastWarn = warn;
        }
        if (alerts?.features) v.alerts = alerts.features.slice(0, 4).map(f => ({ title: f.properties?.event || '', area: f.properties?.areaDesc || '', until: f.properties?.ends || f.properties?.expires || '' })).filter(a => a.title);
        if (quakes?.features) v.quakes = quakes.features.filter(f => f?.properties && Number.isFinite(f.geometry?.coordinates?.[0]) && Number.isFinite(f.geometry?.coordinates?.[1])).map(f => ({ mag: f.properties.mag, place: f.properties.place || '', time: f.properties.time, url: f.properties.url,
            km: Math.round(crmKm(lat, lon, f.geometry.coordinates[1], f.geometry.coordinates[0])) }));
        if (rss) {
            try {
                const doc = new DOMParser().parseFromString(rss, 'text/xml');
                v.news = [...doc.querySelectorAll('item')].slice(0, 8).map(it => ({ title: it.querySelector('title')?.textContent || '', link: it.querySelector('link')?.textContent || '',
                    source: it.querySelector('source')?.textContent || '', time: Date.parse(it.querySelector('pubDate')?.textContent || '') || 0 }))
                    .filter(n => n.title && /^https:\\/\\//.test(n.link));
            } catch { }
        }
        const foreign=(v.news||[]).filter(n=>!/[一-龥]/.test(n.title));
        if(foreign.length){
            const titles=foreign.map(n=>n.title.replace(/ - [^-]+$/, '').slice(0,160).replace(/[\\r\\n]+/g,' ')).join('\\n');
            const res=await crmJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q='+encodeURIComponent(titles));
            const lines=Array.isArray(res?.[0])?res[0].map(r=>r?.[0]||'').join('').trim().split('\\n'):[];
            if(lines.length===foreign.length)foreign.forEach((n,i)=>{if(/[一-龥]/.test(lines[i]))n.zh=lines[i];});
        }
        crmCityCache.set(k, { at: Date.now(), v });
        return v;
    }
    function crmRenderCity(box, v, tz) {
        box.textContent = '';
        if (!v) { make('div', '没查到这个城市，请核对“城市”里填的名字（可以写英文，例如 Houston, Texas）。', box).className = 'crm-small'; return; }
        const when = ms => { try { return new Date(ms).toLocaleString('zh-CN', { timeZone: tz || undefined, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); } catch { return ''; } };
        const head = (text) => make('div', text, box).className = 'crm-city-h';
        make('div', '📍 ' + v.place, box).className = 'crm-city-place';
        if (v.weather) make('div', '天气：' + v.weather.temp + ' °C' + (v.weather.desc ? ' · ' + v.weather.desc : '') + (v.days ? '　' + v.days.map(x => x.day + ' ' + Math.round(x.min) + '~' + Math.round(x.max) + '°C' + (x.desc ? ' ' + x.desc : '')).join('，') : ''), box);
        head('极端天气');
        if (v.us && v.alerts) {
            if (!v.alerts.length) make('div', '美国国家气象局：当前没有预警', box).className = 'crm-city-ok';
            for (const a of v.alerts) make('div', '⚠ ' + a.title + (a.until ? '（到 ' + when(a.until) + '）' : '') + (a.area ? ' · ' + a.area.slice(0, 80) : ''), box).className = 'crm-city-warn';
        } else if (v.forecastWarn) {
            if (!v.forecastWarn.length) make('div', '未来三天预报里没有极端天气', box).className = 'crm-city-ok';
            for (const w of v.forecastWarn) make('div', '⚠ ' + w, box).className = 'crm-city-warn';
            make('div', '（按天气预报提示，不是当地官方预警）', box).className = 'crm-small';
        } else make('div', '暂时查不到', box).className = 'crm-small';
        head('地震（最近 7 天，300 公里内，4 级以上）');
        if (!v.quakes) make('div', '暂时查不到', box).className = 'crm-small';
        else if (!v.quakes.length) make('div', '没有', box).className = 'crm-city-ok';
        for (const q of v.quakes || []) {
            const a = make('a', q.mag.toFixed(1) + ' 级 · ' + q.place + ' · 距离约 ' + q.km + ' 公里 · ' + when(q.time), box);
            a.href = q.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'crm-city-link' + (q.mag >= 6 ? ' crm-city-warn' : '');
        }
        cityViews(box,v.lat,v.lon);
        head('当地新闻（最近 7 天）');
        if (!v.news) make('div', '暂时查不到', box).className = 'crm-small';
        else if (!v.news.length) make('div', '没有找到', box).className = 'crm-small';
        for (const n of v.news || []) {
            const a = make('a', (n.zh||n.title.replace(/ - [^-]+$/, '')) + (n.source ? ' — ' + n.source : '') + (n.time ? ' · ' + when(n.time) : ''), box);
            a.title=n.title;
            a.href = n.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'crm-city-link';
        }
        make('div', '数据来自 Open-Meteo、美国地质调查局、美国国家气象局和 Google 新闻；只发送城市名和坐标。', box).className = 'crm-small';
    }
`;

const BLOCK = `        {
            const cityBox = make('div', null, secClock); cityBox.className = 'crm-city';
            const cityBtn = make('button', '当地动态：时间、预警、地震、新闻', secClock); cityBtn.type = 'button'; cityBtn.className = 'crm-btn small secondary crm-block';
            cityBtn.addEventListener('click', async () => {
                const city = str(s.contact.city).trim();
                if (!city) { cityBox.textContent = '请先在“城市”里填客户告诉你的城市'; return; }
                cityBtn.disabled = true; cityBox.textContent = '查询中…';
                let v = null;
                try { v = await crmCityInfo(city); } catch { }
                cityBtn.disabled = false;
                if (session !== s || !cityBox.isConnected) return;
                // 没选时区：按城市自动填上，当地时间马上显示
                if (v?.tz && !s.contact.timezone && validTz(v.tz)) {
                    s.contact.timezone = v.tz; touchField(s, 'timezone');
                    if (![...tz.options].some(o => o.value === v.tz)) make('option', v.tz, tz).value = v.tz;
                    tz.value = v.tz; clock();
                }
                crmRenderCity(cityBox, v, s.contact.timezone);
            });
        }
`;

const CSS = `#wa-crm-panel .crm-city { display: grid; gap: 4px; margin-top: 8px; font-size: 12.5px; line-height: 1.5; }
#wa-crm-panel .crm-city:empty { display: none; }
#wa-crm-panel .crm-city-place { font-weight: 600; }
#wa-crm-panel .crm-city-h { margin-top: 6px; font-weight: 600; font-size: 12px; color: var(--c-text2, inherit); }
#wa-crm-panel .crm-city-warn { color: #c2410c; }
#wa-crm-panel .crm-city-ok { color: var(--c-text3); }
#wa-crm-panel .crm-city-link { color: inherit; text-decoration: none; display: block; }
#wa-crm-panel .crm-city-link:hover { text-decoration: underline; }
`;

module.exports = function crmCityInfo(patch) {
  // 后台只放行列出来的接口：加上地震、美国气象预警、Google 新闻（都只读、只允许 GET）
  edit(path.join(patch, 'background/worker.js'), [
    ["  ['api.open-meteo.com', '/v1/forecast'],\n", "  ['api.open-meteo.com', '/v1/forecast'],\n  ['earthquake.usgs.gov', '/fdsnws/event/1/query'],\n  ['api.weather.gov', '/alerts/active'],\n  ['news.google.com', '/rss/search'],\n", "'earthquake.usgs.gov', '/fdsnws"],
    ["const GET_HOSTS = new Set(['translate.googleapis.com','geocoding-api.open-meteo.com','api.open-meteo.com']);",
     "const GET_HOSTS = new Set(['translate.googleapis.com','geocoding-api.open-meteo.com','api.open-meteo.com','earthquake.usgs.gov','api.weather.gov','news.google.com']);", "'earthquake.usgs.gov','api.weather.gov'"],
    ["const WEATHER_HOSTS = new Set(['geocoding-api.open-meteo.com','api.open-meteo.com']);",
     "const WEATHER_HOSTS = new Set(['geocoding-api.open-meteo.com','api.open-meteo.com','earthquake.usgs.gov','api.weather.gov','news.google.com']);", "WEATHER_HOSTS = new Set(['geocoding-api.open-meteo.com','api.open-meteo.com','earthquake"],
    ["const HEADER_NAMES = new Set(['authorization',", "const HEADER_NAMES = new Set(['accept','user-agent','authorization',", "['accept','user-agent',"],
  ]);
  const file = path.join(patch, 'contentscript/wbx-crm.js');
  edit(file, [
    ['    function weatherCodeToText(code) {', HELPERS + '\n    function weatherCodeToText(code) {', 'async function crmCityInfo(city)'],
    ["        make('small', '点击才查询，将城市名称发送给天气服务。请核对返回的地区。', secClock).className = 'crm-small';\n",
     "        make('small', '点击才查询，将城市名称发送给天气服务。请核对返回的地区。', secClock).className = 'crm-small';\n" + BLOCK, "const cityBox = make('div'"],
    ["                    city: g.name,", "                    city: g.name, lat:g.latitude,lon:g.longitude,code:weather.current.weather_code,", "lon:g.longitude,code:"],
    ["        const weatherBtn = make(", "        const cameraBox=make('div',null,secClock);let weatherQuery=0;\\n        const weatherBtn = make(".replace('\\n','\n'), 'const cameraBox='],
    ["            fetchWeather(city, w => {","            const ticket=++weatherQuery;cameraBox.replaceChildren();\n            fetchWeather(city, w => {\n                if(ticket!==weatherQuery||session!==s||!weatherText.isConnected||str(s.contact.city).trim()!==city)return;\n                if(w)cityViews(cameraBox,w.lat,w.lon);","const ticket=++weatherQuery"],
    ["weatherText.textContent = w ? `${w.city}：${w.temp} °C${w.desc ? ' · ' + w.desc : ''}`", "weatherText.textContent = w ? '😇 '+w.city+' · '+cityCondition(w.code)+' · '+w.temp+' °C'", "cityCondition(w.code)"],
    ['#wa-crm-panel .crm-small {', CSS + '#wa-crm-panel .crm-small {', '.crm-city-link {'],
  ]);
};
