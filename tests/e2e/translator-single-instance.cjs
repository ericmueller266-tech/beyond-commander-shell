// 同一个网页里只跑一份翻译：两个不同的隔离环境（旧扩展 + 指挥舱注入）都放了翻译脚本时，第二份不能再跑；
// 同一个环境里重复放也不跑；先跑的那份初始化失败（标成 failed）时，别的环境里的可以接手。
// 用 payload 里准备好的 wbx-translate.js 的开头那段（防重复逻辑）在真浏览器的隔离环境里跑。
// 用法：node tests/e2e/translator-single-instance.cjs <payload 里的 resources/app/patch 文件夹>
const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(path.resolve(process.argv[2]), 'contentscript', 'wbx-translate.js'), 'utf8');
const start = source.indexOf('(async () => {');
const end = source.indexOf('globalThis.__btLoaded.translate = Date.now();');
assert.ok(start > 0 && end > start, 'translator start not found');
const harness = source.slice(start, end) + 'globalThis.__btLoaded.translate = Date.now();\n' +
  "document.documentElement.dataset.translators = String((+document.documentElement.dataset.translators || 0) + 1);\n})();";
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<html><body>chat</body></html>');
    const cdp = await page.context().newCDPSession(page);
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const world = async name => (await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: name })).executionContextId;
    const run = async ctx => { await cdp.send('Runtime.evaluate', { contextId: ctx, expression: harness, awaitPromise: true }); await page.waitForTimeout(20); };
    const count = () => page.evaluate(() => +document.documentElement.dataset.translators || 0);
    const extension = await world('old-extension'), injected = await world('beyond-commander');
    await run(extension);
    assert.equal(await count(), 1);
    await run(injected);
    assert.equal(await count(), 1, 'a second isolated world must not start another translator');
    await run(extension);
    assert.equal(await count(), 1, 'the same world must not start twice');
    console.log('PASS one translator per page across isolated worlds');
    await cdp.send('Runtime.evaluate', { contextId: extension, expression: "globalThis.__btLoaded.translate = 'failed'" });
    await run(injected);
    assert.equal(await count(), 2, 'another world may take over after the first one failed to start');
    console.log('PASS a failed translator lets another world take over');

    const styles=await world('style-lifetime');
    const evaluate=async expression=>{
      const result=await cdp.send('Runtime.evaluate',{contextId:styles,expression,returnByValue:true,awaitPromise:true});
      assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);
      return result.result.value;
    };
    await evaluate(fs.readFileSync(path.join(path.resolve(process.argv[2]),'inject','bt-runtime.js'),'utf8'));
    await evaluate(`globalThis.refs=[];
      for(let i=0;i<50;i++){
        const style=document.createElement('style');
        style.textContent=':root { --fixture: active }';
        document.head.append(style);
        refs.push(new WeakRef(style));
      }
      globalThis.reused=refs[0].deref();void 0`);
    const value=()=>evaluate("getComputedStyle(document.documentElement).getPropertyValue('--fixture').trim()");
    assert.equal(await value(),'active');
    await evaluate('for(const ref of refs)ref.deref().remove()');
    assert.equal(await value(),'');
    await cdp.send('HeapProfiler.collectGarbage');
    assert.equal(await evaluate('refs.filter(ref=>ref.deref()).length'),1,'removed styles must be collectible');
    await evaluate("reused.textContent=':root { --fixture: back }';document.head.append(reused)");
    assert.equal(await value(),'back');
    console.log('PASS detached styles collected and retained style reusable');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
