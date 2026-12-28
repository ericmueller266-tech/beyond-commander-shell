'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {attach,store}=require('./inject-host.cjs');

// The sign-in form can stay mounted when the inbox replaces a landing page.
// Use independent receivers: typing in one form never authorizes the other.
async function startupForms(browser) {
  const results=[];
  for(const kind of ['host','extension']){
    const page=await browser.newPage({serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    try{
      const session=await page.context().newCDPSession(page);
      if(kind==='host')await attach(session,[],{earlyOnly:true});
      else{
        const file=path.resolve(process.argv[2],'../../send-guard/wbx-input-lock.js');
        await session.send('Page.enable');
        await session.send('Page.addScriptToEvaluateOnNewDocument',{source:fs.readFileSync(file,'utf8'),worldName:'extension-lock'});
      }
      await page.route('**/*',route=>route.request().isNavigationRequest()?route.fulfill({contentType:'text/html',body:`
        <!doctype html><meta charset="utf-8">
        <form id="signin"><input id="user" type="text" autocomplete="username"><input type="password"><button>Sign in</button></form>
        <main><ul title="message list"><li>Thread A</li></ul>
          <form id="reply"><textarea style="width:110px" placeholder="Message">合成草稿</textarea><button type="submit">Send</button></form>
          <input type="search">
        </main>
        <script>
          const field=document.querySelector('textarea'),logins=document.querySelector('#signin'),thread=document.querySelector('#reply');
          window.counters={logins:0,sends:0};
          logins.onsubmit=e=>{e.preventDefault();counters.logins++;};
          const receive=e=>{e.preventDefault();counters.sends++;window.freshBody=field.value==='Ready again';};
          thread.onsubmit=receive;
          field.onkeydown=e=>{if(e.key==='Enter')receive(e);};
        </script>`}):route.abort());
      await page.goto('https://www.pof.com/inbox');
      const field=page.locator('#reply textarea'),user=page.locator('#user');
      await user.pressSequentially('Demo');
      await page.locator('#signin button').click();
      assert.equal(await user.inputValue(),'Demo');
      assert.equal(await page.evaluate(()=>counters.logins),1);
      const search=page.locator('input[type=search]');
      await search.pressSequentially('Find');
      assert.equal(await search.inputValue(),'Find');
      for(const hidden of [false,true]){
        await page.locator('#signin').evaluate((form,value)=>form.hidden=value,hidden);
        await field.press('Enter');
        await page.locator('#reply button').click();
        await page.locator('#reply').evaluate(form=>form.requestSubmit());
        assert.equal(await field.inputValue(),'合成草稿');
        const sends=await page.evaluate(()=>{const n=counters.sends;counters.sends=0;return n;});
        console.log('startup form',kind,hidden?'hidden':'visible',sends);
        results.push(sends);
      }
      // The page may already be open when both worlds finish loading.
      // Keep the original controls and require a fresh gesture after recovery.
      store['gm:translate:chat-tr-all-v3:https://www.pof.com']={
        draft:'off',reverse:'off',bubble:'off',lang:'en',livePreview:false,
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true
      };
      const log=[];
      const trace=async stage=>{
        const flags=await page.evaluate(()=>({
          main:!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true})),
          translator:!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})),
          sends:counters.sends,login:counters.logins,alert:!!document.querySelector('#bt-main-guard-alert:not([hidden])'),
          lock:!!document.querySelector('#bt-input-lock-status'),edited:document.querySelector('#reply textarea').value==='Ready again'
        }));
        const {frameTree}=await session.send('Page.getFrameTree');
        const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
        const iso=await session.send('Runtime.evaluate',{contextId:executionContextId,returnByValue:true,
          expression:'({pump:typeof __btPump,gate:typeof __btSendGate,loaded:!!globalThis.__btLoaded?.translate,failed:globalThis.__btLoaded?.translate==="failed"})'});
        console.log('::notice title=Recovery::',kind,stage,JSON.stringify(flags),JSON.stringify(iso.result.value),
          'verify',log.filter(op=>op==='verifyDraft').length,'hello',log.includes('hello'),'reads',log.filter(op=>op==='storage.get').length,'errors',errors.length);
      };
      await attach(session,log,{openChat:true});
      await page.waitForFunction(()=>['bt-strict-send-guard-ready','bt-strict-translator-ready']
        .every(type=>!document.dispatchEvent(new Event(type,{cancelable:true})))).catch(async e=>{await trace('load');throw e;});
      assert.equal(await field.inputValue(),'合成草稿');
      assert.equal(await page.evaluate(()=>counters.sends),0);
      await field.fill('Ready again');
      await field.press('Enter');
      await page.waitForFunction(()=>counters.sends===1).catch(async e=>{await trace('dispatch');throw e;});
      assert.deepEqual(await page.evaluate(()=>counters),{logins:1,sends:1});
      assert.equal(await page.evaluate(()=>window.freshBody),true,'only the fresh draft can be submitted');
      assert(log.includes('verifyDraft'),'a ready document must still verify the draft');
      console.log('startup retry',kind,'submitted once');
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  }
  assert.deepEqual(results,[0,0,0,0],'independent login must not disable the inbox lock');
}

module.exports=startupForms;
if(require.main===module)(async()=>{
  const browser=await require('playwright').chromium.launch();
  try{await startupForms(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
