// 输入框热键只翻译。使用模拟聊天、真实键盘事件和假网络，不连接客户环境。
const assert=require('node:assert/strict');
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
  draft: 'edge',sendMode:'shortcut',translateShortcut:'Alt+T', reverse: 'off', bubble: 'off', btFreeDefaultV4: true,
  btLaneFixV1: true, btLocalGoneV1: true
};
const PAGE = `<!doctype html><script>window.wid="111@c.us";window.require=()=>({ChatCollection:{getActive:()=>({id:{_serialized:window.wid}})}})</script><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div role="application" class="msgs"></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message" id="box" style="min-height:24px;border:1px solid #ccc"></div>
<button type="button" aria-label="Save edit" id="send" data-icon="checkmark">✓</button></footer></div></div>`;

const targets=[];
hooks.fetch=d=>{
 const url=new URL(d.url);
 if(url.hostname!=='edge.microsoft.com')return {status:404,url:d.url,body:''};
 const to=url.searchParams.get('to');targets.push(to);
 return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([{translations:[{to,text:to==='ru'?'Привет':'Hello'}]}])).toString('base64')};
};
// Routing mocks synthesize "OK". Use an actual response with an empty reason phrase.
async function checkReload(browser){
 const server=require('node:http').createServer((req,res)=>{
   res.writeHead(200,'',{'Content-Type':'text/html','Cache-Control':'no-store'});
   res.end('<title>fixture</title>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const page=await browser.newPage();
 try{
   const url='http://127.0.0.1:'+server.address().port+'/';
   const client=await page.context().newCDPSession(page);
   await client.send('Fetch.enable',{patterns:[{urlPattern:url,resourceType:'Document',requestStage:'Response'}]});
   let checked=0;
   const errors=[];
   client.on('Fetch.requestPaused',async event=>{
     const {requestId,responseStatusCode:responseCode,responseStatusText,responseHeaders}=event;
     try{
       assert.equal(responseStatusText,'');
       responseHeaders.push({name:'Permissions-Policy',value:'publickey-credentials-get=(), publickey-credentials-create=()'});
       await client.send('Fetch.continueResponse',{requestId,responseCode,responseHeaders});
       checked++;
     }catch(e){errors.push(e);await client.send('Fetch.failRequest',{requestId,errorReason:'Failed'});}
   });
   await page.goto(url,{timeout:5000});
   await page.reload({timeout:5000});
   assert.equal(await page.title(),'fixture');
   assert.deepEqual(errors,[]);
   assert.equal(checked,2);
   console.log('PASS Chromium empty status text on open and refresh');
 }finally{await page.close();server.close();}
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 await checkReload(browser);
 const ctx=await browser.newContext({viewport:{width:1280,height:860}});
 await ctx.route('**/*',r=>r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:PAGE}));
 const page=await ctx.newPage();page.setDefaultTimeout(5500);
 const session=await ctx.newCDPSession(page);
 await attach(session,[]);
 await page.goto('https://web.whatsapp.com/');
 const sel=page.locator('select[aria-label="发送语言"]');
 await require('../fixtures/translation-pane.cjs')(page);
 await sel.waitFor({state:'attached'});
 await sel.selectOption('ru',{force:true});
 const editor=page.locator('#box');
 async function check(id,name,text,lang){
   await page.evaluate(([id,name])=>{window.wid=id;const n=document.querySelector('#main header span');n.textContent=n.title=name;history.replaceState({},'','/?test='+name);},[id,name]);
   await editor.fill(text);
   await page.waitForTimeout(350);
   await editor.press('Alt+t');
   await page.waitForFunction(value=>document.querySelector('#box').innerText.trim()===value,lang==='ru'?'Привет':'Hello');
   assert.equal(targets.at(-1),lang);
   assert.equal(await sel.inputValue(),lang);
 }
 await check('111@c.us','Alice','第一次','ru');
 await check('111@c.us','Renamed','第二次','ru');
 await check('222@c.us','Renamed','第三次','en');
 await check('111@c.us','Alice','第四次','ru');
 await page.reload();
 await require('../fixtures/translation-pane.cjs')(page);
 await sel.waitFor({state:'attached'});
 await check('111@c.us','Alice','第五次','ru');
 console.log('PASS WhatsApp target language survives consecutive requests, rename, same name, switch, reload');
 const mode=page.getByLabel('回车发送方式');
 const shortcut=page.getByLabel('设置翻译快捷键');
 const help=mode.locator('..').locator('.ct-help');
 await page.locator('[data-bt-action=translate]').click();
 await mode.selectOption('strict');
 async function checkMode(id,value,description){
   await page.evaluate(id=>{window.wid=id;history.replaceState({},'','/?test='+id);},id);
   await editor.focus();
   await page.waitForFunction(value=>document.querySelector('select[aria-label="回车发送方式"]').value===value,value);
   assert.match(await help.textContent(),description);
   assert.equal(await shortcut.isVisible(),value==='shortcut');
 }
 await checkMode('222@c.us','shortcut',/快捷键/);
 await checkMode('111@c.us','strict',/确认/);
 await mode.selectOption('shortcut');
 await page.locator('[data-bt-action=translate]').click();
 console.log('PASS chat changes refresh send mode help and shortcut editor');
 // A real host key-change event must invalidate the previous request and its cooldown.
 const configKey='gm:translate:chat-tr-all-v3:https://web.whatsapp.com';
 function credentials(key){
   const profile={provider:'openai',model:'gpt-4o-mini',key};
   store[configKey]={...store[configKey],draft:'openai',livePreview:true,previewPaid:true,workbench:undefined,profiles:{openai:profile},
     savedKeys:[{...profile,id:'commander-test',name:'Fixture'}]};
 }
 credentials('fake-old');
 const calls=[];
 let libraryReads=0,serveOld=false;
 hooks.fetch=d=>{
    if(new URL(d.url).hostname==='127.0.0.1'){
       if(!serveOld)return {status:404,url:d.url,body:''};
       libraryReads++;
       const profile={key:'fake-old',model:'gpt-4o-mini',name:'old',apiFormat:'chat',addressMode:'auto',authMode:'auto',baseUrl:''};
       return {status:200,url:d.url,headers:{'content-type':'application/json'},
         body:Buffer.from(JSON.stringify({version:1,revision:2,items:[{id:'openai',revision:2,profile}]})).toString('base64')};
    }
    const header=Object.entries(d.headers).find(([k])=>k.toLowerCase()==='authorization')?.[1];
    calls.push(header);
    const ok=header==='Bearer fake-new';
    return {status:ok?200:429,url:d.url,headers:{'content-type':'application/json','retry-after':calls.length===1?'60':'45'},
      body:Buffer.from(JSON.stringify(ok?{choices:[{message:{content:'Hello'}}]}:{error:{code:'rate_limit_exceeded',message:'private-fixture'}})).toString('base64')};
 };
 // Hold the preview response until the shortcut joins it. On a busy worker
 // the preview could otherwise consume the first 429 before the shortcut.
 const answer=hooks.fetch;
 let respond;
 const pending429=new Promise(resolve=>{respond=resolve;});
 hooks.fetch=async d=>{
   const result=answer(d);
   if(new URL(d.url).hostname!=='127.0.0.1')await pending429;
   return result;
 };
 await page.reload();
 await require('../fixtures/translation-pane.cjs')(page);
 await sel.waitFor({state:'attached'});
 const ready=()=>page.locator('#ct-toast').filter({hasText:/已翻译|已替换|请核对输入框/}).waitFor();
 const send=async text=>{
   await editor.fill(text);
   await editor.press('Alt+t');
   // The DOM can already show the translation while the final draft check still owns the editor.
   await ready();
 };
 await editor.fill('你好');
 await page.locator('.bt-preview[data-state=wait]:not([hidden])').waitFor({state:'attached'});
 try { await editor.press('Alt+t'); } finally { respond();hooks.fetch=answer; }
 // 手动操作的错误必须显示在提示条中，隐藏的自动预览可能同时保留相同的限流信息。
 const failure=page.locator('#ct-toast');
 await failure.filter({hasText:/翻译失败，原文保留.*OpenAI HTTP 429.*请求过于频繁，60 秒后再试/}).waitFor();
 assert.equal(await editor.innerText(),'你好');
 assert.equal(await page.getByText(/private-fixture/).count(),0);
 await page.evaluate(()=>{window.wid='333@c.us';const n=document.querySelector('#main header span');n.textContent=n.title='Another';history.replaceState({},'','/?test=Another');});
 await page.waitForTimeout(650);
 await editor.fill('再试');
 await page.getByText(/本次未发送.*OpenAI HTTP 429/).first().waitFor();
 await page.waitForTimeout(450);
 assert.deepEqual(calls,['Bearer fake-old']);
 await editor.press('Alt+t');
 await failure.filter({hasText:/翻译失败，原文保留.*OpenAI HTTP 429.*请求过于频繁，45 秒后再试/}).waitFor();
 assert.deepEqual(calls,['Bearer fake-old','Bearer fake-old']);
 assert.equal(await editor.innerText(),'再试');
 credentials('fake-new');
 const {frameTree}=await session.send('Page.getFrameTree');
 const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
 const event=await session.send('Runtime.evaluate',{contextId:executionContextId,expression:'__btEvent("storage",{"commander:keys":{"newValue":2}})'});
 assert(!event.exceptionDetails,event.exceptionDetails?.exception?.description);
 assert.equal(event.result.value,true);
 await page.waitForTimeout(450);
 await send('你好');
 await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='Hello');
 assert.deepEqual(calls,['Bearer fake-old','Bearer fake-old','Bearer fake-new']);
 console.log('PASS WhatsApp 429 protects draft and throttles auto previews but allows manual retries, replaced credential used without reload');
 serveOld=true;
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 for(let i=0;i<30&&!libraryReads;i++)await page.waitForTimeout(100);
 assert(libraryReads>0);
 await page.waitForTimeout(500);
 await send('切回窗口');
 await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='Hello');
 assert.deepEqual(calls,['Bearer fake-old','Bearer fake-old','Bearer fake-new','Bearer fake-new']);
 console.log('PASS stale Signal library cannot replace active homepage credential on focus');
 const preview=page.locator('.bt-preview[data-state=ok]:not([hidden])');
 await editor.fill('编辑时预览');
 await preview.waitFor({state:'attached'});
 assert.equal(calls.length,5);
 await editor.press('Alt+t');
 await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='Hello');
 await ready();
 assert.equal(calls.length,5,'using a completed paid preview must not bill twice');
 const serve=hooks.fetch;
 let resume;
 const waiting=new Promise(resolve=>{resume=resolve;});
 hooks.fetch=async d=>{
   const response=serve(d);
   if(new URL(d.url).hostname!=='127.0.0.1')await waiting;
   return response;
 };
 await editor.fill('正在生成预览');
 await page.locator('.bt-preview[data-state=wait]:not([hidden])').waitFor({state:'attached'});
 await editor.press('Alt+t');
 resume();
 await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='Hello');
 await ready();
 assert.equal(calls.length,6,'using a pending paid preview must not bill twice');
 hooks.fetch=serve;
 console.log('PASS pending and completed native edit previews each use one translation request');
 const destinations=[];
 hooks.fetch=d=>{
   const host=new URL(d.url).hostname;
   if(host==='127.0.0.1')return {status:404,url:d.url,body:''};
   destinations.push([host,Object.keys(d.headers||{}).some(h=>h.toLowerCase()==='authorization')]);
   const data=host==='edge.microsoft.com'?[{translations:[{to:'en',text:'Hello'}]}]:[[['Hello','你好']]];
   return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(data)).toString('base64')};
 };
 for(const [lane,changes] of [
   ['google',{[configKey]:{newValue:{draft:'google'}}}],
   ['edge',{'commander:apply':{newValue:{draft:'edge'}}}]
 ]){
   const r=await session.send('Runtime.evaluate',{contextId:executionContextId,expression:'__btEvent("storage",'+JSON.stringify(changes)+')'});
   assert(!r.exceptionDetails,r.exceptionDetails?.exception?.description);
   assert.equal(r.result.value,true);
   assert.equal(await page.locator('select[aria-label="输入翻译通道"]').inputValue(),lane);
   await send(lane==='google'?'谷歌测试':'微软测试');
   await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='Hello');
 }
 assert.deepEqual(destinations,[['translate.googleapis.com',false],['edge.microsoft.com',false]]);
 console.log('PASS live global selection without saved chat settings reaches the requested service');
 await ready();
 const originalLang=await sel.inputValue();
 const nextLang=originalLang==='ru'?'en':'ru';
 const changed=[];
 hooks.fetch=d=>{
   const url=new URL(d.url);
   if(url.hostname==='127.0.0.1')return {status:404,url:d.url,body:''};
   const lang=url.searchParams.get('to');
   changed.push(lang);
   const text=lang===nextLang?'New language':'Old language';
   return {status:200,url:d.url,headers:{'content-type':'application/json'},
     body:Buffer.from(JSON.stringify([{translations:[{to:lang,text}]}])).toString('base64')};
 };
 await editor.fill('切换语言前');
 await preview.waitFor({state:'attached'});
 await sel.selectOption(nextLang,{force:true});
 await editor.press('Alt+t');
 await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='New language');
 await ready();
 assert.deepEqual(changed,[originalLang,nextLang]);
 await editor.fill('旧草稿');await preview.waitFor({state:'attached'});
 await editor.fill('新草稿');await editor.press('Alt+t');
 await page.waitForFunction(()=>document.querySelector('#box').innerText.trim()==='New language');
 assert.deepEqual(changed,[originalLang,nextLang,nextLang,nextLang]);
 console.log('PASS changing language or draft invalidates the previous edit preview');
 // WhatsApp can replace its sidebar independently of the rest of the document.
 await page.evaluate(()=>{
   const app=document.querySelector('#app'),side=document.querySelector('#side');
   app.classList.add('two');
   const col=document.createElement('section');
   col.id='contacts';col.style.width='310px';app.prepend(col);col.append(side);
 });
 const aligned=()=>page.waitForFunction(()=>{
   const handle=document.querySelector('#ct-resize-handle'),col=document.querySelector('#contacts');
   return handle && Math.abs(handle.getBoundingClientRect().left-col.getBoundingClientRect().right+4)<1;
 });
 await aligned();
 const drag=async()=>{
   const h=await page.locator('#ct-resize-handle').boundingBox();
   await page.mouse.move(h.x+5,h.y+60);
   await page.mouse.down();await page.mouse.move(h.x+45,h.y+60);await page.mouse.up();
 };
 await drag();
 assert.equal(await page.locator('#contacts').evaluate(n=>n.offsetWidth),350);
 await page.locator('#contacts').evaluate(n=>{
   const replacement=n.cloneNode(true);
   replacement.removeAttribute('style');replacement.style.width='260px';
   n.replaceWith(replacement);
 });
 await aligned();
 assert.equal(await page.locator('#contacts').evaluate(n=>n.offsetWidth),350);
 await page.locator('#ct-resize-handle').evaluate(n=>n.remove());
 await aligned();
 await drag();
 assert.equal(await page.locator('#contacts').evaluate(n=>n.offsetWidth),390);
 assert.equal(await page.locator('#ct-border-style').count(),1);
 await page.locator('body').evaluate(n=>{n.style.cursor='auto';n.style.userSelect='text';});
 const handle=page.locator('#ct-resize-handle');
 const h=await handle.boundingBox();
 await page.mouse.move(h.x+5,h.y+60);await page.mouse.down();
 await page.mouse.move(h.x+25,h.y+60);
 assert.equal(await page.locator('body').evaluate(n=>n.style.userSelect),'none');
 await handle.evaluate(n=>n.remove());
 await page.mouse.up();
 await aligned();
 assert.deepEqual(await page.locator('body').evaluate(n=>[n.style.userSelect,n.style.cursor]),['text','auto']);
 console.log('PASS sidebar remount, lost pointer capture, width preservation and drag handle recovery');
 await require('./wa-sidebar.cjs')(browser);
 await require('./replies-import.cjs')(browser);
 await require('./prompt-budget.cjs')(browser);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
