// 登录 / 验证页（扫码、输入手机号、输入验证码、账号密码）不能被发送保护锁住；聊天页上认不出的输入框照样要锁。
// 客户截图（build-115）：https://web.whatsapp.com/login/ 的“Enter phone number”页，手机号框被当成“认不出的聊天输入框”，
// 号码打不进去、Next 点不了，还弹“已禁止发送：WhatsApp 可能改版了”“聊天保护尚未就绪”。其他接入的网站同样检查。
// 用真的补丁（和指挥舱一样注入），假的网站页面。任何一步不对就失败（退出码 1）。
// 用法：node tests/e2e/wa-login-guard.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach } = require('./inject-host.cjs');
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const doc = body => `<!doctype html><meta charset="utf-8"><title>page</title>${body}
<script>window.__submits=0;for(const f of document.forms)f.addEventListener('submit',e=>{e.preventDefault();window.__submits++;});</script>`;

// 登录 / 验证页：要打字的框、要点的按钮（按钮是表单的提交按钮）
const AUTH = [
  // 手机号框什么提示都不带（最坏情况：只能靠“这是登录页”认出来）
  ['WhatsApp 登录页 /login/', 'https://web.whatsapp.com/login/', `<div id="app"><h1>Enter phone number</h1><p>Select a country and enter your phone number.</p>
    <form><button type="button">United States</button><div><input type="text" id="f" value="+1 "></div><button type="submit" id="go">Next</button></form></div>`, '8572447681', '+1 8572447681'],
  ['WhatsApp 登录页（网址是 /，页面上没有聊天界面）', 'https://web.whatsapp.com/', `<div id="app"><h1>Enter phone number</h1>
    <form><div><input type="text" id="f" value="+1 "></div><button type="submit" id="go">Next</button></form></div>`, '8572447681', '+1 8572447681'],
  ['Messenger 登录页', 'https://www.messenger.com/login/', `<div id="root"><form><input type="text" id="f" name="email" placeholder="Email or phone number">
    <input type="password" name="pass" placeholder="Password"><button type="submit" id="go">Log in</button></form></div>`, 'me@example.com', 'me@example.com'],
  ['Messenger 没登录时的首页（露着密码框）', 'https://www.messenger.com/', `<div role="main"><form><input type="text" id="f" name="user">
    <input type="password" name="pass"><button type="submit" id="go">Continue</button></form></div>`, 'someone', 'someone'],
  ['Messenger 两步验证页', 'https://www.messenger.com/checkpoint/?next', `<div role="main"><form><input type="text" id="f" name="approvals_code" placeholder="Login code">
    <button type="submit" id="go">Continue</button></form></div>`, '123456', '123456'],
  ['Snapchat 网页版：输入验证码', 'https://web.snapchat.com/', `<div role="main"><form><input type="text" id="f" aria-label="Verification code" inputmode="numeric">
    <button type="submit" id="go">Submit</button></form></div>`, '123456', '123456'],
];
// 聊天页：认不出的聊天输入框（网站改版的样子）照样锁、照样提示；聊天页里的手机号框（新建联系人）不锁
const CHAT = [
  ['WhatsApp 聊天页', 'https://web.whatsapp.com/', `<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
    <div id="main"><header><span title="Alice">Alice</span></header><div class="new-composer"><input type="text" id="odd" value=""><button type="button">Go</button></div></div>
    <div role="dialog" aria-label="New contact"><input type="text" id="phone" aria-label="Phone number" value=""></div></div>`],
  ['Messenger 聊天页', 'https://www.messenger.com/t/100001', `<div role="navigation"><a href="/t/100001">Alice</a></div>
    <div role="main"><div class="new-composer"><input type="text" id="odd" value=""><button type="button">Go</button></div></div>
    <div role="dialog" aria-label="Add phone"><input type="text" id="phone" placeholder="Mobile phone number" value=""></div>`],
];

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  let html = '';
  for (const host of ['web.whatsapp.com', 'www.messenger.com', 'web.snapchat.com'])
    await ctx.route('https://' + host + '/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const alerts = () => page.evaluate(() => ['bt-main-guard-alert', 'bt-site-changed', 'bt-input-lock-status']
    .map(id => document.getElementById(id)).filter(n => n && !n.hidden && n.getClientRects().length && n.textContent.trim()).map(n => n.textContent.trim()));
  async function open(url, body) { html = doc(body); await page.goto(url); await page.waitForTimeout(1500); }   // 补丁注入、守卫就位

  for (const [label, url, body, typed, want] of AUTH) {
    await open(url, body);
    await page.click('#f');
    await page.keyboard.press('End');
    await page.keyboard.type(typed);
    const value = await page.inputValue('#f');
    check(value === want, label + '：能打字（现在是 "' + value + '"）');
    await page.keyboard.press('Enter');
    await page.click('#go');
    await page.waitForTimeout(400);
    const submits = await page.evaluate(() => window.__submits);
    check(submits >= 2, label + '：回车和点按钮都能提交（提交了 ' + submits + ' 次）');
    const shown = await alerts();
    check(!shown.length, label + '：没有弹“可能改版了 / 保护尚未就绪”' + (shown.length ? '（弹了：' + shown.join(' | ') + '）' : ''));
  }
  for (const [label, url, body] of CHAT) {
    await open(url, body);
    await page.evaluate(() => { window.__enters = 0; document.addEventListener('keydown', e => { if (e.key === 'Enter') window.__enters++; }); });
    // 已知聊天区域改版时，原生框连第一笔输入也不能接收。
    await page.click('#odd');
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    check(await page.inputValue('#odd') === '', label + '：未接管的聊天区暂停英文输入');
    check(await page.evaluate(() => window.__enters) === 0 && (await alerts()).length>0, label + '：改版后英文也不能直接发');
    // 已有草稿即使由网站自己恢复，也不能通过回车发出。
    await page.fill('#odd', '');
    await page.click('#odd');
    await page.keyboard.type('你好');
    check(await page.inputValue('#odd') === '', label + '：未接管的聊天区暂停中文输入');
    await page.evaluate(()=>{document.querySelector('#odd').value='你好';});
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const odd = await page.inputValue('#odd');
    check(odd === '你好', label + '：保留网站恢复的草稿');
    check(await page.evaluate(() => window.__enters) === 0, label + '：带中文按回车被拦下');
    const shown = await alerts();
    check(shown.some(t => /改版/.test(t)), label + '：带中文要发出去时提示“可能改版了”' + (shown.length ? '' : '（没有提示）'));
    await page.click('#phone');
    await page.keyboard.type('8572447681');
    const phone = await page.inputValue('#phone');
    check(phone === '8572447681', label + '：手机号框不锁（现在是 "' + phone + '"）');
  }

  await open('https://web.whatsapp.com/', `<div id="app"><div id="side"></div>
    <div id="main"><header>Alice</header><div class="message-in">新联系人</div>
    <footer><input id="chat" aria-label="名字"></footer></div>
    <div><header><span>新联系人</span></header><form>
      <label for="given">名字</label><input id="given">
      <div><span>姓氏</span><div contenteditable="true" role="textbox" id="family"></div></div>
      <input aria-label="用户名" id="user"><input type="tel" aria-label="电话号码" id="number">
      <button type="submit" id="save">保存</button>
    </form></div></div>`);
  for (const [id, value] of [['given','小明'],['family','王'],['user','example'],['number','12345']]) {
    await page.locator('#' + id).click();
    await page.keyboard.insertText(value);
    check(await page.locator('#' + id).evaluate(el => (el.value ?? el.textContent)) === value, '新联系人可以填写 ' + id);
  }
  await page.click('#save');
  check(await page.evaluate(() => window.__submits) === 1, '可以保存新联系人');
  check(!(await alerts()).length, '添加联系人没有触发聊天报警');
  await page.evaluate(() => { window.__enters = 0; document.addEventListener('keydown', e => { if (e.key === 'Enter') window.__enters++; }); });
  await page.click('#chat');
  await page.keyboard.insertText('你好');
  await page.keyboard.press('Enter');
  check(await page.evaluate(() => window.__enters) === 0, '同一页面的聊天输入框：带中文回车照样拦下');

  // Right-hand contact pane uses plain text headings and floating field labels.
  await open('https://web.whatsapp.com/', `<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
    <div id="main"><section><div><button>×</button><span>新联系人</span></div><form>
    <div><span>名字</span><div><div><div><div><input id="new-name"></div></div></div></div></div>
    <div><span>姓氏</span><div contenteditable="true" id="new-family"></div></div>
    <label>用户名<input id="new-user"></label><label>电话号码<input type="tel"></label>
    <footer><button type="submit" id="new-save">保存</button></footer></form></section>
    <footer><input id="other-chat" aria-label="名字"></footer></div></div>`);
  for (const [id, value] of [['new-name','小明'],['new-family','王'],['new-user','example']]) {
    await page.locator('#'+id).click();
    await page.keyboard.insertText(value);
    check(await page.locator('#'+id).evaluate(el => (el.value ?? el.textContent)) === value, '右侧联系人面板 ' + id);
  }
  await page.click('#new-save');
  check(await page.evaluate(() => window.__submits) === 1 && !(await alerts()).length, '右侧表单保存且无误报');
  await page.evaluate(() => { window.__enters = 0; document.addEventListener('keydown', e => { if (e.key === 'Enter') window.__enters++; }); });
  await page.click('#other-chat');
  await page.keyboard.insertText('你好');
  await page.keyboard.press('Enter');
  check(await page.evaluate(() => window.__enters) === 0, '表单旁边的聊天框：带中文回车照样拦下');
  // 用户截图的 WhatsApp 结构：聊天输入框认得出来时，左侧抽屉（个人资料“关于”）、搜索框里写中文按回车都不拦、不弹
  await open('https://web.whatsapp.com/', `<div id="app"><div data-testid="drawer-left"><div><span>关于</span><div contenteditable="true" role="textbox" id="about"></div></div></div>
    <div id="side"><input type="text" role="textbox" aria-label="搜索或开始新聊天" id="search"></div>
    <div id="main"><header><span title="Alice">Alice</span></header>
    <footer><div data-testid="compose-box"><div role="textbox" contenteditable="true" data-testid="conversation-compose-box-input" aria-label="输入要向 Alice 发送的消息" id="compose"></div></div></footer></div></div>`);
  await page.locator('#ct-border-style').waitFor({state:'attached'});
  const drawer=page.locator('[data-testid="drawer-left"]');
  for(const slot of ['drawer-middle','drawer-left']){
    await drawer.or(page.locator('[data-testid="drawer-middle"]')).evaluate((n,slot)=>n.dataset.testid=slot,slot);
    check((await page.locator('#about').boundingBox())?.width>0,slot+' 已打开的资料抽屉保持可见');
  }
  await page.evaluate(() => { window.__enters = 0; document.addEventListener('keydown', e => { if (e.key === 'Enter') window.__enters++; }); });
  for (const id of ['about', 'search']) {
    await page.click('#' + id);
    await page.keyboard.insertText('你好世界');
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__enters) === 2, 'WhatsApp 资料抽屉、搜索框：中文回车不拦');
  check(!(await alerts()).length, 'WhatsApp 资料抽屉、搜索框：不弹“改版 / 未就绪”');
  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
