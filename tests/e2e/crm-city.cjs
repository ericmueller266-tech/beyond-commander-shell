// 客户所在地：填了城市点「当地动态」→ 自动填时区、天气、美国官方预警、地震、新闻都显示；只请求这几个公开服务。
// 用法：node tests/e2e/crm-city.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { attach, store, hooks } = require('./inject-host.cjs');
const CRM = 'gm:crm:wa-crm-data';
const json = (url, v, type = 'application/json') => ({ status: 200, statusText: 'OK', headers: { 'content-type': type }, url, body: Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64') });
(async () => {
  Object.assign(store, { [CRM]: { 'msgr:42': { name: 'Dan', city: 'Houston', siteLabel: 'Dan', records: [] } } });
  const asked = []; let newsQuery = '';
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  hooks.fetch = async d => {
    const u = d.url; asked.push(new URL(u).host + (d.headers?.['user-agent'] ? ' UA' : ''));
    if(u.includes('geocoding-api')){
      started.resolve(true);
      await release.promise;
    }
    if (u.includes('geocoding-api') && u.includes('language=zh')) return json(u, { results: [{ name: '休斯敦', admin1: '得克萨斯州', country: '美国', country_code: 'US', latitude: 29.76, longitude: -95.36, timezone: 'America/Chicago' }] });
    if(u.includes('translate.googleapis.com')){
      assert.equal(new URL(u).searchParams.get('q'),'Houston opens new port terminal');
      return json(u,[[['休斯敦新港口码头启用']]]);
    }
    if (u.includes('news.google.com')) newsQuery = new URL(u).searchParams.get('q');
    if (u.includes('geocoding-api')) return json(u, { results: [{ name: 'Houston', admin1: 'Texas', country: 'United States', country_code: 'US', latitude: 29.76, longitude: -95.36, timezone: 'America/Chicago' }] });
    if (u.includes('api.open-meteo.com')) return json(u, { current: { temperature_2m: 31, weather_code: 2 }, daily: { time: ['2026-12-08', '2026-12-09', '2026-12-10'], weather_code: [2, 95, 3], temperature_2m_max: [32, 33, 30], temperature_2m_min: [22, 23, 21], precipitation_sum: [0, 60, 0], snowfall_sum: [0, 0, 0], wind_gusts_10m_max: [20, 30, 20] } });
    if (u.includes('earthquake.usgs.gov')) return json(u, { features: [{ properties: { mag: 4.6, place: '50 km W of Somewhere, TX', time: Date.now() - 3600e3, url: 'https://earthquake.usgs.gov/earthquakes/eventpage/x' }, geometry: { coordinates: [-95.9, 29.8, 10] } }] });
    if (u.includes('api.weather.gov')) return json(u, { features: [{ properties: { event: 'Flash Flood Warning', areaDesc: 'Harris, TX', ends: new Date(Date.now() + 7200e3).toISOString() } }] });
    if (u.includes('news.google.com')) return json(u, '<rss><channel><item><title>Houston opens new port terminal - Houston Chronicle</title><link>https://news.google.com/rss/articles/abc</link><pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate><source>Houston Chronicle</source></item></channel></rss>', 'application/rss+xml');
    return { status: 404, statusText: 'NF', headers: {}, url: u, body: '' };
  };
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.route('https://www.messenger.com/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><meta charset="utf-8"><div role="navigation"></div><div role="main"><h2 style="margin-left:40%">Dan</h2><div role="textbox" contenteditable="true"></div></div>' }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); await attach(s, []);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('https://www.messenger.com/t/42');
  await page.waitForSelector('#wa-crm-toggle', { state: 'attached', timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.getElementById('wa-crm-toggle').click());
  await page.waitForTimeout(1500);
  const query=page.locator('#wa-crm-body button', { hasText: '当地动态' });
  const box = page.locator('#wa-crm-body .crm-city');
  const city=page.locator('#wa-crm-body').getByLabel('城市',{exact:true});
  await query.click();
  assert(await Promise.race([started.promise,page.waitForTimeout(4000)]));
  await city.fill('Tokyo');
  release.resolve();
  await page.waitForFunction(()=>![...document.querySelectorAll('#wa-crm-body button')].find(b=>b.textContent.includes('当地动态')).disabled);
  assert.equal(await page.locator('#wa-crm-body select').first().inputValue(),'','late city response must not set a different city’s timezone');
  assert.doesNotMatch(await box.textContent(),/休斯敦|查询中/);
  await page.getByRole('button',{name:'立即保存'}).click();
  const deadline=Date.now()+4000;
  while(store[CRM]['msgr:42'].city!=='Tokyo' && Date.now()<deadline)await page.waitForTimeout(30);
  assert.equal(store[CRM]['msgr:42'].city,'Tokyo');
  assert(!store[CRM]['msgr:42'].timezone,'stale timezone must not reach storage');
  assert.equal(await city.inputValue(),'Tokyo');
  await city.fill('Houston');
  await query.click();
  await box.getByText('当地新闻').waitFor({ timeout: 8000 });
  const text = await box.textContent();
  assert.match(text, /休斯敦，得克萨斯州，美国/, 'place shown in Chinese');
  assert.equal(newsQuery, '"Houston" Texas when:7d', 'news searched with English names');
  assert.match(text, /Flash Flood Warning/, 'US official alert');
  assert.match(text, /4\.6 级/, 'earthquake');
  assert.match(text,/休斯敦新港口码头启用 — Houston Chronicle/,'Chinese headline and source');
  assert.match(await box.locator('a[href*="news.google.com"]').getAttribute('title'),/Houston opens new port terminal/);
  await box.getByText('查看实时实景').click();
  await box.getByText('没有当前位置公开摄像头，是否查看最近位置的摄像头？').waitFor();
  assert.equal(new URL(await box.locator('a[href*="skylinewebcams"]').getAttribute('href')).origin,'https://www.skylinewebcams.com');
  assert.match(await page.locator('#wa-crm-body [data-local-time]').textContent(), /当地时间/, 'timezone filled from the city');
  assert.equal(await page.locator('#wa-crm-body select').first().inputValue(), 'America/Chicago');
  assert.ok(asked.includes('api.weather.gov UA'), 'NWS gets a User-Agent');
  assert.deepEqual([...new Set(asked.map(a => a.replace(' UA', '')))].filter(h => !h.startsWith('127.0.0.1')).sort(), ['api.open-meteo.com', 'api.weather.gov', 'earthquake.usgs.gov', 'geocoding-api.open-meteo.com', 'news.google.com', 'translate.googleapis.com']);
  await page.waitForTimeout(1500);
  assert.equal(store[CRM]['msgr:42'].timezone, 'America/Chicago', 'timezone saved');
  const {frameTree} = await s.send('Page.getFrameTree');
  const {executionContextId} = await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
  const stamp = await s.send('Runtime.evaluate',{contextId:executionContextId,returnByValue:true,expression:`(() => {
    const node = document.createElement('time');
    node.dateTime = '2026-01-10T18:00:00Z';
    const original = JSON.stringify;
    let copied = 0;
    JSON.stringify = function (value, ...rest) {
      if (value?.['msgr:42']) copied++;
      return original.call(this, value, ...rest);
    };
    try { return {clock:__btCustomerStamp(node), copied}; }
    finally { JSON.stringify = original; }
  })()`});
  assert(!stamp.exceptionDetails,stamp.exceptionDetails?.exception?.description);
  assert.match(stamp.result.value.clock,/12:00/);
  assert.equal(stamp.result.value.copied,0,'customer timestamp must not serialize the contact table');
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('PASS customer city: local time, weather, official alerts, earthquakes, news');
})().catch(e => { console.error(e); process.exit(1); });
