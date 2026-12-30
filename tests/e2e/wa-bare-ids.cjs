// WhatsApp 2026-12 改版：消息 data-id 只剩 3EB0…（真实页面结构里抄来的形状）
// 1. 聊天页里不再挂原来的语音 / 视频转写（改用翻译侧栏的「录音」，不碰网页）
// 2. 客户跟进：标题是手机号时按手机号认出客户，老资料照常显示
// 3. 存了名字的联系人：网页环境从 WhatsApp 自己拿当前聊天（私密编号 + 手机号），客户跟进按手机号认出
// 用法：node tests/e2e/wa-bare-ids.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, store, hooks } = require('./inject-host.cjs');
const CRM = 'gm:crm:wa-crm-data';
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const row = (id, inner) => `<div role="row"><div data-testid="conv-msg-${id}" data-id="${id}"><div><div data-testid="msg-container"><span data-testid="tail-out"></span><div class="bubble">${inner}</div><div class="side"><div role="button" aria-label="react"></div></div></div></div></div></div>`;
const VIDEO = `<div role="button" data-testid="video-content"><button aria-label="播放视频"><svg></svg></button></div>`;
const VOICE = `<div data-testid="ptt_audio_body"><button type="button" aria-label="播放语音消息"><svg></svg></button><span aria-label="语音消息"></span><div role="slider" aria-valuemax="2"><canvas></canvas></div></div>`;
const TEXT = `<div class="copyable-text"><span data-testid="selectable-text" dir="ltr"><span>Chinese</span></span></div>`;
const WA = (title, extra = '') => `<!doctype html><meta charset="utf-8"><title>WhatsApp</title><div id="app"><div id="side"><div id="pane-side"><div role="row">x</div></div></div>
  <div id="main"><header data-testid="conversation-header"><span dir="auto" data-testid="conversation-info-header-chat-title">${title}</span></header>
  <div data-testid="conversation-panel-messages">${row('3EB0A5A4C1D2E3F4', VOICE)}${row('3EB0D86DC2A7FFB1B9A', TEXT)}${row('3EB0VIDEO00000001', VIDEO)}</div>
  <footer><div role="textbox" contenteditable="true" data-testid="conversation-compose-box-input" aria-label="输入要向“${title}”发送的消息"><p><br></p></div></footer></div></div>${extra}`;
(async () => {
  Object.assign(store, {
    [CRM]: { 'wa:18578228667@c.us': { name: 'Self', siteLabel: 'Self', records: [{ id: 'r1', time: 1700000000000, content: 'old follow-up note' }] } },
    'bt:wa-lid-alias': {},
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  let html = '';
  await ctx.route('https://web.whatsapp.com/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const errors = []; page.on('pageerror', e => errors.push(e.message));

  html = WA('+1 (857) 822-8667'); await page.goto('https://web.whatsapp.com/');
  await page.waitForTimeout(3000);
  const voiceRow = page.locator('[data-id="3EB0A5A4C1D2E3F4"]');
  check(await page.locator('.bt-wa-transcription, .bt-web-transcription').count() === 0, '语音、视频消息下面不再挂原来的转写');
  check(await page.locator('#bt-rail [data-bt-action="listen"]').count() === 1, '侧栏有「录音」');

  await page.waitForSelector('#wa-crm-toggle', { state: 'attached', timeout: 15000 });
  await page.evaluate(() => document.getElementById('wa-crm-toggle').click());
  await page.waitForTimeout(2500);
  check(await page.locator('#wa-crm-body').getByText('没有读到客户编号').count() === 0, '客户跟进不再提示「没有读到客户编号」');
  check(await page.locator('#wa-crm-body').getByText('old follow-up note').count() > 0, '客户跟进显示按手机号存的老记录');

  // 存了名字的联系人：标题不是号码，靠 WhatsApp 自己的当前聊天（私密编号 + 手机号）
  html = WA('Anna', `<script>window.require=n=>{if(n!=='WAWebChatCollection')throw Error('no');return{ChatCollection:{getActive:()=>({id:{_serialized:'88001122@lid'},contact:{phoneNumber:{_serialized:'15551234567@c.us'}}})}}};</script>`);
  store[CRM]['wa:15551234567@c.us'] = { name: 'Anna', siteLabel: 'Anna', records: [{ id: 'r2', time: 1700000000000, content: 'anna price list' }] };
  await page.goto('https://web.whatsapp.com/');
  await page.waitForSelector('#wa-crm-toggle', { state: 'attached', timeout: 15000 }); await page.waitForTimeout(1200);
  await page.evaluate(() => document.getElementById('wa-crm-toggle').click()); await page.waitForTimeout(2500);
  check(await page.locator('#wa-crm-body').getByText('anna price list').count() > 0, '存了名字的联系人：从 WhatsApp 当前聊天认出手机号，显示老记录');
  check(store['bt:wa-lid-alias']?.['88001122@lid'] === '15551234567@c.us', '私密编号记成手机号的别名');
  // 两个隔离页面读到同一版别名。先收到的写入等第二个页面落盘后才继续。
  const aliasKey = 'bt:wa-lid-alias';
  let release, paused = false;
  const hold = new Promise(resolve => { release = resolve; });
  hooks.beforeStorageSet = async items => {
    if (!paused && items[aliasKey]?.['88001133@lid']) { paused = true; await hold; }
  };
  async function learn(lid, phone) {
    const tab = await ctx.newPage();
    await attach(await ctx.newCDPSession(tab), []);
    html = WA('Contact ' + lid, `<script>window.require=n=>{if(n!=='WAWebChatCollection')throw Error('no');return{ChatCollection:{getActive:()=>({id:{_serialized:'${lid}@lid'},contact:{phoneNumber:{_serialized:'${phone}@c.us'}}})}}};</script>`);
    await tab.goto('https://web.whatsapp.com/');
    await tab.waitForSelector('#wa-crm-toggle', { state: 'attached' });
    await tab.evaluate(() => document.getElementById('wa-crm-toggle').click());
    return tab;
  }
  async function until(condition, label) {
    const end = Date.now()+12000;
    while (!condition() && Date.now()<end) await page.waitForTimeout(50);
    if (!condition()) throw Error(label);
  }
  const firstTab = await learn('88001133','15551234568');
  await until(() => paused, 'first alias did not reach the host');
  const secondTab = await learn('88001144','15551234569');
  await until(() => store[aliasKey]['88001144@lid'], 'second alias was not saved');
  await secondTab.close();
  release();
  await until(() => store[aliasKey]['88001133@lid'], 'first alias was not retried');
  await firstTab.close();
  delete hooks.beforeStorageSet;
  check(store[aliasKey]['88001122@lid'] === '15551234567@c.us' &&
        store[aliasKey]['88001133@lid'] === '15551234568@c.us' &&
        store[aliasKey]['88001144@lid'] === '15551234569@c.us', '不同页面同时记住客户编号不覆盖彼此');
  check(!errors.length, '页面没有报错' + (errors.length ? '：' + errors.join(' | ') : ''));
  await browser.close();
  if (failures.length) { console.error(failures.length + ' 项失败'); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
