const { chromium } = require('playwright');
const path = require('node:path'), assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(6000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const S = { engines: { chrome: true, hy: {} }, external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
        profilesRoot: 'D:\\p', activeId: 5, embedding: true,
        workspaces: [{ key: 'chrome:客户 A', type: 'chrome', name: '客户 A', state: 'open', tabId: 5 }, { key:'signalDesktop:Account1-fake', type:'signalDesktop',name:'信号桌面端 · Account1',state:'open',tabId:6 }] };
      window.__calls = []; window.__menus = [];
      window.reloads=[];const impl = {sdList:async()=>({installed:true,accounts:[{key:'signalDesktop:Account1-fake',name:'Account1',running:true}]}),sdAdd:async key=>window.__calls.push(key),nav: async (kind,arg)=>{if(kind==='reloadPatch')window.reloads.push(arg);return true;},state: async () => S,
        popupMenu: async items => { window.__menus.push(items.map(i => i.id || i.label || (i.sep ? '-' : ''))); return window.__pick; },
        chromeShortcut: async name => { window.__calls.push(name); return { ok: true, file: '客户 A - 谷歌分身.lnk', open: true }; } };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    await page.evaluate(() => { window.__pick = null; });
    await page.locator('.ws',{hasText:'Account1'}).first().click({button:'right'});
    await page.waitForFunction(()=>window.__menus.length);
    const items=await page.evaluate(()=>window.__menus[0]);
    for(const id of ['sdReload','sdRelease','sdHide','badgeColor','autoLaunch','notifications','sdAccounts','rename','icon','note','remove'])assert(items.includes(id),id);
    for(const id of ['release','chromeMode','shortcut'])assert(!items.includes(id),id);
    await page.evaluate(()=>window.__pick='badgeColor');
    const openBadge=()=>page.locator('.ws',{hasText:'Account1'}).first().click({button:'right'});
    await openBadge();
    await page.getByRole('button',{name:'#029d88'}).click();
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await openBadge();
    assert.equal(await page.getByLabel('通知角标颜色',{exact:true}).inputValue(),'#029d88');
    await page.getByRole('button',{name:'恢复默认',exact:true}).click();
    await page.locator('#btnAdd').click();
    await page.locator('.choice',{hasText:'信号桌面端'}).click();
    await page.locator('.choice',{hasText:'Account1'}).click();
    assert.deepEqual(await page.evaluate(()=>window.__calls),['signalDesktop:Account1-fake']);
    assert.deepEqual(errors,[]);
    console.log('PASS desktop Signal menu and linked account picker');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
