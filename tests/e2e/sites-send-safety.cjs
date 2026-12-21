// Exercise the actual document-start lock, MAIN guard and isolated translator.
// No external site, translation service or real account is used.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {attach,store,hooks}=require('./inject-host.cjs');
const sites=[
  'web.whatsapp.com/', 'www.messenger.com/t/123', 'www.facebook.com/messages/t/123',
  'www.instagram.com/direct/t/123/', 'instagram.com/direct/t/123/',
  'voice.google.com/u/0/messages', 'www.textnow.com/messaging',
  'web.snapchat.com/', 'www.snapchat.com/web', 'www.pof.com/inbox','pof.com/inbox',
  'badoo.com/messages/123', 'usc1.badoo.com/pt/messages/123',
  'www.facebook.com/', 'www.instagram.com/', 'instagram.com/'
];
const fixture=site=>{
  const popup=/^(?:www\.)?(?:facebook|instagram)\.com\/$/.test(site);
  const field=/facebook|instagram|whatsapp|messenger/.test(site)
    ? '<div id="entry" contenteditable="true" role="textbox" aria-label="Message"></div>'
    : '<textarea id="entry" placeholder="Message" class="csms-chat-controls-base-input-message__field"></textarea>';
  return `<!doctype html><meta charset="utf-8"><div id="app"><div id="side"><div id="pane-side"></div></div>
  <main id="main" data-conversation-id="chat-123"><header><span title="Alice">Alice</span></header><div id="conversation-message-list" data-id="false_123456789@c.us_ABC"></div>
  <footer ${popup?'role="dialog"':''}>
    <form class="csms-chat-composer-frame">
      <div class="csms-chat-composer-frame__content">${field}</div>
      <div class="csms-chat-composer-frame__action"><button id="go" type="button"
        class="csms-chat-composer-action--active" aria-label="Send">Send</button></div>
    </form>
  </footer></main></div>
  <script>
    window.sent=[];
    const box=document.getElementById('entry'),button=document.getElementById('go');
    const record=e=>{sent.push([e.type,box.value??box.textContent]);e.preventDefault()};
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click'])
      button.addEventListener(type,record);
    for(const type of ['keydown','keypress','keyup'])
      document.addEventListener(type,e=>{if(e.key==='Enter'&&!e.shiftKey||e.target===button&&e.key===' ')record(e)});
    box.addEventListener('beforeinput',e=>{if(e.inputType==='insertParagraph')record(e)});
    document.querySelector('form').addEventListener('submit',record);
  </script>`;
};

(async()=>{
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    hooks.fetch=async d=>({status:503,url:d.url,headers:{},body:''});
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({
      contentType:'text/html',body:fixture(r.request().url().slice(8))
    }):r.abort());
    await attach(await page.context().newCDPSession(page),[]);
    page.setDefaultTimeout(5000);
    for(const site of sites){
      const url='https://'+site;
      store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={
        draft:'off',reverse:'off',bubble:'off',lang:'en',livePreview:false,
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true
      };
      await page.goto(url);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true})));
      const editor=page.locator('#entry'),button=page.locator('#go');
      // Popup pages may intentionally have no translator. Set a restored
      // draft even when the page is still guarding the input at startup.
      if(!await page.locator('footer[role=dialog]').count())
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      await editor.evaluate(n=>{
        if('value' in n)n.value='OK 你好𠀀';else n.textContent='OK 你好𠀀';
        n.dispatchEvent(new InputEvent('input',{bubbles:true}));
      });
      await editor.press('Enter');
      await editor.press('Control+Enter');
      await button.press('Space');
      await button.click();
      await page.evaluate(()=>{
        const box=document.querySelector('#entry'),button=document.querySelector('#go');
        for(const type of ['touchstart','touchend'])button.dispatchEvent(new Event(type,{bubbles:true,cancelable:true}));
        box.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertParagraph'}));
        document.querySelector('form').requestSubmit();
        button.ariaLabel=button.textContent='Send reply';
      });
      await button.click();
      assert.deepEqual(await page.evaluate(()=>sent),[],site);
      await editor.evaluate(n=>{
        if('value' in n)n.value='Unverified draft';else n.textContent='Unverified draft';
        n.dispatchEvent(new InputEvent('input',{bubbles:true}));
      });
      await editor.press('Enter');
      await button.click();
      await page.evaluate(()=>document.querySelector('form').requestSubmit());
      assert.deepEqual(await page.evaluate(()=>sent),[],site+' unverified Latin-only draft');
      if(!await page.locator('footer[role=dialog]').count()){
        Object.assign(store['gm:translate:chat-tr-all-v3:'+new URL(url).origin],{draft:'edge',sendMode:'direct'});
        hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
          body:Buffer.from(JSON.stringify([{translations:[{text:'Checked',to:'en'}]}])).toString('base64')});
        await page.reload();
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        await editor.fill('你好');
        await editor.press('Enter');
        await page.waitForFunction(()=>sent.length).catch(async err=>{
          console.error(site,errors,await page.locator('#ct-toast,#bt-main-guard-alert,#bt-input-lock-status').allTextContents());
          throw err;
        });
        assert.deepEqual(await page.evaluate(()=>sent),[['click','Checked']],site+' verified draft');
      }
      assert.deepEqual(errors,[],site);
      console.log('PASS Chinese send guard',site);
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
