// 群聊消息翻译开关：关掉后 WhatsApp 群聊（聊天编号 @g.us）里的消息不自动翻译，私聊照常
// 用法：node tests/e2e/group-translate.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = { draft: 'edge', reverse: 'off', bubble: 'google', lang: 'en', groupTranslate: false, btFreeDefaultV4: true, btLaneFixV1: true, btLocalGoneV1: true };
const row = (id, text) => '<div class="message-in"><div class="native"><div>' + '<div>'.repeat(7) + '<div data-pre-plain-text="Alex"><span class="selectable-text copyable-text" dir="auto">' + text + '</span></div>' + '</div>'.repeat(7) + '</div><div data-testid="msg-meta">9:27</div></div></div>';
const WA = jid => `<!doctype html><meta charset="utf-8"><title>WhatsApp</title><script>window.require=n=>{if(n!=='WAWebChatCollection')throw Error('no');return{ChatCollection:{getActive:()=>({id:{_serialized:'${jid}'},contact:{}})}}};</script>
  <div id="app"><div id="side"><div id="pane-side"><div role="row">x</div></div></div>
  <div id="main"><header data-testid="conversation-header"><span dir="auto" data-testid="conversation-info-header-chat-title">Team</span></header>
  <div data-testid="conversation-panel-messages">${row('3EB0AAAA00000001', 'See you all at the meeting tomorrow morning')}${row('3EB0AAAA00000002', 'Please bring the samples and the price list')}</div>
  <footer><div role="textbox" contenteditable="true" data-testid="conversation-compose-box-input" aria-label="输入消息"><p><br></p></div></footer></div></div>`;
const b64 = s => Buffer.from(s).toString('base64');
let requests = 0;
hooks.fetch = async d => {
  const u = new URL(d.url);
  if (u.host === 'translate.googleapis.com') { requests++; return { status: 200, statusText: '', headers: { 'content-type': 'application/json' }, url: d.url, body: b64(JSON.stringify([[['明天早上开会见', 'x']]])) }; }
  return { status: 502, statusText: '', headers: {}, url: d.url, body: b64('no') };
};
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  let html = WA('120363000000000001@g.us');
  await ctx.route('https://web.whatsapp.com/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); await attach(s, []);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('https://web.whatsapp.com/'); await page.waitForTimeout(5000);
  check(await page.locator('.ct-row').count() === 0 && requests === 0, '群聊：开关关着，不自动翻译（请求 ' + requests + ' 次）');
  html = WA('15551234567@c.us');
  await page.goto('https://web.whatsapp.com/'); await page.waitForTimeout(5000);
  check(await page.locator('.ct-row').count() > 0 && requests > 0, '私聊：照常翻译（请求 ' + requests + ' 次）');
  check(!errors.length, '页面没有报错' + (errors.length ? '：' + errors.join(' | ') : ''));
  await browser.close();
  if (failures.length) { console.error(failures.length + ' 项失败'); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
