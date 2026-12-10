// 聊天停在最底部时，加译文 / 译文变高后仍停在最底部；往上翻着看旧消息时不被拉到底部
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert');

(async () => {
  const app = path.resolve(process.argv[2] || 'payload/resources/app');
  const src = fs.readFileSync(path.join(app, 'patch', 'contentscript', 'wbx-translate.js'), 'utf8');
  const block = (src.match(/\/\* BT_TRANSLATION_BOTTOM_V1 \*\/[\s\S]*?\/\* \/BT_TRANSLATION_BOTTOM_V1 \*\//) || [''])[0];
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const msgs = Array.from({ length: 40 }, (_, i) => `<div class="msg" style="padding:6px;margin:4px;background:#eee">message ${i}</div>`).join('');
  await page.setContent(`<script>${block}</script>
    <div id="list" style="height:400px;overflow-y:auto;font:14px sans-serif">${msgs}</div>`);
  const gap = () => page.evaluate(() => { const s = document.getElementById('list'); return s.scrollHeight - s.scrollTop - s.clientHeight; });
  const addRows = (text) => page.evaluate(t => {
    for (const m of document.querySelectorAll('.msg')) {
      const row = document.createElement('div'); row.className = 'ct-row';
      const span = document.createElement('span'); span.textContent = '翻译中…'; row.append(span); m.append(row);
      setTimeout(() => { span.textContent = t; }, 150);
    }
  }, text);
  const long = '这是一段比较长的译文，会换成好几行。'.repeat(4);

  // 1）打开聊天：网站先滚到底部，再加译文、译文出来变高
  await page.evaluate(() => { const s = document.getElementById('list'); s.scrollTop = s.scrollHeight; });
  await page.waitForTimeout(100);
  await addRows(long);
  await page.waitForTimeout(600);
  assert.ok(await gap() <= 2, 'not at the bottom after translations were added, gap ' + await gap());

  // 2）往上翻着看：加新的译文不把人拉到底部
  await page.evaluate(() => { document.getElementById('list').scrollTop = 200; });
  await page.waitForTimeout(100);
  const before = await page.evaluate(() => document.getElementById('list').scrollTop);
  await page.evaluate(() => document.querySelectorAll('.ct-row').forEach(r => r.remove()));
  await addRows(long);
  await page.waitForTimeout(600);
  assert.ok(await gap() > 100, 'reading older messages was pulled to the bottom');
  await browser.close();
  console.log('translation-bottom: ok (kept scrollTop near ' + before + ')');
})().catch(e => { console.error(e); process.exit(1); });
