'use strict';
const assert = require('node:assert/strict');
const {attach,store,hooks} = require('./inject-host.cjs');

// The copy button runs in the isolated world. Replace both clipboard APIs there
// before the bundle starts, leaving the OS clipboard and the page world alone.
module.exports = async function checkRecoveryCopy(browser, fixture) {
  const results=[];
  const previous={fetch:hooks.fetch,verifyDraft:hooks.verifyDraft};
  const page=await browser.newPage();
  try {
    const session=await page.context().newCDPSession(page);
    await session.send('Page.enable');
    await session.send('Page.addScriptToEvaluateOnNewDocument',{worldName:'bt_patch',source:`
      globalThis.copies=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{
        if (globalThis.denyCopy) throw Error('denied');
        copies.push(value);
      }}});
      document.execCommand=(((original)=>function(cmd,...args){
        if (cmd.toLowerCase()==='copy') return false;
        return original.call(document,cmd,...args);
      })(document.execCommand));
    `});
    hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:'Checked reply',to:'en'}]}])).toString('base64')});
    hooks.verifyDraft=async ()=> 'block';
    await page.route('**/*',r=>{
      if(!r.request().isNavigationRequest())return r.abort();
      const url=new URL(r.request().url());
      const body=url.hostname!=='web.telegram.org'?fixture(url.href.slice(8)):(
        url.pathname==='/a/'?
          '<main id="MiddleColumn"><div class="Composer"><div id="entry" data-testid="message-input" contenteditable="true" role="textbox"></div></div></main>':
          '<main class="chat active"><div class="chat-input-main"><div id="entry" class="input-message-input" data-chat-input-editor="tiptap" contenteditable="true" role="textbox"></div></div></main>');
      return r.fulfill({contentType:'text/html; charset=utf-8',body});
    });
    await attach(session,[]);
    page.setDefaultTimeout(6000);
    for (const route of ['www.messenger.com/t/123','www.pof.com/inbox','usc1.badoo.com/pt/messages/123','web.telegram.org/k/','web.telegram.org/a/']){
      const url='https://'+route,key='gm:translate:chat-tr-all-v3:'+new URL(url).origin;
      const before=store[key];
      store[key]={draft:'edge',bubble:'off',reverse:'off',lang:'en',sendMode:'quick',livePreview:false,
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
      try {
        await page.goto(url);
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        const {frameTree}=await session.send('Page.getFrameTree');
        const {executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
        const isolated=async expression=>{
          const r=await session.send('Runtime.evaluate',{contextId,expression,returnByValue:true});
          assert(!r.exceptionDetails,route);
          return r.result.value;
        };
        assert(await isolated('Array.isArray(copies) && navigator.clipboard.writeText.toString().includes("copies.push")'));
        const box=page.locator('#ct-recovery');
        if (route.includes('pof.com')||route.includes('badoo.com')) {
          const field=page.locator('#entry');
          await field.fill('测试');
          await field.press('Enter');
          await box.waitFor();
          assert.equal(await box.locator('textarea').inputValue(),'Checked reply');
          assert.deepEqual(await page.evaluate(()=>sent),[]);
        } else {
          // These editors have their own model tests. Isolate button wiring here.
          await box.evaluate(node=>{node.querySelector('textarea').value='Checked reply';node.hidden=false;});
        }
        const button=box.getByRole('button',{name:'复制译文'});
        await isolated('globalThis.denyCopy=true');
        await button.click();
        await page.locator('#ct-toast').filter({hasText:'Ctrl+C'}).waitFor();
        assert.deepEqual(await isolated('copies'),[]);
        assert.equal(await box.locator('textarea').inputValue(),'Checked reply');
        await isolated('globalThis.denyCopy=false');
        await button.click();
        const copied=await isolated('copies');
        assert.equal(await page.evaluate(()=>typeof globalThis.btCopyText),'undefined');
        results.push(copied.length);
        if(copied.length)assert.deepEqual(copied,['Checked reply']);
        console.log('Recovery copy',route,copied.length);
      } finally {
        if(before===undefined)delete store[key];else store[key]=before;
      }
    }
    assert.deepEqual(results,[1,1,1,1,1],'each translator can copy after a denied attempt');
  } finally {
    Object.assign(hooks,previous);
    await page.close();
  }
};
