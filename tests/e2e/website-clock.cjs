'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {attach, store, hooks} = require('./inject-host.cjs');
const {chatRoutes, editorKind, fixture, mountEditor} = require('./sites-send-safety.cjs');
const safePanel = require('../fixtures/safe-panel.cjs');
const checkClock = require('../fixtures/reply-clock.cjs');

async function run() {
  const browser = await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER || undefined});
  try {
    hooks.fetch = async d => ({status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
    for (const site of chatRoutes) {
      const page = await browser.newPage({serviceWorkers:'block'});
      page.setDefaultTimeout(7000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().isNavigationRequest()
        ? r.fulfill({contentType:'text/html',body:fixture(site,true)}) : r.abort());
      const url = 'https://'+site;
      const session = await page.context().newCDPSession(page);
      await attach(session, []);
      for (const method of ['enter','click']) {
        store['gm:translate:chat-tr-all-v3:'+new URL(url).origin] = {
          draft:'edge',reverse:'off',bubble:'off',lang:'en',sendMode:'quick',livePreview:false,
          btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true
        };
        await page.goto(url);
        await page.waitForFunction(() => !document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        await page.locator('#entry').evaluate(mountEditor,editorKind(site));
        const ui = await safePanel(page,session);
        await ui.until(s => s.field.clickable && s.shield.visible);
        await checkClock(page, ui, site, method, ['click','Hello']);
        assert.deepEqual(errors, [], site);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
