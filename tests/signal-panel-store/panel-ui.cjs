// Exercise the shipped HTML against the real C# listener with AppTests' two disposable accounts.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function run() {
  const base = process.argv[2];
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => new URL(route.request().url()).origin === base
      ? route.continue() : route.abort());
    const note = page.locator('[data-note="Account2"]');
    const other = page.locator('[data-note="Account3"]');
    const search = page.locator('#accountSearch');
    const toggle = page.locator('[data-account-auto="Account2"]');
    const more = page.locator('[data-more="Account2"] summary');
    async function request(method, path, click) {
      const [res] = await Promise.all([
        page.waitForResponse(r => r.url() === base + path && r.request().method() === method),
        click()
      ]);
      assert.equal(res.status(), 200, method + ' ' + path);
    }
    await page.goto(base + '/?manage=1');
    await note.waitFor();
    assert.equal(await note.inputValue(), '主号');
    await other.waitFor();
    await search.fill('主号');
    await other.waitFor({state:'hidden'});
    await note.waitFor();
    await search.fill('');
    await other.waitFor();
    await request('GET', '/api/state', () => page.locator('#refreshState').click());
    async function edit(value, enabled) {
      await request('PATCH','/api/accounts/Account2',async () => {
        await note.fill(value);
        await note.press('Tab');
      });
      await more.click();
      await request('PATCH','/api/accounts/Account2', () => toggle.setChecked(enabled));
      await page.reload();
      await note.waitFor();
      assert.equal(await note.inputValue(), value);
      assert.equal(await toggle.isChecked(), enabled);
      assert.equal(await other.inputValue(), '');
    }
    await edit('测试备注 72', false);
    await edit('主号', true);
    assert.deepEqual(errors, []);
    console.log('PASS panel UI: search, refresh, note, auto-start, reload and account isolation');
  } finally { await browser.close(); }
}
run().catch(err => {console.error(err);process.exitCode = 1;});
