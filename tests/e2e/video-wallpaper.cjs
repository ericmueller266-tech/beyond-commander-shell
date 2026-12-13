// 动态壁纸：个性化里选视频 → 第一帧当静态画面、视频存在本机；切换工作区持续播放，兼容与流畅模式时暂停；保存后重开还在。
// 用法：node tests/e2e/video-wallpaper.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('node:path'), assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);
// 界面的安全策略不允许 eval：不用 waitForFunction，自己轮询
async function until(page, fn, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) { if (await page.evaluate(fn).catch(() => false)) return; if (Date.now() > end) throw Error('timed out: ' + fn); await page.waitForTimeout(100); }
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(8000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
      const battery = new EventTarget();
      battery.charging = true;
      Object.defineProperty(navigator, 'getBattery', { value: async () => battery });
      const S = { engines: { chrome: true, hy: {} }, workspaces: [], external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1, profilesRoot: 'D:\\p', activeId: null, embedding: true };
      localStorage.setItem('cmd:smooth', JSON.stringify('off'));   // 4 核的测试机上“自动”会打开流畅模式（视频本来就该暂停）
      const impl = { state: async () => S, signalWallpaper: async () => true, configurePet: async () => true };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    // 在页面里录一段 2 秒的 WebM 当测试视频
    const bytes = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d');
      const rec = new MediaRecorder(c.captureStream(15), { mimeType: 'video/webm' }); const parts = [];
      rec.ondataavailable = e => parts.push(e.data); rec.start();
      for (let i = 0; i < 30; i++) { g.fillStyle = `hsl(${i * 12},80%,50%)`; g.fillRect(0, 0, 320, 180); await new Promise(r => setTimeout(r, 66)); }
      rec.stop(); await new Promise(r => rec.onstop = r);
      return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
    });
    const edit = page.evaluate(() => CommanderAppearance.edit()).catch(() => {});
    const input = page.locator('#modalRoot input[type=file][accept*="video/mp4"]');
    await input.setInputFiles({ name: 'wave.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) });
    await until(page, () => /动态壁纸/.test(document.querySelector('#modalRoot .feedback')?.textContent || ''));
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await edit;
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cmd:appearance:v1')));
    assert.match(saved.wallVideo, /^v-/); assert.match(saved.wall, /^data:image\/webp/);
    await until(page, () => { const v = document.querySelector('.aurora .wall-video'); return v && !v.paused; });
    assert.ok(await page.evaluate(() => document.documentElement.hasAttribute('data-wall-video')));
    // 跨过一次 1500ms 轮询，检查同一个视频仍在推进。
    await page.evaluate(() => {
      document.getElementById('home').hidden = true;
      window.wallBefore = document.querySelector('.aurora .wall-video');
    });
    await page.waitForTimeout(1800);
    await page.evaluate(() => { window.wallTime = window.wallBefore.currentTime; });
    await until(page, () => {
      const v = document.querySelector('.aurora .wall-video');
      return v === window.wallBefore && !v.paused && v.currentTime !== window.wallTime && v.getClientRects().length;
    }, 4000);
    await page.evaluate(() => document.body.classList.add('g-compat'));
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(() => document.body.classList.remove('g-compat'));
    await until(page, () => !document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(async () => { (await navigator.getBattery()).charging = false; });
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(async () => { (await navigator.getBattery()).charging = true; });
    await until(page, () => !document.querySelector('.aurora .wall-video').paused, 4000);
    // 流畅模式 → 暂停
    await page.evaluate(() => document.documentElement.setAttribute('data-smooth', ''));
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(() => document.documentElement.removeAttribute('data-smooth'));
    // 自动模式在配置低的电脑上打开流畅模式，视频不播
    assert.ok(await page.evaluate(() => { localStorage.setItem('cmd:smooth', JSON.stringify('on')); applySmooth(); return document.documentElement.hasAttribute('data-smooth'); }));
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(() => { localStorage.setItem('cmd:smooth', JSON.stringify('off')); applySmooth(); });
    // 重开：视频从本机存储读回来接着播
    await page.reload(); await page.evaluate(() => document.querySelector('.splash')?.remove());
    await until(page, () => { const v = document.querySelector('.aurora .wall-video'); return v && v.src.startsWith('blob:') && !v.paused; });
    assert.deepEqual(errors, []);
    console.log('PASS video wallpaper: import, poster frame, keeps playing across workspaces, pauses in compatibility and smooth modes, survives restart');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
