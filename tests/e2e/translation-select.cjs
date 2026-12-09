// 气泡译文能用鼠标选中并复制（以前整行点击穿透，选不中）。WhatsApp 的气泡外框禁止选中，只有原文那段能选，测试照这样搭
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert');

(async () => {
  const app = path.resolve(process.argv[2] || 'payload/resources/app');
  const src = fs.readFileSync(path.join(app, 'patch', 'contentscript', 'wbx-translate.js'), 'utf8');
  const rules = src.match(/^\.ct-(?:row|actions)[^\n]*\{[\s\S]*?\}$/gm);
  assert.ok(rules && rules.length >= 3, 'translation row CSS not found');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<style>${rules.join('\n')}</style>
    <div id="bubble" style="width:300px;padding:10px;font:14px sans-serif;user-select:none;-webkit-user-select:none">
      <span style="user-select:text">I live with my kids (17 &amp; 21).</span>
      <div class="ct-row ct-row-in"><span id="tr">我和我的孩子们住在一起（17岁和21岁）。</span>
        <div class="ct-actions"><button>刷新</button></div></div>
    </div>`);
  const box = await page.locator('#tr').boundingBox();
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const sel = await page.evaluate(() => String(getSelection()));
  assert.ok(sel.includes('孩子们住在一起'), 'translation is not selectable, got: ' + JSON.stringify(sel));
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.ct-row')).pointerEvents), 'none', 'rest of the row still passes clicks through');
  await browser.close();
  console.log('translation-select: ok');
})().catch(e => { console.error(e); process.exit(1); });
