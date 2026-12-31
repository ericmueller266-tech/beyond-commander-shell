// 谷歌分身右键「创建桌面快捷方式」：菜单里有这一项（只有谷歌分身有），点了交给主进程，弹窗说清卸载后也能用；分身开着时提醒先关掉。
// 用法：node tests/e2e/chrome-shortcut.cjs <payload 里的 ui 文件夹>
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
        profilesRoot: 'D:\\p', activeId: 5, navMode:true, embedding: true,
        workspaces: [{ key: 'chrome:客户 A', type: 'chrome', name: '客户 A', state: 'open', tabId: 5 }, { key: 'ads:k1', type: 'ads', name: 'ads one', state: 'closed', serial: 1 }] };
      window.__events = {}; window.__calls = []; window.__menus = [];
      window.reloads=[];const impl = { nav: async (kind,arg)=>{if(kind==='reloadPatch')window.reloads.push(arg);return true;},state: async () => S,
        popupMenu: async items => { window.__menus.push(items.map(i => i.id || i.label || (i.sep ? '-' : ''))); return window.__pick; },
        chromeShortcut: async name => { window.__calls.push(name); return { ok: true, file: '客户 A - 谷歌分身.lnk', open: true }; } };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? (name,cb) => { window.__events[name]=cb; } : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    await page.evaluate(() => { window.__pick = null; });
    await page.locator('.ws', { hasText: 'ads one' }).first().click({ button: 'right' });
    await page.waitForFunction(() => window.__menus.length === 1);
    assert.ok(!(await page.evaluate(() => window.__menus[0])).includes('shortcut'), 'only Chrome profiles get a desktop shortcut');
    await page.evaluate(() => { window.__pick = 'shortcut'; });
    await page.locator('.ws', { hasText: '客户 A' }).first().click({ button: 'right' });
    await page.waitForFunction(() => window.__calls.length === 1);
    assert.ok((await page.evaluate(() => window.__menus[1])).includes('shortcut'));
    assert.equal(await page.evaluate(() => window.__calls[0]), '客户 A');
    const modal = page.locator('#modalRoot');
    await modal.getByText('已创建桌面快捷方式').waitFor();
    assert.match(await modal.textContent(), /客户 A - 谷歌分身/);
    assert.match(await modal.textContent(), /卸载指挥舱时选择保留资料/);
    assert.match(await modal.textContent(), /先在指挥舱里关掉它/);
    await modal.getByRole('button', { name: '知道了' }).click();
    await modal.waitFor({ state: 'hidden' });
    await page.evaluate(()=>{window.__pick='reloadPatch';window.__events.navbar({
      tabId:5,active:'target-fixture',supported:true,url:'https://example.test/',
      tabs:[{id:'pin-fixture',title:'Pinned',pinId:'pin'},{id:'target-fixture',title:'Normal'}]
    });});
    const profile=page.locator('.ws',{hasText:'客户 A'}).first();
    await profile.click({button:'right'});
    await modal.getByText(/未发送的文字/).waitFor();
    assert.ok(await page.evaluate(()=>window.__menus.at(-1).includes('reloadPatch')));
    await modal.getByRole('button',{name:'取消'}).click();
    assert.deepEqual(await page.evaluate(()=>window.reloads),[]);
    await profile.click({button:'right'});
    await modal.getByRole('button',{name:'重新载入',exact:true}).click();
    await page.waitForFunction(()=>window.reloads.length===1);
    assert.deepEqual(await page.evaluate(()=>window.reloads),[{tabId:5,target:'target-fixture'}]);
    await page.evaluate(async()=>{
      window.__pick=null;
    });
    for(const selector of ['.nav-tab:not(.pinned)','.nav-tab.pinned'])
      await page.locator('#navTabs '+selector).click({button:'right'});
    const menus=await page.evaluate(()=>window.__menus.slice(-2));
    for(const items of menus){
      assert.equal(items[0],'structure');
      assert.ok(!items.some(id=>/^neat/i.test(id)));
    }
    assert.ok(menus[0].includes('pin')&&menus[1].includes('unpin')&&menus[1].includes('manageTab')&&!menus[1].includes('moveLeft'));
    assert.deepEqual(errors, []);
    console.log('PASS Chrome profile context menu creates a desktop shortcut');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
