// Offline integration benchmark. Pass a built patch/inject directory.
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {html,mount} = require('../fixtures/safe-editors.cjs');
const panel = require('../fixtures/safe-panel.cjs');
const {hooks,store,attach} = require('./inject-host.cjs');

async function main() {
  const browser = await chromium.launch();
  try {
    const errors = [], times = [];
    const page = await browser.newPage({viewport:{width:1280,height:820},serviceWorkers:'block'});
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().isNavigationRequest()
      ? r.fulfill({contentType:'text/html', body:html}) : r.abort());
    store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
      bubble:'google', draft:'edge', reverse:'off', lang:'en', livePreview:false, sendMode:'quick',
      btFreeDefaultV4:true, btLaneFixV1:true, btLocalGoneV1:true
    };
    const approved = Array.from({length:5},(_,i) => 'Approved ' + i + ' 👋');
    let background = 0, drafts = 0;
    const dialogs = [];
    page.on('dialog', d => { dialogs.push([d.type(),d.message()]); void d.dismiss(); });
    hooks.fetch = async d => {
      const host = new URL(d.url).hostname;
      if (host === '127.0.0.1') return {status:200,url:d.url,headers:{'content-type':'application/json'},
        body:Buffer.from(JSON.stringify({revision:1,phrases:[],terms:[]})).toString('base64')};
      const google = host === 'translate.googleapis.com';
      assert.ok(google || host === 'edge.microsoft.com');
      if (google) background++;
      else drafts++;
      const output = google ? [[['模拟译文', 'Message']]] : [{translations:[{text:approved[drafts-1] ?? 'Approved',to:'en'}]}];
      return {status:200,url:d.url,headers:{'content-type':'application/json'},
        body:Buffer.from(JSON.stringify(output)).toString('base64')};
    };
    const session = await page.context().newCDPSession(page);
    await attach(session,[]);
    await page.goto('https://web.whatsapp.com/');
    await mount(page);
    const ui = await panel(page,session);
    await ui.until(s => s.field.visible && s.shield.visible);
    await page.evaluate(() => {
      const list = document.querySelector('#message');
      list.style.cssText = 'height:480px;overflow:auto;overflow-anchor:none';
      window.longTasks = 0;
      new PerformanceObserver(events => window.longTasks += events.getEntries().length).observe({type:'longtask'});
      let next = 0;
      window.arrive = count => {
        const rows = document.createDocumentFragment();
        for (let n = 0; n < count; n++) {
          const row = document.createElement('div');
          row.className = 'message-in';
          row.dataset.id = 'false_123456789@c.us_F' + next;
          row.innerHTML = '<div class="native"><div data-pre-plain-text="Alice"><span class="selectable-text copyable-text" dir="auto">Message ' +
            next++ + ' from the fixture</span></div><div data-testid="msg-meta">9:27</div></div>';
          rows.append(row);
        }
        list.append(rows);
        list.scrollTop = list.scrollHeight;
      };
      window.arrive(1000);
    });
    await page.waitForFunction(() => document.querySelector('#message .ct-row') && document.querySelector('#message').innerText.includes('模拟译文'));
    const first = background;
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => window.arrive(200));
      const t = performance.now();
      const original = '测试输入 ' + i + ' 👋';
      await ui.fill('field',original);
      await ui.until(s => s.field.value === original);
      times.push(Math.round(performance.now()-t));
      await ui.click('field');
      await page.keyboard.press('Enter');
      await ui.until(s => s.field.value === approved[i] && !s.field.busy);
      assert.deepEqual(await page.evaluate(() => [sent,bodyText()]),[approved.slice(0,i),'']);
      await ui.click('field');
      await page.keyboard.press('Enter');
      await page.waitForFunction(n => sent.length === n,i+1);
      await ui.until(s => s.field.value === '' && !s.field.busy);
    }
    await page.waitForFunction(() => document.querySelector('#message .message-in:last-child').innerText.includes('模拟译文'));
    const result = await page.evaluate(() => ({
      rows:document.querySelectorAll('#message .message-in').length, longTasks, sent,
      duplicateRows:[...document.querySelectorAll('#message .message-in')].filter(n=>n.querySelectorAll('.ct-row').length>1).length
    }));
    assert.equal(result.rows,2000);
    assert.equal(result.duplicateRows,0);
    assert.deepEqual(result.sent,approved);
    assert.deepEqual(dialogs,[]);
    assert.equal(drafts,5);
    assert.ok(background > first);
    // A response missing the reference number must still require confirmation
    // under load. Dismissing that prompt cannot trigger a sixth submission.
    await ui.fill('field','编号 8675309');
    await page.keyboard.press('Enter');
    await ui.until(s => s.field.value === 'Approved' && !s.field.busy);
    const prompt = page.waitForEvent('dialog');
    await page.keyboard.press('Enter');
    await prompt;
    await ui.until(s => !s.field.busy && s.field.value === 'Approved');
    assert.equal(dialogs.length,1);
    assert.equal(dialogs[0][0],'confirm');
    assert.match(dialogs[0][1],/确认按当前内容发送/);
    assert.deepEqual(await page.evaluate(() => sent),approved);
    assert.equal(drafts,6);
    assert.deepEqual(errors,[]);
    console.log('PASS burst',JSON.stringify({...result,background,drafts,fillMs:times}));
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode=1; });
