// “已替换，再按 Enter 发送”提示条不盖住输入框上方的中文回翻（回翻变高时也不盖）
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert');

(async () => {
  const app = path.resolve(process.argv[2] || 'payload/resources/app');
  const src = fs.readFileSync(path.join(app, 'patch', 'contentscript', 'wbx-translate.js'), 'utf8');
  const fn = src.match(/    function placeToast\(\) \{[\s\S]*?\n    \}\n/);
  assert.ok(fn, 'placeToast not found');
  assert.ok(src.includes('toast.hidden = false; placeToast();'), 'notify does not place the toast');
  assert.ok(src.includes('new ResizeObserver(() => placeToast()).observe(strip)'), 'toast does not follow the strip height');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.setContent(`
    <div id="bt-strip" style="position:fixed;left:20px;width:600px;bottom:60px;display:flex;flex-direction:column;font:13px/1.55 sans-serif">
      <div id="ct-reverse" style="padding:8px;background:#123"><b>中文回翻</b><span id="t">我才用了两个星期，还没有和任何人约会过。</span></div>
    </div>
    <div id="ct-toast" style="position:fixed;left:50%;transform:translateX(-50%);bottom:132px;padding:10px 14px;background:#15202f;color:#fff">已替换，再按 Enter 发送；Ctrl+Z 撤销</div>
    <script>const strip = document.getElementById('bt-strip'), toast = document.getElementById('ct-toast');
    ${fn[0]}
    new ResizeObserver(() => placeToast()).observe(strip); placeToast();</script>`);
  const overlap = () => page.evaluate(() => {
    const a = document.getElementById('bt-strip').getBoundingClientRect(), b = document.getElementById('ct-toast').getBoundingClientRect();
    return Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  });
  await page.waitForTimeout(100);
  assert.strictEqual(await overlap(), 0, 'toast covers the back-translation');
  await page.evaluate(() => { document.getElementById('t').textContent = '我才用了两个星期，还没有和任何人约会过。你呢，你有没有在上面和别人约会过？'.repeat(5); });
  await page.waitForTimeout(150);
  assert.strictEqual(await overlap(), 0, 'toast covers the back-translation after it grew');
  await browser.close();
  console.log('composer-less-cover: ok');
})().catch(e => { console.error(e); process.exit(1); });
