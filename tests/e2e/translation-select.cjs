// 气泡译文能用鼠标选中并复制。照 WhatsApp 搭：气泡外框禁止选中，只有原文那段能选；
// 网站在页面上监听鼠标按下（按在不是它自己文字的地方就取消，不让选）、监听复制（按自己的规则重拼剪贴板）。
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert');

(async () => {
  const app = path.resolve(process.argv[2] || 'payload/resources/app');
  const src = fs.readFileSync(path.join(app, 'patch', 'contentscript', 'wbx-translate.js'), 'utf8');
  const rules = src.match(/^\.ct-(?:row|actions)[^\n]*\{[\s\S]*?\}$/gm);
  assert.ok(rules && rules.length >= 3, 'translation row CSS not found');
  const guard = (src.match(/\/\* BT_TRANSLATION_SELECT_V1 \*\/[\s\S]*?\/\* \/BT_TRANSLATION_SELECT_V1 \*\//) || [''])[0];
  const browser = await chromium.launch();
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  // 补丁在网页自己的脚本之前运行（文档一开始就注入）：放在页面最前面
  const html = (`<script>${guard}</script><style>${rules.join('\n')}</style>
    <div id="app"><div id="bubble" style="width:300px;padding:10px;font:14px sans-serif;user-select:none;-webkit-user-select:none">
      <span class="copyable-text" style="user-select:text">I live with my kids (17 &amp; 21).</span>
      <div class="ct-row ct-row-in"><span id="tr">我和我的孩子们住在一起（17岁和21岁）。</span>
        <div class="ct-actions"><button>刷新</button></div></div>
    </div></div>
    <script>
      const root = document.getElementById('app');
      root.addEventListener('mousedown', e => { if (!e.target.closest('.copyable-text')) e.preventDefault(); });
      document.addEventListener('copy', e => { e.clipboardData.setData('text/plain', '[site] ' + document.querySelector('.copyable-text').textContent); e.preventDefault(); });
    </script>`);
  // 剪贴板只在 https 网页里能读：用一个假的 https 地址装这页
  await page.route('https://wa.test/', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto('https://wa.test/');
  const box = await page.locator('#tr').boundingBox();
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const sel = await page.evaluate(() => String(getSelection()));
  assert.ok(sel.includes('孩子们住在一起'), 'translation is not selectable, got: ' + JSON.stringify(sel));
  await page.keyboard.press('Control+C');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clip.includes('孩子们住在一起') && !clip.includes('[site]'), 'copied text is wrong: ' + JSON.stringify(clip));
  // 原文照旧归网站管
  const o = await page.locator('.copyable-text').boundingBox();
  await page.mouse.click(o.x + 2, o.y + o.height / 2, { clickCount: 3 });
  await page.keyboard.press('Control+C');
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).startsWith('[site]'), 'site copy of the original changed');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.ct-row')).pointerEvents), 'none', 'rest of the row still passes clicks through');
  await browser.close();
  console.log('translation-select: ok');
})().catch(e => { console.error(e); process.exit(1); });
