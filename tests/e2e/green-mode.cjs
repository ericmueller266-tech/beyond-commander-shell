// 绿色模式（只多开）的界面：设置里的全局开关、右键账号的单独设置、首页卡片的「绿色」标签。
// 用真的 ui/index.html + app.js，假的主进程接口（记下调用）。用法：node tests/e2e/green-mode.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('path');
const assert = require('node:assert/strict');
const sites = require('../../frontend/adapters/registry.json');
const UI = path.resolve(process.argv[2]);

// 窗口管理按宿主类型分流。这里验证真实菜单、确认弹窗和发给宿主的命令，
// 不连接站点，不把合成的状态回推当成 Win32 窗口已经重新嵌入。
async function checkWorkspaceModes(page) {
  const cases = [
    ...sites.map(site => [site.id, site.desktop ? 'signalDesktop' : 'chrome', site.launchUrl]),
    ['signal-web', 'chrome', 'http://127.0.0.1:7701/?chat=1'], // OpenSignalWebAccount 为网页桥创建 Chrome 分身。
    ['ads-sample', 'ads', 'https://example.invalid/ads'], ['bit-sample', 'bit', 'https://example.invalid/bit'],
  ];
  const actions = () => page.evaluate(() => window.__calls.filter(([n]) =>
    ['setGreenMode', 'releaseWs', 'reclaimWs', 'sdAction', 'openWs', 'select'].includes(n)));
  const choose = async (id, button, warning) => {
    const items = await page.evaluate(id => {
      window.__calls.length = 0;
      window.__picks.push(id);
      window.__action = wsMenu(window.__S.workspaces[0]);
      return window.__menus.at(-1);
    }, id);
    assert.ok(items.some(item => item.id === id || item.sub?.some(child => child.id === id)), '缺少菜单项 ' + id);
    if (button) {
      const modal = page.locator('#modalRoot');
      await modal.waitFor();
      assert.match(await modal.innerText(), warning);
      assert.deepEqual(await actions(), [], '确认前不能改变窗口状态');
      await modal.getByRole('button', { name: button, exact: true }).click();
    }
    await page.evaluate(() => window.__action);
    return items;
  };
  for (const [name, type, url] of cases) {
    const desktop = type === 'signalDesktop';
    const key = desktop ? 'signalDesktop:Account1-0000000000000001' : type + ':' + name;
    const release = desktop ? 'sdRelease' : 'release';
    const push = (state, tabId, green) => page.evaluate(({ key, type, name, url, state, tabId, green }) => {
      window.__S = { ...window.__S, greenMode: false, activeId: tabId, navMode: !!(url && tabId),
        greenOverrides: green ? { [key]: true } : {},
        workspaces: [{ key, type, name, state, tabId }, { key: 'chrome:other', name: 'other', type: 'chrome', state: 'open', tabId: 7 }] };
      window.__ls.state(window.__S);
      if (url && tabId) window.__ls.navbar({ tabId, active: name, supported: true, url, tabs: [{ id: name, title: name, url }] });
    }, { key, type, name, url, state, tabId, green });
    if (!desktop) assert.ok(url, name + ' 需要模拟导航地址');
    await push('open', 11, false);
    await choose('green:on', '取消', /中文发送保护/);
    assert.deepEqual(await actions(), [], name + ' 取消绿色模式');
    await choose('green:on', '确认并刷新', /中文发送保护/);
    assert.deepEqual(await actions(), [['setGreenMode', { key, value: true }]], name);
    await push('open', 11, true);
    await choose(release, '取消', /中文(发送保护|拦截)/);
    assert.deepEqual(await actions(), [], name + ' 取消释放');
    const released = await choose(release, '释放', /绿色模式/);
    assert.ok(!released.some(i => i.id === (desktop ? 'release' : 'sdRelease')), name);
    assert.deepEqual(await actions(), [desktop ? ['sdAction', key, 'release'] : ['releaseWs', key]], name);
    // Signal 桌面视图释放后变为 closed，普通浏览器则进入 released。
    await push(desktop ? 'closed' : 'released', null, true);
    const outside = await choose(desktop ? 'open' : 'reclaim');
    assert.ok(!outside.some(i => ['release', 'sdRelease'].includes(i.id)), name);
    assert.deepEqual(await actions(), [[desktop ? 'openWs' : 'reclaimWs', key]], name);
    await push('open', 22, true);
    if (!desktop) {
      await page.evaluate(() => window.__ls.navbar({ tabId: 11, active: 'old', url: 'about:blank', tabs: [] }));
      assert.equal(await page.locator('#navAddr').inputValue(), url, name + ' 收回后不得回退到旧窗口的迟到状态');
    }
    const back = await choose('open');
    assert.ok(back.some(i => i.label === '绿色模式：开'), name + ' 收回后沿用独立设置');
    assert.deepEqual(await actions(), [['select', 22]], name + ' 不能再选旧窗口');
    await choose('green:off', '确认并刷新', /等发送保护就绪/);
    assert.deepEqual(await actions(), [['setGreenMode', { key, value: false }]], name);
    console.log('green-mode IPC ok:', name, type);
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const S = {
      engines: { chrome: true, chromePath: 'C:\\chrome.exe', ads: true, signal: true },
      workspaces: [
        { key: 'chrome:a', type: 'chrome', name: '美国客户', note: '', state: 'closed' },
        { key: 'ads:k1', type: 'ads', name: '英国客户', note: '', state: 'closed' },
      ],
      external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
      profilesRoot: 'D:\\profiles', activeId: null, navMode: false, embedding: true, greenMode: false, greenOverrides: {},
    };
    window.__S = S; window.__calls = []; window.__menus = []; window.__picks = []; window.__ls = {};
    const fn = name => (...args) => {
      window.__calls.push([name, ...args]);
      if (name === 'popupMenu') { window.__menus.push(args[0]); return Promise.resolve(window.__picks.shift() ?? null); }
      return Promise.resolve(name === 'state' ? S : null);
    };
    window.bt = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : k === 'on' ? (ch, f) => { window.__ls[ch] = f; } : fn(k)) });
  });
  await page.goto('file://' + path.join(UI, 'index.html'));
  await page.waitForTimeout(500);
  const calls = name => page.evaluate(n => window.__calls.filter(c => c[0] === n).map(c => c.slice(1)), name);

  const confirmReload=()=>page.getByRole('button',{name:'确认并刷新'}).click();
  // 1. 设置 → 绿色模式（只多开）：打勾 → setGreenMode({ global: true })
  await page.evaluate(() => { settings(); });
  await page.waitForTimeout(300);
  const box = page.getByLabel('绿色模式（只多开）');
  assert.equal(await box.count(), 1, '设置里有绿色模式开关');
  assert.equal(await box.isChecked(), false);
  // 设置分了几页：先切到开关所在的那一页；开关是自绘的（真正的勾选框是隐藏的），点它所在的那一行，和用户一样
  const group = await box.evaluate(b => b.closest('.set-panel')?.dataset.group);
  if (group) await page.locator('.set-tab[data-group="' + group + '"]').click();
  await page.locator('label.setrow', { has: box }).click();
  await page.getByRole('button',{name:'取消',exact:true}).click();
  assert.deepEqual(await calls('setGreenMode'),[]);
  if (group) await page.locator('.set-tab[data-group="' + group + '"]').click();
  await page.locator('label.setrow', { has: box }).click();
  await confirmReload();
  await page.waitForTimeout(100);
  assert.deepEqual(await calls('setGreenMode'), [[{ global: true }]], '打勾 = 全局开');

  // 2. 右键账号：菜单里有「绿色模式：关（跟随全局）」，选「开」→ setGreenMode({ key, value: true })
  await page.evaluate(() => { window.__picks.push('green:on'); wsMenu(window.__S.workspaces[0]); });
  await confirmReload();
  await page.waitForTimeout(200);
  const menu = await page.evaluate(() => window.__menus.at(-1));
  const item = menu.find(i => i && i.label && i.label.startsWith('绿色模式'));
  assert.ok(item, '右键菜单里有绿色模式');
  assert.equal(item.label, '绿色模式：关（跟随全局）');
  assert.deepEqual(item.sub.map(s => s.id), ['green:follow', 'green:on', 'green:off']);
  assert.equal(item.sub[0].checked, true);
  assert.deepEqual((await calls('setGreenMode')).at(-1), [{ key: 'chrome:a', value: true }]);

  // 3. 主进程推来新状态：这个账号单独开了 → 菜单显示「开」，卡片上有「绿色」标签；另一个账号没有
  await page.evaluate(() => { const S = { ...window.__S, greenOverrides: { 'chrome:a': true } }; window.__S = S; window.__ls.state(S); });
  await page.waitForTimeout(400);
  const tags = await page.evaluate(() => [...document.querySelectorAll('.bg-tag.green-mode')].map(t => t.closest('.tile')?.textContent || ''));
  assert.equal(tags.length >= 1, true, '绿色模式的账号卡片上有「绿色」标签');
  assert.ok(tags.every(t => t.includes('美国客户')), '只有单独开了的那个账号有标签');
  await page.evaluate(() => { window.__picks.push('green:follow'); wsMenu(window.__S.workspaces[0]); });
  await confirmReload();
  await page.waitForTimeout(200);
  const menu2 = await page.evaluate(() => window.__menus.at(-1));
  const item2 = menu2.find(i => i && i.label && i.label.startsWith('绿色模式'));
  assert.equal(item2.label, '绿色模式：开');
  assert.equal(item2.sub[1].checked, true);
  assert.deepEqual((await calls('setGreenMode')).at(-1), [{ key: 'chrome:a', value: null }], '选「跟随全局」= 去掉单独设置');

  await checkWorkspaceModes(page);
  assert.deepEqual(errors, []);
  console.log('green-mode: ok');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
