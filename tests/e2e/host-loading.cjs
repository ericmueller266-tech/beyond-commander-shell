// 工作台显示区的“窗口载入中”加载动画：浏览器已经显示出来时不能还垫在下面
// （以前一直垫着：点进网页、最小化再还原时浏览器换窗口的那一两帧，动画就闪一下，所有网页都这样）。
// 用真的 ui/index.html + app.js，假的主进程接口。任何一步不对就失败（退出码 1）。
// 用法：node tests/e2e/host-loading.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('path');
const UI = path.resolve(process.argv[2]);
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const S = {
      engines: { chrome: true, chromePath: 'C:\\chrome.exe', ads: true, adsBase: 'http://local.adspower.net:50325', signal: true, localMT: true },
      workspaces: [
        { key: 'chrome:a', type: 'chrome', name: '美国客户-01', note: '', state: 'open', tabId: 1 },
        { key: 'chrome:b', type: 'chrome', name: '英国客户', note: '', state: 'open', tabId: 2 },
      ],
      external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
      profilesRoot: 'D:\\profiles', activeId: null, hasKey: false, embedding: true, restoreOnStart: true,
    };
    window.__ls = {}; window.__S = S;
    const fn = (name) => () => Promise.resolve(name === 'state' ? S : null);
    window.bt = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : k === 'on' ? (ch, f) => { window.__ls[ch] = f; } : fn(k)) });
  });
  await page.goto('file://' + path.join(UI, 'index.html'));
  await page.waitForTimeout(400);
  const assert = require('node:assert/strict');
  async function rename(value, button) {
    await page.locator('#btnHome').click({button:'right'});
    await page.getByRole('textbox', {name:'指挥舱名称'}).fill(value);
    await page.getByRole('button', {name:button, exact:true}).click();
  }
  await rename('我的工作台', '保存');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('commanderName')?.textContent === '我的工作台');
  assert.equal(await page.locator('.splash h1').textContent(), '我的工作台');
  assert.equal(await page.locator('.splash').getAttribute('aria-label'), '我的工作台正在启动');
  await page.evaluate(() => window.__ls.state({...window.__S, locked:true}));
  assert.equal(await page.locator('#lockTitle').textContent(), '我的工作台已锁定');
  assert.equal(await page.locator('#lock').isVisible(), true);
  await page.evaluate(() => window.__ls.state({...window.__S, locked:false}));
  await rename('不保存', '取消');
  assert.equal(await page.locator('#commanderName').textContent(), '我的工作台');
  assert.equal(await page.locator('#btnHome #brandCount').count(), 1);
  await rename(' ', '保存');
  assert.equal(await page.locator('#commanderName').textContent(), '出海指挥舱');
  assert.equal(await page.locator('#lockTitle').textContent(), '出海指挥舱已锁定');
  await page.reload();
  assert.equal(await page.locator('.splash h1').textContent(), '出海指挥舱');
  const look = () => page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('hostWait'));
    return { display: cs.display, opacity: Number(cs.opacity) };
  });
  const failures = [];
  const expect = async (what, ms, test) => { await page.waitForTimeout(ms); const v = await look(); const ok = test(v); console.log((ok ? 'ok   ' : 'FAIL ') + what, JSON.stringify(v)); if (!ok) failures.push(what); };

  await page.evaluate(() => { window.__S.activeId = 1; window.__ls.state({ ...window.__S }); });
  await expect('打开窗口、还没显示出来：前 0.35 秒看不到加载动画', 60, (v) => v.display !== 'none' && v.opacity < 0.05);
  await expect('打开很久还没显示出来：显示加载动画', 1500, (v) => v.display !== 'none' && v.opacity > 0.9);
  await page.evaluate(() => window.__ls.selection({ activeId: 1, shownId: 1, layoutEpoch: 1, navMode: false }));
  await expect('浏览器显示出来了：下面不再垫加载动画', 60, (v) => v.display === 'none');
  await page.evaluate(() => window.__ls.selection({ activeId: 2, shownId: null, layoutEpoch: 2, navMode: false }));
  await expect('切到另一个窗口：前 0.35 秒看不到加载动画', 60, (v) => v.display !== 'none' && v.opacity < 0.05);
  await page.evaluate(() => window.__ls.selection({ activeId: 2, shownId: 2, layoutEpoch: 2, navMode: false }));
  await expect('另一个窗口显示出来了：下面不再垫加载动画', 60, (v) => v.display === 'none');
  await page.evaluate(() => { Object.assign(window.__S, { activeId: 2, shownId: 2, layoutEpoch: 2 }); window.__ls.state({ ...window.__S }); });
  await expect('普通的状态刷新不会把加载动画叫回来', 300, (v) => v.display === 'none');

  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch((e) => { console.error(e); process.exit(1); });
