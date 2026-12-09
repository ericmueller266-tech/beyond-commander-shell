// 指挥舱顶栏的「扩展」按钮：列出扩展，点了交给主进程弹扩展自己的弹窗；弹不出来时提示已显示原生顶栏。
// 用法：node tests/e2e/ext-button.cjs <payload 里的 ui 文件夹>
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
        profilesRoot: 'D:\\p', activeId: 5, embedding: true, navMode: true,
        workspaces: [{ key: 'chrome:a', type: 'chrome', name: 'a', state: 'open', tabId: 5 }] };
      window.__calls = []; window.__menus = []; window.__on = {};
      const impl = { state: async () => S,
        popupMenu: async items => { window.__menus.push(items); return window.__pick; },
        nav: async (kind, arg) => { window.__calls.push([kind, arg]);
          if (kind === 'extensions') return [{ id: 'a'.repeat(32), name: 'MetaMask', popup: 'popup.html' }, { id: 'b'.repeat(32), name: 'Grammarly', popup: '' }, { id: 'c'.repeat(32), name: 'NordPass', popup: 'p.html', off: true }];
          if (kind === 'extOpen') return arg.id === 'a'.repeat(32) ? { ok: true } : { ok: false, native: true };
          return true; } };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? (ev, fn) => { window.__on[ev] = fn; } : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    await page.evaluate(() => window.__on.navbar({ tabId: 5, supported: true, active: 't1', tabs: [{ id: 't1', title: 'x', url: 'https://x.test/' }], url: 'https://x.test/' }));
    const btn = page.locator('#navExt');
    assert.equal(await btn.isDisabled(), false);
    await page.evaluate(() => { window.__pick = 'ext:' + 'a'.repeat(32); });
    await page.evaluate(() => document.getElementById('navExt').click());
    await page.waitForFunction(() => window.__calls.some(c => c[0] === 'extOpen'));
    const menu = await page.evaluate(() => window.__menus[0].map(i => i.label || (i.sep ? '-' : '')));
    assert.deepEqual(menu.slice(0, 3), ['MetaMask', 'Grammarly', 'NordPass（已关闭）']);
    assert.equal(await page.evaluate(() => window.__menus[0][2].enabled), false, 'disabled extension is greyed');
    assert.ok(menu.includes('管理扩展程序（打开 / 关闭扩展）'));
    const open = await page.evaluate(() => window.__calls.find(c => c[0] === 'extOpen')[1]);
    assert.equal(open.popup, 'popup.html'); assert.equal(open.tabId, 5);
    await page.evaluate(() => { window.__pick = 'ext:' + 'b'.repeat(32); });
    await page.evaluate(() => document.getElementById('navExt').click());
    await page.waitForFunction(() => /拼图图标/.test(document.getElementById('msg').textContent));
    await page.evaluate(() => { window.__pick = 'manage'; });
    await page.evaluate(() => document.getElementById('navExt').click());
    await page.waitForFunction(() => window.__calls.some(c => c[0] === 'extManage'));
    assert.deepEqual(errors, []);
    console.log('PASS top bar extension button lists extensions and opens their popup');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
