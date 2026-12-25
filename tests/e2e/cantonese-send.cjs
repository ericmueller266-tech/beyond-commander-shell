// 粤语（香港）：用真的补丁、假的 WhatsApp 聊天页、假的微软翻译
// 1. 发送语言选粤语：普通话草稿按回车已请求指定翻译通道，写进输入框
// 2. 再按回车：这条刚翻好、没改过的粤语译文能发出去（发送保护放行）
// 3. 改了一个字再发：拦下（要重新翻译），不会把改过的汉字直接发出去
// 4. 普通话原文（还没翻译）按回车：拦下，先翻译
// 用法：node tests/e2e/cantonese-send.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
// 原生输入回归直接操作网页编辑器。安全模式另由 safe-composer.cjs 验证。
store['gm:translate:inline-composer:https://web.whatsapp.com']=false;
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
  draft: 'edge', reverse: 'off', bubble: 'off', lang: 'yue', btFreeDefaultV4: true, btLaneFixV1: true, btLocalGoneV1: true
};
const chinese=process.argv.includes('--chinese');
if(chinese)Object.assign(store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'],{lang:'zh-CN',sendMode:'direct'});
const output=chinese?'你吃饭了吗？明天见':'你食咗飯未呀？聽日見';
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const PAGE = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div role="application" class="msgs" data-id="false_123456789@c.us_ABC"></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message" id="box" style="min-height:24px;border:1px solid #ccc"></div>
<button type="button" aria-label="Send" id="send">send</button></footer></div></div>
<script>window.sent=[];const box=document.getElementById('box');
box.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.defaultPrevented){window.sent.push(box.innerText.trim());}});
document.getElementById('send').addEventListener('click',()=>window.sent.push(box.innerText.trim()));</script>`;
const b64 = s => Buffer.from(s).toString('base64');
const reply = (url, status, body) => ({ status, statusText: '', headers: { 'content-type': 'application/json' }, url, body: b64(body) });
const seen = [];
hooks.fetch = async d => {
  const u = new URL(d.url); seen.push({ host: u.host, search: u.search, body: d.body });
  if (u.host === 'edge.microsoft.com') return reply(d.url, 200, JSON.stringify([{ translations: [{ text: output, to: chinese?'zh-CN':'yue' }] }]));
  return reply(d.url, 502, 'unreachable');
};
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.route('https://web.whatsapp.com/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); await attach(s, []);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const box = () => page.evaluate(() => document.getElementById('box').innerText.trim());
  const sent = () => page.evaluate(() => window.sent.slice());

  await page.goto('https://web.whatsapp.com/'); await page.waitForTimeout(2000);
  const lang = await page.evaluate(() => [...document.querySelectorAll('select')].map(x => [...x.options].map(o => o.value + ':' + o.text)).flat());
  check(lang.includes(chinese?'zh-CN:中文（须翻译核对）':'yue:粤语（香港）'), '目标语言可选');

  await page.click('#box'); await page.keyboard.insertText('你吃饭了吗？明天见'); await page.waitForTimeout(300);
  await page.keyboard.press('Enter'); await page.waitForTimeout(3000);
  check(seen.some(x => x.host === 'edge.microsoft.com' && (chinese?/to=zh/i:/to=yue/).test(x.search)), '已请求目标通道 '+(chinese?'zh-CN':'yue'));
  check(await box() === output, '译文写进输入框：' + await box());
  check((await sent()).length === 0, '翻译这一下没有发出去');

  let reviewed=false;
  if(chinese)page.once('dialog',async d=>{reviewed=d.message().includes(output);await d.dismiss();});
  await page.click('#box'); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.waitForTimeout(800);
  if(chinese){
    check(reviewed&&!(await sent()).length,'中文译文回车须核对，取消不发送');
    page.once('dialog',d=>d.accept());
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
  }
  check(JSON.stringify(await sent()) === JSON.stringify([output]), '核对后的译文能发出去：' + JSON.stringify(await sent()));

  // 发出去后：网页会清空输入框（假页面手动清空），再打一条、翻好、改一个字
  await page.evaluate(() => { document.getElementById('box').textContent = ''; window.sent = []; });
  await page.click('#box'); await page.keyboard.insertText('好的'); await page.waitForTimeout(300);
  await page.keyboard.press('Enter'); await page.waitForTimeout(3000);
  await page.click('#box'); await page.keyboard.press('End'); await page.keyboard.insertText('啊'); await page.waitForTimeout(300);
  await page.keyboard.press('Enter'); await page.waitForTimeout(800);
  check(!(await sent()).some(t => /啊/.test(t)), '改过的汉字没有直接发出去：' + JSON.stringify(await sent()));

  await page.evaluate(() => { document.getElementById('box').textContent = ''; window.sent = []; });
  await page.click('#box'); await page.keyboard.insertText('这是普通话原文'); await page.waitForTimeout(300);
  await page.evaluate(() => document.getElementById('send').click()); await page.waitForTimeout(800);
  check(!(await sent()).includes('这是普通话原文'), '点发送：普通话原文被拦下：' + JSON.stringify(await sent()));

  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
