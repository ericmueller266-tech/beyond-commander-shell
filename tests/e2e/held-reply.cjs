'use strict';
const assert=require('node:assert/strict');
const {attach,hooks,store}=require('./inject-host.cjs');
const {fixture}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');

// The shared reply list survives a chat switch while the user holds a button.
// The host must never see that gesture in chat B.
async function heldReply(browser){
  for(const keyboard of [false,true])await checkGesture(browser,keyboard);
}
async function checkGesture(browser,keyboard){
  const url='https://www.messenger.com/t/123';
  const key='gm:translate:chat-tr-all-v3:'+new URL(url).origin;
  const previous=store[key],priorFetch=hooks.fetch,priorShared=hooks.sharedReplies;
  const page=await browser.newPage({serviceWorkers:'block'}),errors=[],log=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(8000);
  try{
    const body='See you tomorrow';
    const productivity={terms:[],phrases:[{id:'later',title:'Later',body}]};
    store[key]={draft:'edge',bubble:'off',reverse:'off',lang:'en',livePreview:false,sendMode:'quick',
      btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,productivity};
    hooks.fetch=d=>({status:503,url:d.url,body:''});
    hooks.sharedReplies=()=>({unchanged:true});
    await page.route('**/*',r=>r.request().isNavigationRequest()&&r.request().url()===url
      ?r.fulfill({contentType:'text/html',body:fixture(url.slice(8),true).replace('chat-123','123')}):r.abort());
    const session=await page.context().newCDPSession(page);
    await attach(session,log);
    await page.goto(url);
    const ui=await panel(page,session);
    await ui.until(s=>s.field.visible&&s.field.clickable);
    await page.locator('#bt-rail [data-bt-action=replies]').click();
    const send=page.getByRole('button',{name:'填入并发送',exact:true});
    if(keyboard){
      await send.focus();
      await page.keyboard.down('Space');
    }else{
      await send.hover();
      await page.mouse.down();
    }
    await page.evaluate(async()=>{
      history.replaceState({},'','/t/456');
      document.querySelector('main').dataset.conversationId='456';
      dispatchEvent(new Event('resize'));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    if(keyboard)await page.keyboard.up('Space');
    else await page.mouse.up();
    await page.waitForFunction(()=>sent.length||/聊天已切换/.test(document.querySelector('#ct-toast:not([hidden])')?.textContent||''));
    assert.deepEqual(await page.evaluate(()=>sent),[],'held quick reply submitted to the next chat');
    assert.equal(log.includes('verifyDraft'),false);
    assert.equal((await ui.snapshot()).field.value,'');
    assert.equal(await page.locator('#entry').innerText(),'');
    if(keyboard)await send.press('Space');
    else await send.click();
    await page.waitForFunction(()=>sent.length);
    assert.deepEqual(await page.evaluate(()=>sent),[['click',body]]);
    assert.ok(log.includes('verifyDraft'));
    assert.deepEqual(errors,[]);
    console.log('PASS held quick reply cancelled on chat change and a new gesture sends once',keyboard?'Space':'pointer');
  }finally{
    await page.close();
    hooks.fetch=priorFetch;hooks.sharedReplies=priorShared;
    if(previous)store[key]=previous;else delete store[key];
  }
}
module.exports=heldReply;
if(require.main===module)(async()=>{
  const browser=await require('playwright').chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  try{await heldReply(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
