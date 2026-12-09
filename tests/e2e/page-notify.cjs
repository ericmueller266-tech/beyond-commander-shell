// 网页通知改由指挥舱弹：网页 new Notification(...) 不交给 Chrome，标题和正文交给指挥舱（op: notify）；
// 权限显示为已允许；指挥舱发回 bt-page-notify-click 时，网页自己的 onclick 照常执行（打开对应聊天）。
// 用法：node tests/e2e/page-notify.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, hooks } = require('./inject-host.cjs');
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
(async () => {
  const got = [];
  hooks.notify = d => { got.push(d); };
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const ctx = await browser.newContext();
  await ctx.route('https://web.whatsapp.com/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>WhatsApp</title><div id="app"><div id="side"></div><div id="main"></div></div>' }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('https://web.whatsapp.com/');
  await page.waitForTimeout(1500);
  check(await page.evaluate(() => Notification.permission) === 'granted', '网页看到的通知权限是“已允许”');
  check(await page.evaluate(() => Notification.requestPermission()) === 'granted', '申请权限直接得到“已允许”（不弹 Chrome 的权限框）');
  check(await page.evaluate(async () => (await navigator.permissions.query({ name: 'notifications' })).state) === 'granted', 'permissions.query 也是“已允许”');
  await page.evaluate(() => {
    window.clicked = 0; window.shown = 0;
    const n = new Notification('Anna Brown', { body: 'Are you free tomorrow?', tag: 'chat-15551234567' });
    n.onclick = () => { window.clicked++; };
    n.addEventListener('show', () => { window.shown++; });
    window.lastNotice = n;
  });
  await page.waitForTimeout(800);
  check(got.length === 1 && got[0].title === 'Anna Brown' && got[0].body === 'Are you free tomorrow?' && got[0].tag === 'chat-15551234567', '通知的标题、正文、会话标记交给了指挥舱');
  check(await page.evaluate(() => window.shown) === 1, '网页照常收到 show 事件');
  check(await page.evaluate(() => window.lastNotice.body === 'Are you free tomorrow?' && window.lastNotice.title === 'Anna Brown'), '通知对象的属性和原来一样能读');
  const id = got[0]?.id;
  await page.evaluate(id => document.dispatchEvent(new CustomEvent('bt-page-notify-click', { detail: String(id) })), id);
  await page.waitForTimeout(200);
  check(await page.evaluate(() => window.clicked) === 1, '点指挥舱的通知：网页自己的 onclick 执行了（打开对应聊天）');
  check(log.filter(op => op === 'notify').length === 1, '只交给指挥舱一次（不重复安装）');
  check(!errors.length, '页面没有报错' + (errors.length ? '：' + errors.join(' | ') : ''));
  await browser.close();
  if (failures.length) { console.error(failures.length + ' 项失败'); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
