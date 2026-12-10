// 回车翻译后输入框上面的中文回翻只占一行（鼠标移上去展开）；“已替换，再按 Enter 发送”只提示头 3 次
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert');

(async () => {
  const app = path.resolve(process.argv[2] || 'payload/resources/app');
  const src = fs.readFileSync(path.join(app, 'patch', 'contentscript', 'wbx-translate.js'), 'utf8');
  assert.ok(/cfg\.replacedHints \|\| 0\) < 3/.test(src), 'replaced hint is not limited');
  const rules = src.match(/^#bt-strip[^{\n]*\{[\s\S]*?\}$/gm);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<style>${rules.join('\n')}</style>
    <div id="bt-strip" style="left:20px;bottom:20px;width:420px">
      <div class="bt-strip-line" id="ct-reverse"><b>中文回翻</b><span>我才用了两个星期，还没有和任何人约会过。你呢，你有没有在上面和别人约会过？</span><button>↻</button></div>
    </div>`);
  const h = () => page.locator('#ct-reverse').evaluate(e => e.getBoundingClientRect().height);
  const one = await h();
  assert.ok(one <= 30, 'back-translation box is not one line: ' + one + 'px');
  await page.locator('#ct-reverse').hover();
  assert.ok(await h() > one + 10, 'hover does not show the full text');
  await browser.close();
  console.log('composer-less-cover: ok (' + one + 'px)');
})().catch(e => { console.error(e); process.exit(1); });
