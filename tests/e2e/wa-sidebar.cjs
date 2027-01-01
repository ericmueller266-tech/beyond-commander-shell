// The divider in a vacant native drawer must not be left in the welcome pane.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { attach, store } = require('./inject-host.cjs');

async function check(browser, scale) {
  store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
    sidebarWidth: 180, draft: 'off', bubble: 'off', reverse: 'off', btFreeDefaultV4: true,
    btLaneFixV1: true, btLocalGoneV1: true,
  };
  const ctx = await browser.newContext({viewport:{width:1440,height:730},deviceScaleFactor:scale});
  try {
    await ctx.route('**/*', r=>r.fulfill({contentType:'text/html',body:`<!doctype html>
      <style>body { margin:0 } .two { display:flex;height:100vh } nav{width:64px}
        section { width:430px;background:white } main { flex:1;background:#f7f7f7 }
        [data-testid=drawer-middle] { position:absolute;inset:0 auto 0 494px;border-left:1px solid #ddd }
      </style>
      <div id="app" class="two"><nav></nav><section><div id="side"><div id="pane-side"></div></div></section>
      <div data-testid="drawer-middle"></div><main>Welcome</main></div>`}));
    const page=await ctx.newPage();
    page.setDefaultTimeout(6000);
    await attach(await ctx.newCDPSession(page),[]);
    await page.goto('https://web.whatsapp.com/');
    const handle=page.locator('#ct-resize-handle');
    await handle.waitFor();
    const drawer=page.locator('[data-testid=drawer-middle]');
    const state=()=>page.evaluate(()=>{
      const line=document.querySelector('[data-testid=drawer-middle]');
      const hit=document.querySelector('#ct-resize-handle');
      return {
        edge:document.querySelector('#side').getBoundingClientRect().right,
        handle:hit.getBoundingClientRect().left+4,
        transparent:getComputedStyle(hit).backgroundColor==='rgba(0, 0, 0, 0)',
        left:line.getBoundingClientRect().left, border:parseFloat(getComputedStyle(line).borderLeftWidth),
      };
    });
    const initial=await state();
    console.log('::notice title=Empty drawer::',scale,JSON.stringify(initial));
    assert.equal(initial.border,0);
    assert.equal(initial.edge,244);
    assert.equal(initial.handle,initial.edge);
    assert.ok(initial.transparent);
    // Text separators in a remounted placeholder are invisible, but break the CSS :empty selector.
    await drawer.evaluate(n=>n.textContent=' \n ');
    const blank=await state();
    console.log('::notice title=Whitespace drawer::',scale,JSON.stringify(blank));
    await drawer.evaluate(n=>{n.innerHTML='<form><input aria-label="Contact"></form>';});
    await drawer.getByLabel('Contact').fill('fixture');
    assert.equal(await drawer.getByLabel('Contact').inputValue(),'fixture');
    assert.equal((await state()).border,1);
    assert.equal(blank.border,0,'blank drawer left a line in the welcome pane');
    // The native drawer columns keep their original split after dragging the chat list.
    // A closed portal can still have two descendant levels, even over an active chat.
    await page.evaluate(()=>{
      const middle=document.querySelector('[data-testid=drawer-middle]');
      const left=document.createElement('div');
      left.dataset.testid='drawer-left';
      left.style.cssText='position:absolute;inset:0 auto 0 64px;width:430px;border-right:1px solid #ddd';
      const pair=document.createElement('div');
      middle.before(pair);pair.append(left,middle);
      for(const host of [left,middle])host.innerHTML='<div><span></span></div>';
      document.querySelector('main').id='main';
    });
    const left=page.locator('[data-testid=drawer-left]');
    const edgeColor=(node,side)=>node.evaluate((el,k)=>getComputedStyle(el)[k],'border'+side+'Color');
    for(const [node,side] of [[left,'Right'],[drawer,'Left']]){
      await node.evaluate(n=>n.textContent=' \n ');
      const visibleWidth=await node.evaluate((n,k)=>parseFloat(getComputedStyle(n)[k]),'border'+side+'Width');
      assert.equal(visibleWidth,0,'whitespace-only drawer divider '+side);
      await node.evaluate(n=>n.innerHTML='<div><span></span></div>');
      assert.equal(await edgeColor(node,side),'rgba(0, 0, 0, 0)','nested vacant drawer divider '+side);
      await node.locator('span').evaluate(n=>n.textContent='Details');
      assert.equal(await edgeColor(node,side),'rgb(221, 221, 221)');
      await node.locator('span').evaluate(n=>n.innerHTML='<input aria-label="Edit contact">');
      await node.getByLabel('Edit contact').fill('Contact');
      assert.equal(await edgeColor(node,side),'rgb(221, 221, 221)');
      await node.locator('span').evaluate(n=>n.replaceChildren());
      assert.equal(await edgeColor(node,side),'rgba(0, 0, 0, 0)');
    }
    for(const [theme,width] of [['dark',980],['light',1440]]){
      await page.emulateMedia({colorScheme:theme});
      await page.setViewportSize({width,height:730});
      await page.evaluate(theme=>{
        document.body.className=theme;
        document.querySelector('main').style.background=theme==='dark'?'#121b22':'#f7f7f7';
        document.querySelector('section').style.background=theme==='dark'?'#202c33':'white';
      },theme);
      assert.equal(await edgeColor(left,'Right'),'rgba(0, 0, 0, 0)');
      assert.equal(await edgeColor(drawer,'Left'),'rgba(0, 0, 0, 0)');
      assert.equal((await state()).handle,initial.edge);
      if(process.env.AUDIT_SHOTS)await page.screenshot({path:process.env.AUDIT_SHOTS+'/empty-'+theme+'-'+scale+'.png'});
      await left.evaluate(n=>{
        n.hidden=true;
        n.querySelector('span').innerHTML='<input aria-label="Panel draft" value="Only on this panel">';
      });
      assert.equal(await left.isVisible(),false);
      await left.evaluate(n=>n.hidden=false);
      assert.equal(await left.getByLabel('Panel draft').inputValue(),'Only on this panel');
      assert.equal(await edgeColor(left,'Right'),'rgb(221, 221, 221)');
      await left.locator('span').evaluate(n=>n.replaceChildren());
    }
    await left.evaluate(n=>n.remove());
    console.log('PASS WhatsApp nested placeholder dividers disappear and active drawers keep their borders',scale);
    await drawer.evaluate(n=>{n.innerHTML='<div role="dialog"><textarea aria-label="Caption"></textarea></div>';});
    await drawer.getByLabel('Caption').fill('caption');
    assert.equal(await drawer.getByLabel('Caption').inputValue(),'caption');
    assert.equal((await state()).border,1);
    await drawer.evaluate(n=>n.replaceChildren(document.createTextNode('  ')));
    assert.equal((await state()).border,0);
    const box=await handle.boundingBox();
    await page.mouse.move(box.x+5,box.y+60);
    await page.mouse.down();
    await page.mouse.move(box.x+55,box.y+60);
    await page.mouse.up();
    const dragged=await state();
    assert.equal(dragged.edge,294);
    assert.equal(dragged.edge,dragged.handle);
    assert.equal(dragged.border,0);
    console.log('PASS WhatsApp empty drawer, form, caption and sidebar drag',scale);
  } finally { await ctx.close(); }
}

async function checkSidebar(browser) {
  for(const scale of [1,1.2,1.25,1.5,1.75,2]) await check(browser,scale);
}
module.exports = checkSidebar;
if (require.main===module) (async()=>{
  const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  try {
    await checkSidebar(browser);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
