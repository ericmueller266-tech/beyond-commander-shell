// Exercise the shipped HTML against the real C# listener with AppTests' isolated disposable accounts.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function run() {
  const base = process.argv[2];
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await context.route('**/*', route => new URL(route.request().url()).origin === base
      ? route.continue() : route.abort());
    const note = page.locator('[data-note="Account2"]');
    const other = page.locator('[data-note="Account3"]');
    const search = page.locator('#accountSearch');
    const toggle = page.locator('[data-account-auto="Account2"]');
    const more = page.locator('[data-more="Account2"] summary');
    async function request(method, path, click, expectedStatus = 200) {
      const [res] = await Promise.all([
        page.waitForResponse(r => r.url() === base + path && r.request().method() === method),
        click()
      ]);
      assert.equal(res.status(), expectedStatus, method + ' ' + path);
      return res;
    }
    await page.goto(base + '/?manage=1');
    await note.waitFor();
    assert.equal(await note.inputValue(), '主号');
    await other.waitFor();
    await search.fill('主号');
    await other.waitFor({ state: 'hidden' });
    await note.waitFor();
    await search.fill('');
    await other.waitFor();
    await request('GET', '/api/state', () => page.locator('#refreshState').click());
    async function edit(value, enabled) {
      await request('PATCH', '/api/accounts/Account2', async () => {
        await note.fill(value);
        await note.press('Tab');
      });
      await more.click();
      await request('PATCH', '/api/accounts/Account2', () => toggle.setChecked(enabled));
      await page.reload();
      await note.waitFor();
      assert.equal(await note.inputValue(), value);
      assert.equal(await toggle.isChecked(), enabled);
      assert.equal(await other.inputValue(), '');
    }
    await edit('测试备注 72', false);
    await edit('主号', true);

    // 1. Desktop shortcut button
    await page.locator('[data-shortcut="Account2"]:not([disabled])').waitFor();
    await request('POST', '/api/desktop-shortcut', () => page.locator('[data-shortcut="Account2"]').click());
    await page.locator('[data-account="Account2"] .account-notice', { hasText: 'Signal - Account2.lnk' }).waitFor();

    // 2. Invalid proxy feedback & button recovery
    await more.click();
    const proxyInput = page.locator('[data-proxy="Account2"]');
    const proxySave = page.locator('[data-proxy-save="Account2"]');
    await proxyInput.fill('not-a-valid-proxy');
    await page.locator('[data-proxy-save="Account2"]:not([disabled])').waitFor();
    await request('PATCH', '/api/accounts/Account2', () => proxySave.click(), 500);
    await page.locator('[data-account="Account2"] .proxy-state', { hasText: '保存失败' }).waitFor();
    await page.locator('[data-proxy-save="Account2"]:not([disabled])').waitFor();
    await proxyInput.fill('');
    await request('PATCH', '/api/accounts/Account2', () => proxySave.click(), 200);
    await page.locator('[data-account="Account2"] .proxy-state', { hasText: '已改为直连' }).waitFor();

    // 3. Start account -> ready with Open Chat link -> Stop account
    await page.locator('[data-start="Account2"]:not([disabled])').waitFor();
    await request('POST', '/api/start', () => page.locator('[data-start="Account2"]').click());
    const openChat = page.locator('[data-account="Account2"] .account-actions a.btn', { hasText: '打开聊天' });
    await openChat.waitFor({ timeout: 30000 });
    assert.match(await openChat.getAttribute('href') || '', /^http:\/\/127\.0\.0\.1:\d+$/);
    await page.locator('[data-stop="Account2"]:not([disabled])').waitFor();
    await request('POST', '/api/stop', () => page.locator('[data-stop="Account2"]').click());
    await page.locator('[data-start="Account2"]:not([disabled])').waitFor({ timeout: 20000 });

    // 4. Add new test account -> wait ready -> delete with confirmation -> verify isolation
    await page.locator('#add:not([disabled])').waitFor();
    const addRes = await request('POST', '/api/accounts', () => page.locator('#add').click());
    const added = (await addRes.json()).addedAccountName;
    assert.match(added, /^Account\d+$/);
    const addedCard = page.locator(`[data-account="${added}"]`);
    await addedCard.waitFor();
    await addedCard.locator('.account-actions a.btn', { hasText: '打开聊天' }).waitFor({ timeout: 30000 });
    await addedCard.locator(`[data-more="${added}"] summary`).click();
    await addedCard.locator(`[data-del="${added}"]:not([disabled])`).waitFor();
    page.once('dialog', d => d.accept());
    await request('DELETE', `/api/accounts/${encodeURIComponent(added)}`, () => addedCard.locator(`[data-del="${added}"]`).click());
    await addedCard.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-account="Account2"]').count(), 1);
    assert.equal(await page.locator('[data-account="Account3"]').count(), 1);

    assert.deepEqual(errors, []);
    console.log('PASS panel UI: search, refresh, note, auto-start, shortcut, proxy error recovery, start/stop, add/delete and isolation');
  } finally { await browser.close(); }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
