// Each page owns its city caches. The only data the caller supplies
// for a lookup is the city, independent of the contact record.
function createCityInfo(request,make){
    // 只缓存可重新获取的公开资讯。每个缓存最多保留一个定时器，
    // 即使不再切换客户，也会释放已经过期的新闻、天气和预警。
    function recentCities(minutes,limit) {
        const entries = new Map(), ttl = minutes * 60000;
        let timer;
        function sweep() {
            timer = null;
            const now = Date.now();
            let delay = ttl;
            for (const [key, row] of entries) {
                const left = row.expires - now;
                if (left <= 0 || left > ttl) entries.delete(key);
                else delay = Math.min(delay, left);
            }
            if (entries.size) timer = setTimeout(sweep, delay);
        }
        return {
            get(key) {
                const row = entries.get(key);
                if (!row) return;
                entries.delete(key);
                const left = row.expires - Date.now();
                if (left <= 0 || left > ttl) return;
                entries.set(key,row);
                return row.value;
            },
            set(key,value) {
                entries.delete(key);
                if (entries.size >= limit) entries.delete(entries.keys().next().value);
                entries.set(key,{value,expires:Date.now()+ttl});
                if (timer == null) timer = setTimeout(sweep,ttl);
            }
        };
    }
    const weatherCache = recentCities(20,64);
    // ===== 天气（带缓存、超时、状态码校验）=====
    function fetchWeather(city, callback) {
        if (!city) return callback(null);
        const cacheKey = city.toLowerCase();
        const hit = weatherCache.get(cacheKey);
        if (hit) return callback(hit);

        let settled = false;
        const finish = w => {
            if (settled) return;
            settled = true;
            if (w) weatherCache.set(cacheKey, w);
            callback(w);
        };
        const fail = () => finish(null);
        const get = (url, ok) => request({
            method: 'GET', url, timeout: 10000,
            onload(res) {
                if (res.status < 200 || res.status >= 300) return fail();
                try { ok(JSON.parse(res.responseText)); } catch { fail(); }
            },
            onerror: fail,
            ontimeout: fail
        });

        get(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`, geo => {
            const g = geo.results?.[0];
            if (!g) return fail();
            get(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,weather_code&timezone=auto`, weather => {
                const temp = weather.current?.temperature_2m;
                if (!Number.isFinite(temp)) return fail();
                finish({
                    city: g.name, lat:g.latitude,lon:g.longitude,code:weather.current.weather_code,
                    temp,
                    desc: weatherCodeToText(weather.current.weather_code),
                    tz: typeof g.timezone === 'string' ? g.timezone : ''
                });
            });
        });
    }

function cityCondition(code){
  if(!Number.isInteger(code))return '天气未知';
  if(code<4)return ['☀️ 晴','🌤️ 基本晴','⛅ 多云','☁️ 阴'][code];
  if(code<50)return '🌫️ 雾';
  if(code>=95)return '⛈️ 雷暴';
  if((code>=71&&code<=77)||code>=85)return '🌨️ 雪';
  if(code>=80)return '🌦️ 阵雨';
  return code<60?'🌧️ 毛毛雨':'🌧️ 雨';
}
function cityViews(host,lat,lon){
  if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
  const sites=[["巴塞罗那",41.38,2.17,"https://www.skylinewebcams.com/en/webcam/espana/cataluna/barcelona/playa-sant-sebastia.html"],
    ["马德里",40.42,-3.7,"https://www.skylinewebcams.com/en/webcam/espana/comunidad-de-madrid/madrid/puerta-del-sol-tio-pepe.html"],
    ["巴黎",48.86,2.35,"https://www.skylinewebcams.com/en/webcam/france/ile-de-france/paris/paris-tour-eiffel.html"],
    ["伦敦",51.51,-0.13,"https://www.skylinewebcams.com/en/webcam/united-kingdom/england/london/london-abbey-road.html"],
    ["罗马",41.9,12.49,"https://www.skylinewebcams.com/en/webcam/italia/lazio/roma/roma-skyline.html"],
    ["威尼斯",45.44,12.34,"https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/piazza-san-marco.html"],
    ["阿姆斯特丹",52.37,4.9,"https://www.skylinewebcams.com/en/webcam/netherlands/north-holland/amsterdam/amsterdam-dam-square.html"],
    ["柏林",52.52,13.4,"https://www.skylinewebcams.com/en/webcam/deutschland/hauptstadtregion-berlin-brandenburg/berlin/brandenburg-gate.html"],
    ["布拉格",50.08,14.42,"https://www.skylinewebcams.com/en/webcam/czech-republic/prague/prague/prague.html"],
    ["维也纳",48.21,16.37,"https://www.skylinewebcams.com/en/webcam/austria/vienna/vienna/skyline.html"],
    ["雅典",37.98,23.73,"https://www.skylinewebcams.com/en/webcam/ellada/atiki/athina/athens.html"],
    ["纽约",40.71,-74.01,"https://www.skylinewebcams.com/en/webcam/united-states/new-york/new-york/new-york-skyline.html"],
    ["迈阿密",25.76,-80.19,"https://www.skylinewebcams.com/en/webcam/united-states/florida/miami/miami.html"],
    ["东京",35.68,139.69,"https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/tokyo-skyline.html"],
    ["悉尼",-33.87,151.21,"https://www.skylinewebcams.com/en/webcam/australia/new-south-wales/sydney/sydney.html"],
    ["迪拜",25.2,55.27,"https://www.skylinewebcams.com/en/webcam/united-arab-emirates/dubai/dubai/dubai.html"],
    ["布宜诺斯艾利斯",-34.6,-58.38,"https://www.skylinewebcams.com/en/webcam/argentina/buenos-aires/buenos-aires/buenos-aires.html"],
    ["都柏林",53.35,-6.26,"https://www.skylinewebcams.com/en/webcam/ireland/leinster/dublin/dublin-o-connell-street.html"],
    ["苏黎世",47.38,8.54,"https://www.skylinewebcams.com/en/webcam/schweiz/canton-zurigo/zurich/train-station.html"]];
  const rad=Math.PI/180;
  const near=sites.map(([name,x,y,url])=>{
    const a=Math.sin((x-lat)*rad/2)**2+Math.cos(x*rad)*Math.cos(lat*rad)*Math.sin((y-lon)*rad/2)**2;
    return {name,url,km:Math.round(12742*Math.asin(Math.sqrt(Math.min(1,a))))};
  }).sort((a,b)=>a.km-b.km)[0];
  const panel=document.createElement('div');
  panel.style.cssText='display:grid;gap:6px;padding:10px 12px;border-radius:14px;background:rgba(77,140,240,.09);font-size:13px;line-height:1.5';
  host.append(panel);
  function add(tag,text){
    const el=document.createElement(tag);el.textContent=text;panel.append(el);return el;
  }
  function link(){
    const a=add('a','查看实时实景 · '+near.name+(near.km>12?'（约 '+near.km+' 公里）':''));
    a.style.cssText='color:inherit;font-weight:600;text-decoration:underline';
    a.href=near.url;a.target='_blank';a.rel='noopener noreferrer';
  }
  function draw(){
    panel.replaceChildren();
    if(near.km<=12)link();
    else{
      const ask=add('button','查看实时实景');
      ask.type='button';ask.className='crm-btn secondary';
      ask.onclick=()=>{
        panel.replaceChildren();
        add('span','没有当前位置公开摄像头，是否查看最近位置的摄像头？');
        link();
        const cancel=add('button','暂不查看');cancel.type='button';cancel.onclick=draw;
        note();
      };
    }
    note();
  }
  function note(){add('small','仅限已收录的公开景点，按城市中心估算。画面时间以来源页为准。');}
  draw();
}

    // ===== 客户所在地：时间、天气、预警、地震、新闻（点了才查，30 分钟缓存）=====
    const crmCityCache = recentCities(30,32);
    function crmGet(url, headers) {
        return new Promise(resolve => request({ method: 'GET', url, timeout: 12000, headers: headers || {},
            onload(r) { resolve(r.status >= 200 && r.status < 300 ? r.responseText : null); }, onerror() { resolve(null); }, ontimeout() { resolve(null); } }));
    }
    const crmJson = async (url, headers) => { const t = await crmGet(url, headers); try { return t ? JSON.parse(t) : null; } catch { return null; } };
    function crmKm(a, b, c, d) { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); }
    async function crmCityInfo(city) {
        const k = city.toLowerCase(), hit = crmCityCache.get(k);
        if (hit) return hit;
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
                    .filter(n => n.title && /^https:\/\//.test(n.link));
            } catch { }
        }
        const foreign=(v.news||[]).filter(n=>!/[一-龥]/.test(n.title));
        if(foreign.length){
            const titles=foreign.map(n=>n.title.replace(/ - [^-]+$/, '').slice(0,160).replace(/[\r\n]+/g,' ')).join('\n');
            const res=await crmJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q='+encodeURIComponent(titles));
            const lines=Array.isArray(res?.[0])?res[0].map(r=>r?.[0]||'').join('').trim().split('\n'):[];
            if(lines.length===foreign.length)foreign.forEach((n,i)=>{if(/[一-龥]/.test(lines[i]))n.zh=lines[i];});
        }
        crmCityCache.set(k,v);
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

    function weatherCodeToText(code) {
        const map = {
            0: '晴', 1: '基本晴', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇',
            51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻毛毛雨', 57: '冻毛毛雨',
            61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
            71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
            80: '阵雨', 81: '较强阵雨', 82: '暴雨', 85: '阵雪', 86: '强阵雪',
            95: '雷暴', 96: '雷暴伴冰雹', 99: '雷暴伴冰雹'
        };
        return map[code] || '';
    }
    return {fetchWeather,cityViews,cityCondition,crmCityInfo,crmRenderCity};
}
