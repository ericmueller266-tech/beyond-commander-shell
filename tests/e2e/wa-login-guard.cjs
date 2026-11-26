// WhatsApp 登录页（扫码 / 输入手机号关联）不能被发送保护锁住；聊天页上认不出的输入框照样要锁。
// 客户截图（build-115）：https://web.whatsapp.com/login/ 的“Enter phone number”页，手机号框被当成“认不出的聊天输入框”，
// 号码打不进去、Next 点不了，还弹“已禁止发送：WhatsApp 可能改版了”“聊天保护尚未就绪”。
// 用真的补丁（和指挥舱一样注入），假的 WhatsApp 页面。任何一步不对就失败（退出码 1）。
// 用法：node tests/e2e/wa-login-guard.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach } = require('./inject-host.cjs');
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };

// 登录页：手机号框什么提示都不带（最坏情况，只能靠“这是登录页”认出来）
const LOGIN = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div class="landing"><h1>Enter phone number</h1><p>Select a country and enter your phone number.</p>
<form id="f"><button type="button" id="country">United States</button>
<div><input type="text" id="phone" value="+1 "></div>
<button type="submit" id="next">Next</button></form></div></div>
<script>window.__submits=0;document.getElementById('f').addEventListener('submit',e=>{e.preventDefault();window.__submits++;});</script>`;
// 聊天页：有聊天列表、打开的聊天，里面一个翻译认不出的输入框（网站改版的样子）；再加一个“新建联系人”的手机号框
const CHAT = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div class="msgs"></div>
<div class="new-composer"><input type="text" id="odd" value=""><button type="button" id="go">Go</button></div></div>
<div role="dialog" aria-label="New contact"><input type="text" id="newPhone" aria-label="Phone number" value=""></div></div>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  let html = LOGIN;
  await ctx.route('https://web.whatsapp.com/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const alerts = () => page.evaluate(() => ['bt-main-guard-alert', 'bt-site-changed', 'bt-input-lock-status']
    .map(id => document.getElementById(id)).filter(n => n && !n.hidden && n.getClientRects().length && n.textContent.trim()).map(n => n.textContent.trim()));

  async function loginPage(url, label) {
    html = LOGIN;
    await page.goto(url);
    await page.waitForTimeout(1500);   // 补丁注入、守卫就位
    await page.click('#phone');
    await page.keyboard.press('End');
    await page.keyboard.type('8572447681');
    const value = await page.inputValue('#phone');
    check(value === '+1 8572447681', label + '：手机号打得进去（现在是 "' + value + '"）');
    await page.keyboard.press('Enter');
    await page.click('#next');
    await page.waitForTimeout(400);
    const submits = await page.evaluate(() => window.__submits);
    check(submits >= 2, label + '：回车和点 Next 都能提交（提交了 ' + submits + ' 次）');
    const shown = await alerts();
    check(!shown.length, label + '：没有弹“可能改版了 / 保护尚未就绪”' + (shown.length ? '（弹了：' + shown.join(' | ') + '）' : ''));
  }

  await loginPage('https://web.whatsapp.com/login/', '登录页 /login/');
  await loginPage('https://web.whatsapp.com/', '登录页（网址是 /，页面上没有聊天界面）');

  // 聊天页：认不出的输入框照样锁住、照样提示
  html = CHAT;
  await page.goto('https://web.whatsapp.com/');
  await page.waitForTimeout(1500);
  await page.click('#odd');
  await page.keyboard.type('你好');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const odd = await page.inputValue('#odd');
  check(odd === '', '聊天页：认不出的输入框照样锁住（现在是 "' + odd + '"）');
  const shown = await alerts();
  check(shown.some(t => /改版/.test(t)), '聊天页：照样提示“可能改版了”' + (shown.length ? '（' + shown.join(' | ') + '）' : '（没有提示）'));
  // 聊天页里的手机号框（新建联系人）：不是聊天输入框，不锁
  await page.click('#newPhone');
  await page.keyboard.type('8572447681');
  const phone = await page.inputValue('#newPhone');
  check(phone === '8572447681', '聊天页：新建联系人的手机号框打得进去（现在是 "' + phone + '"）');

  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
