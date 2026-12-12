// 首页右上角 AdsPower、比特浏览器两个状态能点：点开就是填 API Key / 本地接口的窗口，保存后交给主进程。
// 用法：node tests/e2e/engine-chips.cjs <payload 里的 ui 文件夹>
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
      const S = { engines: { chrome: true, ads: false, adsInstalled: true, bit: true, hy: {} }, workspaces: [], external: [], adsAll: [], bitAll: [], groups: [],
        sidebarOrder: [], theme: 'light', layoutEpoch: 1, profilesRoot: 'D:\\p', activeId: null, embedding: true, hasKey: false, bitUrl: '127.0.0.1:54345' };
      window.__calls = []; window.opened = [];
      const impl = { openAdsClient: async()=>window.opened.push("ads"), bitEditor: async()=>window.opened.push("bit"), state: async () => S, setKey: async k => { window.__calls.push(['setKey', k]); return true; },
        setBitConfig: async v => { window.__calls.push(['setBitConfig', v]); return true; },
        setAdsConfig: async v => { window.__calls.push(['setAdsConfig', v]); return true; } };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    const engines = page.locator('#engines');
    await engines.getByRole('button', { name: /AdsPower/ }).click();
    await page.getByLabel('本地接口地址').fill('50326');   // AdsPower 也能填本地接口端口（以前只有 Key）
    await page.getByLabel('API Key').fill('ads-key-123');
    await page.getByRole('button',{name:'打开 AdsPower'}).click();
    assert.deepEqual(await page.evaluate(()=>[window.opened,window.__calls]),[['ads'],[]]);
    assert.equal(await page.getByLabel('API Key').inputValue(),'ads-key-123');
    await page.getByRole('button', { name: '保存并连接' }).click();
    await page.locator('#modalRoot').waitFor({ state: 'hidden' });
    await engines.getByRole('button', { name: /比特浏览器/ }).click();
    await page.getByLabel('本地接口地址').fill('127.0.0.1:54346');
    await page.getByRole('button',{name:'打开比特浏览器'}).click();
    assert.deepEqual(await page.evaluate(()=>window.opened),['ads','bit']);
    await page.getByRole('button', { name: '保存并连接' }).click();
    await page.locator('#modalRoot').waitFor({ state: 'hidden' });
    const calls = await page.evaluate(() => window.__calls);
    assert.deepEqual(calls[0], ['setAdsConfig', { url: '50326', key: 'ads-key-123' }]);
    assert.equal(calls[1][0], 'setBitConfig'); assert.equal(calls[1][1].url, '127.0.0.1:54346');
    assert.match(await engines.getByRole('button', { name: /AdsPower/ }).getAttribute('title'), /填写 API Key/);
    assert.deepEqual(errors, []);
    console.log('PASS AdsPower and Bit status chips open their API dialogs and save');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
