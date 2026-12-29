'use strict';
const assert = require('node:assert/strict');
const {chromium}=require('playwright');
const {html,mount}=require('../fixtures/safe-editors.cjs');
const host=require('./inject-host.cjs');
const panel=require('../fixtures/safe-panel.cjs');

async function check(browser,kind){
  const page=await browser.newPage({viewport:{width:1280,height:820},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  try{
    host.store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com']={draft:'edge',lang:'en',
        sendMode:'quick',livePreview:false,reverse:'off',bubble:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
    await page.route('**/*',r=>r.request().isNavigationRequest()?
      r.fulfill({contentType:'text/html; charset=utf-8',body:html}):r.abort());
    const session=await page.context().newCDPSession(page);
    await host.attach(session,[]);
    await page.goto('https://web.whatsapp.com/');
    await mount(page);
    const ui=await panel(page,session);
    await ui.fill('field','Keep my draft');
    // A received image is opened over the existing footer. Its toolbar can
    // include Reply just like the message action menu beneath the viewer.
    await page.evaluate(kind=>{
      const layer=document.createElement('section');
      if(kind==='named')layer.dataset.testid='media-viewer';
      if(kind==='dialog'||kind==='hidden')layer.setAttribute('role','dialog');
      layer.id='gallery';
      layer.style.cssText='position:fixed;inset:0 80px 0 0;background:white;z-index:3000';
      layer.innerHTML='<header><button data-icon="zoom-in">+</button><button data-icon="reply">↩</button>'+
        '<button data-icon="download">↓</button><button id="closeView" data-icon="x">×</button></header>'+
        '<canvas width="300" height="440"></canvas><div style="position:absolute;bottom:0;height:100px;left:0;right:0">'+
        '<button id="next" aria-label="Next"><canvas width="40" height="40"></canvas></button></div>';
      document.querySelector('#app').append(layer);
      if(kind==='hidden')document.querySelector('#main').setAttribute('aria-hidden','true');
      window.views=1;
      const next=layer.querySelector('#next');
      next.onclick=()=>{views++;layer.querySelector('canvas').replaceWith(document.createElement('canvas'));};
      layer.querySelector('#closeView').onclick=()=>{
        layer.remove();
        document.querySelector('#main').removeAttribute('aria-hidden');
      };
      if(kind==='static'){
        next.setAttribute('aria-label','Flip');
        layer.querySelector('[data-icon="zoom-in"]').outerHTML='<button><span data-icon="zoom-in" aria-hidden="true">+</span></button>';
      }else if(kind==='video'){
        layer.querySelector('[data-icon="zoom-in"]').remove();
        layer.querySelector('canvas').replaceWith(document.createElement('video'));
        next.focus();
      }else next.focus();
    },kind);
    const visible=()=>page.evaluate(()=>new Promise(resolve=>{
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        const n=document.querySelector('#bt-safe-composer');
        resolve(!!(n && n.getClientRects().length && getComputedStyle(n).visibility!=='hidden'));
      }));
    }));
    const before=await visible();
    if(kind==='static')await page.locator('#next').click();
    else await page.keyboard.press('Enter');
    const after=await visible();
    const viewCount=await page.evaluate(()=>views);
    await page.locator('#closeView').click();
    await ui.until(s=>s.field.clickable && s.field.visible);
    const restored=(await ui.snapshot()).field.value==='Keep my draft';
    console.log('::notice::viewer '+kind+' visible='+[before,after]+' restored='+restored+' views='+viewCount);
    assert.equal(viewCount,2,'viewer keyboard control');
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    assert.equal(await page.evaluate(()=>bodyText()),'');
    assert.ok(restored,'viewer close keeps the same draft');
    await ui.click('field');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>sent.length>0);
    assert.deepEqual(await page.evaluate(()=>sent),['Keep my draft']);
    assert.deepEqual(errors,[]);
    assert.deepEqual([before,after],[false,false],'viewer must hide the chat composer and shield');
  }finally{await page.close();}
}

(async()=>{
  const browser=await chromium.launch();
  try{
    const failures=[];
    for(const kind of ['dialog','hidden','named','plain','static','video']){
      try{await check(browser,kind);}
      catch(e){failures.push(kind);console.log('::notice::viewer failure '+kind+' '+e.name+' '+(e.stack.match(/media-viewer.cjs:[0-9]+/)||[''])[0]);}
    }
    assert.deepEqual(failures,[]);
    console.log('PASS WhatsApp received media viewer, keyboard navigation, draft restore and send');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
