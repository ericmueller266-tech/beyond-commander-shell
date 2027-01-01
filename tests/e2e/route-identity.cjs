'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {attach,store}=require('./inject-host.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const preparePane=require('../fixtures/translation-pane.cjs');

// A single page application can update its URL while keeping the same
// editor, heading and thread attribute. Read both drafts after switching back.
async function checkRouteIdentity(browser,fixture){
  const failures=[];
  for(const [host,prefix] of [
    ['www.messenger.com','/t/'],['www.facebook.com','/messages/t/'],
    ['www.instagram.com','/direct/t/'],['badoo.com','/messages/'],
    ['www.pof.com','/inbox/'],['www.snapchat.com','/web/']
  ]){
    const id=n=>host.includes('snapchat')?'12345678-1234-1234-1234-12345678900'+n:String(n);
    const first=prefix+id(1),second=prefix+id(2),origin='https://'+host;
    const key='gm:translate:chat-tr-all-v3:'+origin,previous=store[key];
    const page=await browser.newPage({serviceWorkers:'block'}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try{
      store[key]={draft:'edge',lang:'en',sendMode:'quick',livePreview:false,reverse:'off',bubble:'off',
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
      await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',
        body:fixture(host+first,true).replace('chat-123',id(1))}):r.abort());
      const session=await page.context().newCDPSession(page);
      await attach(session,[]);
      await page.goto(origin+first);
      const ui=await panel(page,session);
      await ui.until(s=>s.field.visible && s.field.clickable);
      await preparePane(page);
      const language=page.locator('select[aria-label="发送语言"]');
      const visit=async (path,text,lang)=>{
        await page.evaluate(async path=>{
          history.replaceState({},'',path);
          dispatchEvent(new Event('resize'));
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        },path);
        const current=await ui.snapshot();
        const actual=await language.inputValue();
        if(!current.field.visible || current.field.value!==text || actual!==lang)
          failures.push({host,path,actual,draft:current.field.value,expected:[text,lang]});
      };
      await language.selectOption('zh-CN',{force:true});
      await ui.fill('field','甲的草稿');
      await visit(first+'/?display=compact#panel','甲的草稿','zh-CN');
      await visit(second,'','en');
      await language.selectOption('ja',{force:true});
      await ui.fill('field','Second draft');
      await visit(first,'甲的草稿','zh-CN');
      await visit(second+'?display=large','Second draft','ja');
      assert.deepEqual(await page.evaluate(()=>sent),[],host);
      assert.deepEqual(errors,[],host);
    }finally{
      await page.close();
      if(previous)store[key]=previous;else delete store[key];
    }
  }
  assert.deepEqual(failures,[],'reused thread changed recipient without isolating draft and language');
  console.log('PASS six route-based recipients, reused DOM ID, independent drafts and languages');
}
module.exports=checkRouteIdentity;
if(require.main===module)(async()=>{
  const browser=await chromium.launch();
  try{await checkRouteIdentity(browser,require('./sites-send-safety.cjs').fixture);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
