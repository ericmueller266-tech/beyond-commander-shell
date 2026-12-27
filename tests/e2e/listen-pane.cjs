// 录音转写面板：右边翻译侧栏「录音」→ 开始录制 → 主程序报告录音中 / 转写完 → 显示原文和中文，可以复制
// 主程序那边（录电脑声音、本机转写）用假的回应代替
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = { draft: 'google', reverse: 'off', bubble: 'google', btFreeDefaultV4: true, btLaneFixV1: true, btLocalGoneV1: true };
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const PAGE = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div role="application" class="msgs"></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message" id="box" style="min-height:24px"></div>
<button type="button" aria-label="Send" id="send">send</button></footer></div></div>`;
const b64 = s => Buffer.from(s).toString('base64');
hooks.fetch = async d => {
  const u = new URL(d.url);
  if (u.host === 'translate.googleapis.com') return { status: 200, statusText: '', headers: { 'content-type': 'application/json' }, url: d.url, body: b64(JSON.stringify([[['明天上午十点见', 'See you tomorrow at ten']]])) };
  return { status: 502, statusText: '', headers: {}, url: d.url, body: b64('no') };
};
let state = { state: 'idle', run: 0 }, ops = [];
for (const op of ['listenStatus', 'listenStart', 'listenStop', 'listenCancel', 'listenInstall'])
  hooks[op] = async () => {
    ops.push(op);
    if (op === 'listenStart') state = { state: 'recording', run: 1, elapsed: 2, level: 0.4, heard: true };
    if (op === 'listenStop') state = { state: 'transcribing', run: 1, seconds: 6 };
    return state;
  };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('https://web.whatsapp.com/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); await attach(s, []);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('https://web.whatsapp.com/');
  const rail = page.locator('#bt-rail [data-bt-action="listen"]');
  const more=page.locator('#bt-rail [data-bt-action="more"]');
  await more.waitFor({timeout:15000});
  const lanes=await page.locator('#bt-dock .ct-group select').evaluateAll(nodes=>nodes.map(n=>Array.from(n.options).map(o=>o.value)));
  check(lanes.filter(ids=>ids.includes('hymt')&&ids.includes('google')&&ids.includes('edge')&&ids.includes('off')&&ids.length===4).length>=3,'未填密钥时三个翻译选择器只提供基础通道');
  const actions=await page.locator('#bt-rail [data-bt-action]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.btAction));
  check(actions.join(',')==='translate,googleTranslate,replies,crm,replyClock,listen,phoneShot,more','默认侧栏按序显示翻译、谷歌、回复、客户、计时、录音、截屏、更多');
  const shot=page.locator('#bt-rail [data-bt-action="phoneShot"]');
  check(await shot.locator('svg[fill="none"][stroke="currentColor"] path').count()===1,'截屏使用跟随主题的线条苹果图标');
  await shot.click();
  const preview=page.getByRole('dialog',{name:'手机截屏'});
  await preview.waitFor({timeout:3000});
  // 截屏对话框使用封闭的 Shadow DOM，沿实际无障碍树和键盘路径操作。
  const controls=async()=> (await s.send('Accessibility.getFullAXTree')).nodes.filter(n=>!n.ignored);
  const names=['电量 %','信号格数','运营商'];
  const folded=await controls();
  check(names.every(text=>!folded.some(n=>n.name?.value===text)),'电量、信号格、运营商默认收起');
  const toggle=async()=>{
    const advanced=(await controls()).find(n=>n.name?.value==='高级设置'&&n.properties?.some(p=>p.name==='expanded'));
    if(!advanced)throw Error('缺少高级设置');
    await s.send('DOM.focus',{backendNodeId:advanced.backendDOMNodeId});
    await page.keyboard.press('Space');
  };
  await toggle();
  const shown=await controls();
  for(const name of names)check(shown.some(n=>n.name?.value===name&&['textbox','spinbutton'].includes(n.role.value)),name+' 可编辑');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('53');
  await toggle();
  await toggle();
  check((await controls()).some(n=>n.name?.value==='电量 %'&&Number(n.value?.value)===53),'收起再展开仍保留电量设置');
  await page.keyboard.press('Escape');
  await preview.waitFor({state:'detached'});
  await more.click();
  check(await page.locator('#bt-more-tools').getByText('API',{exact:true}).count()===0,'不显示重复 API 入口');
  await page.locator('#bt-more-tools').getByText('偏好',{exact:true}).click();
  const prefs=page.locator('#ct-settings');
  await prefs.waitFor();
  check(await prefs.locator('input[type=password],.key-card').count()===0,'翻译偏好不挂载密钥表单');
  await prefs.locator('summary').filter({hasText:'自定义提示词'}).click();
  await prefs.locator('textarea').first().fill('保持自然');
  await prefs.getByRole('button',{name:'保存设置并关闭'}).click();
  await prefs.waitFor({state:'detached',timeout:5000});
  await more.click();
  const pin=page.getByRole('button',{name:'固定外观',exact:true});
  await pin.click();
  check(await page.locator('#bt-rail [data-bt-action=appearance]').isVisible(),'外观可固定在侧栏');
  check(!await pin.isVisible(),'固定后更多中隐藏外观');
  const pins=page.locator('#bt-more-tools').getByRole('button',{name:/^固定/});
  for(let i=0;i<16&&await pins.count();i++)await pins.first().click();
  check(!await more.isVisible(),'全部固定后隐藏更多');
  await rail.click({button:'right'});
  await page.locator('#bt-rail-menu').getByText('取消固定').click();
  await more.click();
  check(await pins.count()===1&&!await rail.isVisible(),'右键取消录音后更多只列录音');
  await pins.first().click();
  check(!await more.isVisible(),'全部重新固定后隐藏更多');
  await rail.waitFor({ timeout: 15000 });
  check(true, 'sidebar has the 录音 button');
  await rail.click();
  const main = page.locator('.bt-listen-main');
  await main.waitFor();
  check((await main.innerText()).includes('开始录制'), 'idle pane offers 开始录制');
  await main.click();
  await page.getByText('正在录：').waitFor();
  check((await main.innerText()).includes('停止'), 'recording shows 停止 and the timer');
  await main.click();
  await page.getByText('正在转成文字').waitFor();
  check(ops.includes('listenStop'), 'stop sent to the commander');
  state = { state: 'done', run: 1, text: 'See you tomorrow at ten', note: '' };
  await page.locator('.bt-listen-text').waitFor();
  check((await page.locator('.bt-listen-text').innerText()) === 'See you tomorrow at ten', 'original text shown');
  await page.locator('.bt-listen-zh', { hasText: '明天上午十点见' }).waitFor({ timeout: 8000 });
  check(true, 'Chinese translation shown');
  if (process.env.SHOT) await page.locator('#bt-dock').screenshot({ path: process.env.SHOT });
  if (process.env.SHOT) console.log(await page.evaluate(()=>{const b=document.querySelector('.bt-listen-main');const c=getComputedStyle(b);return [b.disabled,c.backgroundColor,c.opacity,c.color].join(' ');}));
  await page.getByRole('button', { name: '复制中文' }).click();
  check(await page.evaluate(() => navigator.clipboard.readText()) === '明天上午十点见', 'copy Chinese');
  // 同一次结果不会重复加
  await page.waitForTimeout(2000);
  check(await page.locator('.bt-listen-card').count() === 1, 'one result card for one recording');
  // 没录到声音
  state = { state: 'error', run: 2, error: '没录到声音：先点「开始录制」，再在聊天里播放语音；电脑静音或音量为 0 时录不到。' };
  await page.getByText('没录到声音').waitFor({ timeout: 5000 });
  check(true, 'error explained');
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  if (failures.length) { console.error('FAILED', failures); process.exit(1); }
  console.log('listen-pane: ok');
})().catch(e => { console.error(e); process.exit(1); });
