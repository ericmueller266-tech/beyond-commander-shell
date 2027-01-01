'use strict';
const assert=require('node:assert/strict');
const {attach,hooks,store}=require('./inject-host.cjs');
const {html,mount}=require('../fixtures/safe-editors.cjs');
const panel=require('../fixtures/safe-panel.cjs');

// A short address becomes longer when masked for the provider. The prompt
// is valid at save time, but request preparation can still reject it.
async function checkPromptBudget(browser){
  const url='https://web.whatsapp.com/';
  const key='gm:translate:chat-tr-all-v3:'+new URL(url).origin;
  const previous=store[key],fetch=hooks.fetch,shared=hooks.sharedReplies;
  const page=await browser.newPage({viewport:{width:1280,height:820},serviceWorkers:'block'});
  page.setDefaultTimeout(6500);
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    store[key]={draft:'openai',bubble:'off',reverse:'off',lang:'en',livePreview:false,sendMode:'quick',
      btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,profiles:{openai:{key:'mock',model:'gpt-4o-mini'}}};
    hooks.sharedReplies=()=>({unchanged:true});
    hooks.fetch=d=>{
      if(new URL(d.url).hostname!=='api.openai.com')return {status:503,url:d.url,body:''};
      requests.push(JSON.parse(d.body).messages[0].content);
      return {status:200,url:d.url,headers:{'content-type':'application/json'},
        body:Buffer.from(JSON.stringify({choices:[{message:{content:'Recovered translation'}}]})).toString('base64')};
    };
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:html}):r.abort());
    const session=await page.context().newCDPSession(page);
    await attach(session,[]);
    await page.goto(url);
    await mount(page);
    const ui=await panel(page,session);
    await ui.until(s=>s.field.visible && s.shield.visible);
    async function preference(text){
      await page.locator('#bt-rail [data-bt-action=more]').click();
      await page.locator('#bt-more-tools').getByText('偏好',{exact:true}).click();
      const prefs=page.locator('#ct-settings');
      await prefs.locator('summary').filter({hasText:'自定义提示词'}).click();
      await prefs.locator('[data-prompt-lane=draft]').fill(text);
      await prefs.getByRole('button',{name:'保存设置并关闭'}).click();
      await prefs.waitFor({state:'detached'});
      assert.equal(store[key].prompts.draft,text);
    }
    const paint=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    await preference('a.co '.padEnd(12000,'x'));
    const rejected=[];
    for(const text of ['第一条','第二条']){
      await ui.fill('field',text);
      await page.keyboard.press('Enter');
      await paint();
      const state=await ui.snapshot();
      rejected.push(state.status.value);
      assert.equal(state.field.value,text);
      assert.deepEqual(await page.evaluate(()=>[bodyText(),sent]),['',[]]);
    }
    console.log('Blocked prompt attempts',rejected,'network requests',requests.length);
    assert.equal(requests.length,0);
    await preference('Use plain language.');
    await ui.fill('field','重新翻译');
    await page.keyboard.press('Enter');
    await ui.until(s=>s.field.value==='Recovered translation' && !s.field.busy);
    assert.equal(requests.length,1);
    assert.match(requests[0],/Use plain language/);
    for(const status of rejected)assert.match(status,/翻译失败/);
    assert.deepEqual(await page.evaluate(()=>[bodyText(),sent]),['',[]]);
    assert.deepEqual(errors,[]);
    console.log('PASS two rejected prompt expansions release both translation slots');
  }finally{
    await page.close();
    hooks.fetch=fetch;hooks.sharedReplies=shared;
    if(previous)store[key]=previous;else delete store[key];
  }
}
module.exports=checkPromptBudget;
if(require.main===module)(async()=>{
  const browser=await require('playwright').chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  try{await checkPromptBudget(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
