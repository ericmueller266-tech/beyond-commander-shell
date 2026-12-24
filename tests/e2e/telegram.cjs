const {attach,store,hooks}=require('./inject-host.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const origin='https://web.telegram.org';
// Exercise the browser's selection and editor transaction timing with a real ProseMirror view.
const editor=require('esbuild').buildSync({
  bundle:true,write:false,nodePaths:require.resolve.paths('prosemirror-state'),
  stdin:{resolveDir:process.cwd(),contents:`
    import {EditorView} from 'prosemirror-view';
    import {EditorState} from 'prosemirror-state';
    import {schema} from 'prosemirror-schema-basic';
    const a=location.pathname==='/a/';
    const view=new EditorView(document.querySelector('.mount'),{
      state:EditorState.create({schema}),attributes:{role:'textbox',...(a?
        {'data-testid':'message-input',id:'editable-message-text'}:
        {'data-chat-input-editor':'tiptap',class:'input-message-input tiptap scrollable'})}
    });
    window.sent=[];
    const send=e=>sent.push(e&&e.type==='keydown'?e.type+':'+e.keyCode:view.state.doc.textContent);
    view.dom.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!view.composing){e.preventDefault();send(e)}},true);
    document.querySelector('button').onclick=send;
  `}
}).outputFiles[0].text;
store['gm:translate:chat-tr-all-v3:'+origin]={bubble:'edge',draft:'edge',reverse:'off',sendMode:'quick',lang:'en',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,livePreview:false};
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
const fixtures={
  k:'<div class="chat tabs-tab active"><div class="topbar"><span class="user-title">Sample</span></div><div class="bubble is-in" data-mid="1" data-peer-id="123"><div class="bubble-content"><div class="message spoilers-container">Sample message<span class="time">10:00</span></div></div></div><div class="chat-input chat-input-main rich-message-input"><div class="chat-input-main-container"><div class="mount"></div><div class="btn-send-container"><button class="btn-icon btn-circle btn-send animated-button-icon send">Send</button></div></div></div></div>',
  a:'<div id="MiddleColumn"><div data-testid="chat-header-info"><span class="title">Sample</span></div><div class="Message" data-testid="message" data-message-id="1"><div class="text-content">Sample message<span class="MessageMeta">10:00</span></div></div><div class="Composer"><div class="message-input-wrapper mount"></div><button class="Button main-button send" data-testid="composer-main-button">Send</button></div></div>'
};
(async()=>{
  const browser=await chromium.launch();
  try{
    for(const version of ['k','a']){
      const page=await browser.newPage();
      page.setDefaultTimeout(5500);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:
        '<style>.ProseMirror{white-space:pre-wrap}</style><input type="search"><input type="tel"><input autocomplete="one-time-code"><input name="rename">'+fixtures[version]}):r.abort());
      await attach(await page.context().newCDPSession(page),[]);
      await page.goto(origin+'/'+version+'/#123');
      await page.addScriptTag({content:editor});
      const field=page.locator('.ProseMirror');
      await page.locator('.ct-row').first().waitFor({state:'attached'});
      for(const input of ['[type=search]','[type=tel]','[autocomplete=one-time-code]','[name=rename]']){
        const box=page.locator(input);
        await box.fill('123');
        assert.equal(await box.evaluate(n=>n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))),true);
      }
      const sent=()=>page.evaluate(()=>sent);
      await field.click();
      await page.keyboard.insertText('Hi');
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===1);
      assert.deepEqual(await sent(),['Hi']);
      await field.press('Control+a');
      await page.keyboard.insertText('你好');
      await field.evaluate(n=>{
        n.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
        n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true,cancelable:true}));
        n.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
      });
      assert.deepEqual(await sent(),['Hi']);
      await field.press('Enter');
      assert.deepEqual(await sent(),['Hi']);
      if((await field.innerText()).includes('你好'))await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
      assert.equal((await field.innerText()).trim(),'Hello');
      assert.deepEqual(await sent(),['Hi']);
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===2);
      assert.deepEqual(await sent(),['Hi','Hello']);
      await field.press('Control+a');
      await page.keyboard.insertText('中文原文');

      await page.locator(version==='k'?'.btn-send':'.main-button').click();
      await page.locator('#ct-toast').filter({hasText:'请先按回车翻译'}).waitFor();
      assert.deepEqual(await sent(),['Hi','Hello']);
      await field.press('Control+a');
      await page.keyboard.insertText('Check');
      let switched=false;
      hooks.verifyDraft=async request=>{
        if(request.stage==='send'){
          assert.equal(request.requireModel,true);
          await page.evaluate(()=>location.hash='#456');
          switched=true;
        }
        return 'ok';
      };
      await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'未发送'}).waitFor();
      delete hooks.verifyDraft;
      assert.ok(switched);
      assert.deepEqual(await sent(),['Hi','Hello']);
      assert.deepEqual(errors,[]);
      console.log('PASS Telegram Web',version);
      await page.close();
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
