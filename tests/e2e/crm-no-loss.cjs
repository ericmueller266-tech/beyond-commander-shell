// 客户跟进防丢（真的补丁注入，假的 WhatsApp / Messenger 页面）：
// 1. WhatsApp：旧记录记在隐私编号（@lid）下，后来聊天显示手机号，已知是同一个人 → 打开面板就自动并过来，原资料进回收站
// 2. Messenger 换成加密聊天（编号变了）：同名旧记录提示合并，确认后合并
// 3. 「找回记录」：能看到同网站的其他客户和回收站，恢复到当前客户
// 用法：node tests/e2e/crm-no-loss.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, store } = require('./inject-host.cjs');
const CRM = 'gm:crm:wa-crm-data';
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const doc = body => `<!doctype html><meta charset="utf-8"><title>page</title>${body}`;
const WA = `<div id="app"><div id="side"><div id="pane-side"><div role="row" data-id="15551234567@c.us"><span title="Anna">Anna</span></div></div></div>
  <div id="main"><header><span title="Anna New Name" dir="auto">Anna New Name</span></header>
  <div role="application"><div role="row"><div data-id="false_15551234567@c.us_3EB0AAAA" class="message-in"><span class="message-text">hi</span><time datetime="2026-01-01T10:15:00Z">10:15</time></div></div>
  <div role="row"><div data-id="true_15551234567@c.us_3EB0BBBB">hello</div></div></div>
  <footer><div contenteditable="true" role="textbox"></div></footer></div></div>`;
const MSGR = `<div role="navigation"><a href="/e2ee/t/777">Bob Smith</a></div>
  <div role="main"><h2 style="margin-left:40%">Bob Smith</h2><div role="textbox" contenteditable="true"></div></div>`;
(async () => {
  Object.assign(store, {
    [CRM]: {
      'wa:88001122@lid': { name: 'Anna', notes: 'met in March', siteLabel: 'Anna', records: [{ id: 'old1', time: 1700000000000, content: 'asked about prices' }] },
      'wa:15551234567@c.us': { name: 'Anna Brown', timezone:'America/New_York', siteLabel: 'Anna', records: [{ id: 'new1', time: 1710000000000, content: 'sent catalog' }] },
      'msgr:123': { name: '', siteLabel: 'Bob Smith', records: [{ id: 'm1', time: 1700000000000, content: 'old thread note' }] },
      'msgr:555': { name: 'Carol', siteLabel: 'Carol', records: [{id:'m1',time:1700000000000,content:'different details'}] },
      'msgr:888': { name: '', siteLabel: 'Bob Smith', records: [{ id: 'z1', time: 1600000000000, content: 'another bob' }] },
    },
    'bt:wa-lid-alias': { '88001122@lid': '15551234567@c.us' },
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  let html = '';
  for (const host of ['web.whatsapp.com', 'www.messenger.com'])
    await ctx.route('https://' + host + '/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  async function openPanel(url, body) {
    html = doc(body); await page.goto(url);
    await page.waitForSelector('#wa-crm-toggle', { state: 'attached', timeout: 15000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.getElementById('wa-crm-toggle').click());
    await page.waitForTimeout(2500);
  }

  // Run the host's actual storage expressions in the injected isolated world.
  // An absent key initializes a window. An explicit empty table represents deletions.
  const hostSource=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../src/Core/Core.D2_Crm.cs'),'utf8');
  const hostRead=async name=>{
    const raw=hostSource.match(new RegExp('string '+name+' = \\$"([^"]+)";'))[1];
    const expression=raw.replaceAll('{CRM_DATA_KEY}',CRM).replaceAll('{{','{').replaceAll('}}','}');
    const {frameTree}=await s.send('Page.getFrameTree');
    const {executionContextId}=await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const result=await s.send('Runtime.evaluate',{contextId:executionContextId,expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await openPanel('https://web.whatsapp.com/', WA);
  await page.waitForFunction(()=>document.querySelectorAll('[data-contact-brief]').length===2);
  check(await page.locator('.message-in time').innerText()==='05:15','客户时区换算');
  check(await page.locator('.message-in time').getAttribute('datetime')==='2026-01-01T10:15:00Z','保留原时间');
  const search=page.getByLabel('搜索本客户的跟进内容或日期');
  const timeline=page.locator('#wa-crm-body .crm-timeline');
  const record=timeline.locator('.crm-rec2').last();
  check((await record.innerText()).includes('asked about prices'),'合并记录按时间排列');
  await record.getByRole('button',{name:'编辑',exact:true}).click();
  await record.locator('textarea').fill('unsaved edit');
  await search.fill('CATALOG 2024-03');
  check(await record.isHidden() && await timeline.getByText('sent catalog').isVisible(),'按月份和关键词筛选');
  await search.fill('not found');
  check(await timeline.locator('.crm-rec2:visible').count()===0,'无匹配时不展示其他跟进');
  await search.fill('');
  check(await record.locator('textarea').inputValue()==='unsaved edit','清空筛选后仍可编辑原来的文字');
  await record.getByRole('button',{name:'取消',exact:true}).click();
  await page.evaluate(()=>{document.querySelector('#pane-side [data-id]').dataset.id='98888888888@c.us';});
  await page.waitForFunction(()=>!document.querySelector('#pane-side [data-contact-brief]'));
  const wa = store[CRM];
  check(!wa['wa:88001122@lid'], 'WhatsApp：旧编号（@lid）的记录已并走');
  const anna = wa['wa:15551234567@c.us'] || {};
  check((anna.records || []).map(r => r.id).join() === 'new1,old1', 'WhatsApp：两份跟进记录都在（' + (anna.records || []).map(r => r.id).join() + '）');
  check(anna.name === 'Anna Brown' && /met in March/.test(anna.notes) && /资料姓名：Anna/.test(anna.notes), 'WhatsApp：当前姓名不变，旧姓名和备注写进备注');
  check((store['bt:crm:trash'] || [])[0]?.key === 'wa:88001122@lid', 'WhatsApp：原资料进了回收站');
  check(await page.locator('#wa-crm-body').getByText('asked about prices').count() > 0, 'WhatsApp：面板里显示并过来的旧跟进');

  await openPanel('https://www.messenger.com/e2ee/t/777', MSGR);
  // 另一个同名但不是同一人的记录：点“不是同一个人”后不再提示
  check(await page.locator('#wa-crm-body button', { hasText: '发现同名旧记录' }).count() === 2, 'Messenger：两条同名旧记录都提示');
  await page.locator('#wa-crm-body .crm-same-row').filter({ has: page.locator('[title*="another bob"]') }).getByRole('button', { name: '不是同一个人' }).click();
  await page.waitForTimeout(500);
  check(await page.locator('#wa-crm-body button', { hasText: '发现同名旧记录' }).count() === 1, '不是同一个人：这条不再提示');
  check(!!store['bt:crm-not-same']?.['msgr:777|msgr:888'], '记住了“不是同一个人”');
  const suggest = page.locator('#wa-crm-body button', { hasText: '发现同名旧记录' });
  check(await suggest.count() === 1, 'Messenger 加密聊天换了编号：提示同名旧记录');
  await suggest.click(); await page.waitForTimeout(1500);
  check(!store[CRM]['msgr:123'] && (store[CRM]['msgr:777']?.records || []).some(r => r.id === 'm1') && !!store[CRM]['msgr:888'], 'Messenger：确认后旧记录合并到新会话，另一个同名的不动');

  await page.locator('#wa-crm-body button', { hasText: '找回记录' }).click();
  // The dialog exists before the asynchronous trash read populates its list.
  await page.waitForSelector('#crm-recover .crm-recover-head');
  const rec = page.locator('#crm-recover');
  check(await rec.getByText('[Messenger] Carol').count() === 1, '找回记录：列出同网站的其他客户');
  check(await rec.getByText('已删除 / 已合并（1）').count() === 1, '找回记录：只列同网站的回收站（Messenger 1 份）');
  await rec.locator('.crm-list-item', { hasText: 'Carol' }).getByRole('button', { name: '合并到当前' }).click();
  await page.waitForTimeout(1200);
  check(!store[CRM]['msgr:555'] && (store['bt:crm:trash'] || []).some(e => e.key === 'msgr:555'), '找回记录：合并其他客户，原资料进回收站');
  await page.locator('#wa-crm-body button', { hasText: '找回记录' }).click();
  // The dialog exists before the asynchronous trash read populates its list.
  await page.waitForSelector('#crm-recover .crm-recover-head');
  const versions=()=>store[CRM]['msgr:777'].records.map(r=>r.content);
  check(versions().includes('different details') && versions().includes('old thread note'),'合并客户时同号异文都保留');
  await page.locator('#crm-recover .crm-recover-search').fill('old thread');
  check(await page.locator('#crm-recover .crm-list-item').count() === 1, '找回记录：能搜跟进内容');
  await rec.getByRole('button',{name:'恢复到当前'}).click();
  await rec.waitFor({state:'hidden'});
  check(versions().filter(x=>x==='old thread note').length===1 && versions().includes('different details'),'再次恢复不会复制相同记录');
  const rows=store[CRM]['msgr:777'].records;
  rows.push({...rows[0],content:'unreadable duplicate'});
  const saved=JSON.stringify(store[CRM]);
  await openPanel('https://www.messenger.com/e2ee/t/777', MSGR);
  const edit=page.locator('#wa-crm-body .crm-rec2').first();
  await edit.getByRole('button',{name:'编辑',exact:true}).click();
  await edit.locator('textarea').fill('keep this change');
  await edit.getByRole('button',{name:'保存修改'}).click();
  await page.locator('#wa-crm-status').filter({hasText:'保存失败'}).waitFor();
  check(await edit.locator('textarea').inputValue()==='keep this change' && JSON.stringify(store[CRM])===saved,
        '损坏的跟进记录不被普通编辑覆盖，保留正在编辑的文字');
  const sig=()=>hostRead('CRM_SIG_JS'), snapshot=()=>hostRead('CRM_READ_JS');
  check(JSON.stringify((await snapshot())[CRM])===saved,'宿主读取时保留损坏行供核验');
  delete store[CRM];
  const absent=await sig();
  check(!!absent && !Object.hasOwn(await snapshot(),CRM),'宿主区分本机从未创建的客户表');
  store[CRM]={};
  const cleared=await sig();
  check(!!cleared && absent!==cleared && JSON.stringify((await snapshot())[CRM])==='{}','明确清空仍能同步');
  store[CRM]=null;
  check((await snapshot())[CRM]===null && (await sig())!==cleared,'异常空值不会映射为清空指令');
  check(!errors.length, '页面没有脚本错误' + (errors.length ? '：' + errors.join(' | ') : ''));
  await browser.close();
  if (failures.length) { console.error(failures.length + ' failed'); process.exit(1); }
  console.log('PASS CRM no-loss on pages');
})().catch(e => { console.error(e); process.exit(1); });
