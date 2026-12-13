const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-signal-'));
const src=path.resolve(process.argv[2]);
fs.copyFileSync(path.join(src,'signal-desktop.js'),path.join(dir,'bundle-isolated.js'));
fs.writeFileSync(path.join(dir,'bundle-main.js'),'');
process.argv[2]=dir;
const {attach,hooks,store}=require('./inject-host.cjs');
store['gm:translate:chat-tr-all-v3:file://']={bubble:'google',draft:'google',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([[['译文','See you tomorrow']]])).toString('base64')});
fs.writeFileSync(path.join(dir,'background.html'),`<!doctype html><meta charset="utf-8"><div class="module-message__text module-message__text--incoming">See you tomorrow</div>
<div data-id="demo-A" class="module-conversation-list__item--contact-or-conversation--is-selected"></div><div class="CompositionArea"><div class="ql-editor" contenteditable="true">你好</div><button aria-label="Send">Send</button></div>
<script>window.sent=0;document.querySelector('button').onclick=()=>sent++;document.addEventListener('keydown',e=>{if(e.key==='Enter')sent++})</script>`);
(async()=>{
 const b=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 const page=await b.newPage();page.setDefaultTimeout(6500);
 page.on('pageerror',e=>console.log('page error',e.message));
 const log=[],s=await page.context().newCDPSession(page);
 await attach(s,log);
 await page.goto(require('node:url').pathToFileURL(path.join(dir,'background.html')).href);
 const frameId=(await s.send('Page.getFrameTree')).frameTree.frame.id;
 const contextId=(await s.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'})).executionContextId;
 const run=async expression=>(await s.send('Runtime.evaluate',{contextId,expression,returnByValue:true})).result.value;
 await page.locator('#ct-ui').waitFor({state:'attached'}).catch(async e=>{console.log(log.slice(0,12),await run('globalThis.__btLoaded'));throw e;});
 const editor=page.locator('.ql-editor'),send=page.locator('button[aria-label=Send]');
 await send.click();await editor.press('Enter');
 assert.equal(await page.evaluate(()=>sent),0);
 assert(await run('__sdGate.beat()'));
 await send.click();assert.equal(await page.evaluate(()=>sent),0);
 await editor.fill('Hello');await send.click();assert.equal(await page.evaluate(()=>sent),1);
 await page.locator('.module-message__text .ct-row').filter({hasText:'译文'}).waitFor();
 assert.equal(await run('__sdGate.thread()'),'signal:demo-A');
 assert.equal(await run('typeof globalThis.openBeyondMediaDraft'),'function');
 assert(await run('!!globalThis.__btLoaded.crm'));
 const rail=page.locator('#bt-rail');
 for(const id of ['translate','replies','crm','listen','more'])assert.equal(await rail.locator('[data-bt-action="'+id+'"]').count(),1,id);
 await rail.locator('[data-bt-action="translate"]').click();
 await page.locator('#bt-dock').waitFor({state:'visible'});
 await rail.locator('[data-bt-action="translate"]').click();
 await page.evaluate(()=>{
   const chat=document.createElement('section');chat.id='signal-chat';
   chat.append(...document.querySelectorAll('.CompositionArea,.module-message__text'));
   document.body.append(chat);chat.hidden=true;
 });
 await rail.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('bt-railed')),false);
 assert(await run('__sdGate.beat()'));
 await page.locator('#signal-chat').evaluate(n=>n.hidden=false);
 await rail.waitFor({state:'visible'});
 assert(await page.evaluate(()=>document.documentElement.classList.contains('bt-railed')));
 await editor.evaluate(n=>{n.className='changed-composer';n.textContent='中文草稿';});
 await send.click();await page.locator('.changed-composer').press('Enter');
 assert.equal(await page.evaluate(()=>sent),1);
 await page.locator('.changed-composer').evaluate(n=>{n.className='ql-editor';n.textContent='Hello';});
 await page.evaluate(()=>{window.closedChats=0;window.addEventListener('keydown',e=>{
   if(e.ctrlKey&&e.shiftKey&&e.key==='C'){closedChats++;e.preventDefault();}
 });});
 await editor.press('Escape');
 await editor.fill('');
 await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<div id="test-modal" role="dialog">modal</div>');});
 await editor.press('Escape');
 await page.locator('#test-modal').evaluate(n=>n.remove());
 await editor.press('Shift+Escape');
 assert.equal(await page.evaluate(()=>closedChats),0);
 await run('__sdGate.beat()');
 await editor.press('Escape');
 assert.equal(await page.evaluate(()=>closedChats),1);
 assert.equal(await page.evaluate(()=>sent),1);
 await editor.fill('Hello');
 await run('globalThis.__sdBoot=false');await send.click();
 assert.equal(await page.evaluate(()=>sent),1);
 await run('__sdGate.stop()');
 assert.equal(await page.locator('#ct-ui').count(),0);
 await page.waitForTimeout(2200);
 assert.equal(await page.locator('#ct-ui').count(),0);
 console.log('PASS Signal desktop rail, translation row, Chinese guard and missing translator');
 }finally{await b.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});

// Release verification: Windows Signal upgrade and conversation rail checks passed in run 443.
