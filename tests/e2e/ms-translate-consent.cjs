// 微软免费翻译（紧急修复）：用真的补丁、假的 WhatsApp 聊天页、假的网络回应
// 1. 微软用新接口（edge.microsoft.com/translate/translatetext，POST，不要令牌），不再请求停用的旧接口
// 2. 微软没翻成：不悄悄改用谷歌——谷歌一次都没被请求，弹出“要改用谷歌翻译吗”，输入框里还是原文
// 3. 用户点“改用谷歌翻译”后才请求谷歌，译文写进输入框
// 4. 日志记下实际用的通道（实际用=edge / google）和用户的选择
// 5. 刷新网页后恢复用微软：微软正常时直接用微软的译文，谷歌不被请求
// 用法：node tests/e2e/ms-translate-consent.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
// 原生编辑确认仍走共享发送保护。新消息和接管失败另由 safe-composer.cjs 验证。
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
  livePreview: false, // Isolate consent retries from unrelated as-you-type previews.
  draft: 'edge', reverse: 'off', bubble: 'off', btFreeDefaultV4: true,
  btLaneFixV1: true, btLocalGoneV1: true
};
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const PAGE = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div role="application" class="msgs"></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message" id="box" style="min-height:24px;border:1px solid #ccc"></div>
<button type="button" aria-label="Save edit" id="send" data-icon="checkmark">✓</button></footer></div></div>`;
const b64 = s => Buffer.from(s).toString('base64');
const reply = (url, status, body) => ({ status, statusText: '', headers: { 'content-type': 'application/json' }, url, body: b64(body) });
let edgeMode = 'fail', seen = [];
hooks.fetch = async d => {
  const u = new URL(d.url); seen.push({ host: u.host, path: u.pathname, search: u.search, method: d.method, body: d.body });
  if (u.host === 'edge.microsoft.com' && u.pathname === '/translate/translatetext')
    return edgeMode === 'ok' ? reply(d.url, 200, JSON.stringify([{ translations: [{ text: 'Hello, see you tomorrow', to: 'en' }] }])) : reply(d.url, 500, 'busy');
  if (u.host === 'translate.googleapis.com') return reply(d.url, 200, JSON.stringify([[['See you tomorrow (google)', '你好，明天见']]]));
  return reply(d.url, 502, 'unreachable');   // 腾讯混元（本机没启动）等
};
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.route('https://web.whatsapp.com/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); await attach(s, []);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const box = () => page.evaluate(() => document.getElementById('box').innerText.trim());
  const logText = () => JSON.stringify(Object.entries(store).filter(([k]) => k.startsWith('bt:log:')).map(([, v]) => v));
  async function type(text) { await page.click('#box'); await page.keyboard.insertText(text); await page.waitForTimeout(300); await page.keyboard.press('Enter'); }

  await page.goto('https://web.whatsapp.com/'); await page.waitForTimeout(2000);
  await type('你好，明天见'); await page.waitForTimeout(3000);
  const edge = seen.filter(x => x.host === 'edge.microsoft.com');
  check(edge.length > 0 && edge.every(x => x.method === 'POST' && x.path === '/translate/translatetext'), '微软用新接口（POST translatetext）');
  check(edge.some(x => /from=zh-Hans&to=en&isEnterpriseClient=false/.test(x.search) && x.body === '["你好，明天见"]'), '请求参数和内容对：' + JSON.stringify(edge[0] || null));
  check(!seen.some(x => x.host === 'api-edge.cognitive.microsofttranslator.com' || x.path === '/translate/auth'), '不再请求停用的旧接口');
  check(!seen.some(x => x.host === 'translate.googleapis.com'), '微软没翻成：没有悄悄请求谷歌');
  const ask = await page.evaluate(() => { const b = document.getElementById('ct-consent'); return b && !b.hidden ? b.innerText : ''; });
  check(/微软翻译这次没翻成/.test(ask) && /改用谷歌翻译/.test(ask), '弹出“要改用谷歌翻译吗”：' + ask.replace(/\s+/g, ' ').slice(0, 120));
  check(await box() === '你好，明天见', '输入框里还是原文（没有写进别家的译文）');

  await page.evaluate(() => [...document.querySelectorAll('#ct-consent button')].find(b => b.textContent === '改用谷歌翻译').click());
  await page.waitForTimeout(3000);
  check(seen.some(x => x.host === 'translate.googleapis.com'), '同意后才请求谷歌');
  check(/See you tomorrow \(google\)/.test(await box()), '同意后谷歌的译文写进输入框：' + await box());
  await page.waitForTimeout(3500);   // 日志 3 秒写一次
  const log1 = logText();
  check(/实际用=google/.test(log1), '日志记下实际用了谷歌');
  check(/用户同意/.test(log1) && /询问是否改用谷歌/.test(log1), '日志记下询问和用户的选择');

  // 同意切换通道仅可重试提出询问时的那份草稿。
  seen = [];
  await page.goto('https://web.whatsapp.com/'); await page.waitForTimeout(2000);
  await type('稍后见');
  await page.locator('#ct-consent').waitFor({state:'visible',timeout:8000});
  await page.evaluate(() => {
    const box=document.getElementById('box');
    box.textContent='修改后的草稿';
    box.dispatchEvent(new InputEvent('input',{bubbles:true}));
    [...document.querySelectorAll('#ct-consent button')].find(b => b.textContent === '改用谷歌翻译').click();
  });
  await page.waitForTimeout(1000);
  check(await box()==='修改后的草稿' && !seen.some(x=>x.host==='translate.googleapis.com'),
    '确认期间修改草稿：不转发新内容，不回填旧译文 '+await box()+' '+JSON.stringify(seen.map(x=>x.host)));

  // 刷新网页：恢复用微软；微软正常时直接用微软
  edgeMode = 'ok'; seen = [];
  await page.goto('https://web.whatsapp.com/'); await page.waitForTimeout(2000);
  await type('你好，明天见'); await page.waitForTimeout(3000);
  check(/Hello, see you tomorrow/.test(await box()), '微软正常：用微软的译文：' + await box());
  check(!seen.some(x => x.host === 'translate.googleapis.com'), '微软正常：谷歌一次都没被请求');
  await page.waitForTimeout(3500);
  check(/实际用=edge/.test(logText()), '日志记下实际用了微软');

  // Previous versions may have persisted free-form exception text in any column.
  const secret='private-customer-客户报价123';
  const old={t:Date.now(),l:secret,m:'Error: '+secret,v:secret,provider:secret,outcome:secret,trail:[secret],to:secret,lane:secret};
  for(const k of ['bt:log:','bt:fail:'])store[k+secret]=[old];
  await page.evaluate(value=>{
    const node=document.getElementById('box');
    node.setAttribute('aria-label','message '+value);
    node.setAttribute('data-id',value);
  },secret);
  await require('../fixtures/translation-pane.cjs')(page);
  for(const name of ['导出错误日志','导出翻译失败记录','导出页面结构']){
    const file=page.waitForEvent('download',{timeout:5000});
    await page.locator('.bt-about-btns').getByText(name,{exact:true}).evaluate(b=>b.click(),null,{timeout:3000});
    const result=require('node:fs').readFileSync(await (await file).path(),'utf8');
    check(!result.includes(secret)&&!result.includes('明天见')&&!result.includes('Hello, see you tomorrow')&&
      (name==='导出页面结构'?result.includes('输入框'):result.includes('已隐藏')),name+' 不含聊天正文和旧记录中的自由文本');
  }
  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
