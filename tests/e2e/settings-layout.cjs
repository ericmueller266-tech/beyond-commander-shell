// 设置界面：左边分类、右边内容；各项归到对的分类；搜索能跨分类找；流畅模式能切换并作用到界面。
// 用法：node tests/e2e/settings-layout.cjs <payload 里的 ui 文件夹> [截图文件]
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
      const S = { engines: { chrome: true, ads: true, adsInstalled: true, bit: true, hy: {} }, workspaces: [], external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
        profilesRoot: 'D:\\p', activeId: null, embedding: true, lock: { on: false } };
      const impl = { state: async () => S, versionInfo: async () => ({ label: '2.0', build: 'build-300' }) };
      window.releaseFixture={current:510,latest:510};
      impl.releaseCheck=async()=>window.releaseFixture;
      impl.releaseDownload=async build=>{window.downloaded=build;return true;};
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => { document.querySelector('.splash')?.remove(); localStorage.removeItem('cmd:settingsTab'); });
    page.evaluate(() => settings()).catch(() => {});
    const nav = page.locator('.settings2 .set-nav');
    await nav.waitFor();
    const tabs = await nav.locator('.set-tab').allTextContents();
    assert.deepEqual(tabs, ['外观', '流畅与省电', '窗口与启动', '翻译设置', '浏览器与账号', '锁屏', '资料与备份', '版本与诊断', '帮助']);
    const inGroup = async (tab, rows) => { await nav.getByRole('button', { name: tab, exact: true }).click();
      const text = await page.locator('.set-panel:not([hidden])').textContent(); for (const r of rows) assert.ok(text.includes(r), tab + ' has ' + r); };
    await inGroup('外观', ['主题', '壁纸主题', '全局壁纸', '个性化', '窗口玻璃边']);
    const shared=page.getByLabel('全局壁纸',{exact:true});
    assert.equal(await shared.isChecked(),false);
    await shared.check();
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1')).sharedWall),true);
    assert.equal(await page.locator('html[data-shared-wall]').count(),0,'no transparency without an imported wallpaper');
    await shared.uncheck();
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1')).sharedWall),false);
    await inGroup('流畅与省电', ['流畅模式', '后台窗口省电', '兼容显示模式', '背景极光流动']);
    await inGroup('窗口与启动', ['点击关闭按钮时', '启动时后台恢复上次的分身']);
    await inGroup('翻译设置', ['输入翻译通道', '消息翻译通道', '中文回翻通道', '对方语言', 'AI 密钥']);
    await inGroup('浏览器与账号', ['Signal', '谷歌 Chrome 分身保存目录', '比特浏览器', '重新检测']);
    await inGroup('版本与诊断', ['2.0', '导入更新包', '导出诊断包', '浏览器顶栏']);
    const check=page.getByRole('button',{name:'检查更新',exact:true});
    await check.click();
    await page.getByText('已是最新版本',{exact:true}).waitFor();
    await page.evaluate(()=>{window.releaseFixture.latest=511;return checkCommanderRelease();});
    assert.match(await page.locator('#releaseBanner').textContent(),/67\.0\.511/);
    await page.locator('.set-panel').getByText('下载新版',{exact:true}).click();
    assert.equal(await page.evaluate(()=>window.downloaded),511);
    await page.evaluate(()=>{document.querySelector('#releaseBanner button').click();return checkCommanderRelease();});
    assert.equal(await page.locator('#releaseBanner').count(),0);
    await page.evaluate(()=>{window.releaseFixture.latest=512;return checkCommanderRelease();});
    assert.match(await page.locator('#releaseBanner').textContent(),/67\.0\.512/);
    await page.evaluate(()=>{window.releaseFixture={error:'网络暂时不可用'};});
    await check.click();
    await page.getByText('网络暂时不可用',{exact:true}).waitFor();
    await page.locator('.set-search').fill('备份');
    const visible = await page.locator('.set-panel:not([hidden]) > .setrow:not([hidden]) > b').allTextContents();
    assert.ok(visible.includes('自动备份') && !visible.includes('主题') && !visible.includes('流畅模式'), 'search: ' + visible.join('|'));
    await page.locator('.set-search').fill('');
    await nav.getByRole('button', { name: '流畅与省电', exact: true }).click();
    if (process.argv[3]) await page.screenshot({ path: process.argv[3] });
    await page.getByLabel('流畅模式').selectOption('on');
    assert.ok(await page.evaluate(() => document.body.classList.contains('g-smooth') && document.documentElement.hasAttribute('data-smooth')));
    await page.getByLabel('流畅模式').selectOption('off');
    assert.ok(await page.evaluate(() => !document.body.classList.contains('g-smooth')));
    assert.deepEqual(errors, []);
    console.log('PASS settings: grouped tabs, search across groups, smooth mode');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
