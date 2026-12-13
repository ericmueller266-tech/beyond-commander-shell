const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-signal-'));
const src=path.resolve(process.argv[2]);
fs.copyFileSync(path.join(src,'signal-desktop.js'),path.join(dir,'bundle-isolated.js'));
fs.writeFileSync(path.join(dir,'bundle-main.js'),'');
process.argv[2]=dir;
const {attach,hooks,store}=require('./inject-host.cjs');
store['gm:translate:chat-tr-all-v3:file://']={bubble:'edge',draft:'edge',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([{translations:[{text:'译文',to:'zh-Hans'}]}])).toString('base64')});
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
 await page.locator('.module-message__text .ct-row').waitFor();
 assert.equal(await run('__sdGate.thread()'),'signal:demo-A');
 assert.equal(await run('typeof globalThis.openBeyondMediaDraft'),'function');
 assert(await run('!!globalThis.__btLoaded.crm'));
 const rail=page.locator('#bt-rail');
 for(const id of ['translate','replies','crm','listen','more'])assert.equal(await rail.locator('[data-bt-action="'+id+'"]').count(),1,id);
 await rail.locator('[data-bt-action="translate"]').click();
 await page.locator('#bt-dock').waitFor({state:'visible'});
 await rail.locator('[data-bt-action="translate"]').click();
 await editor.evaluate(n=>{n.className='changed-composer';n.textContent='中文草稿';});
 await send.click();await page.locator('.changed-composer').press('Enter');
 assert.equal(await page.evaluate(()=>sent),1);
 await page.locator('.changed-composer').evaluate(n=>{n.className='ql-editor';n.textContent='Hello';});
 await run('globalThis.__sdBoot=false');await send.click();
 assert.equal(await page.evaluate(()=>sent),1);
 await run('__sdGate.stop()');
 assert.equal(await page.locator('#ct-ui').count(),0);
 await page.waitForTimeout(2200);
 assert.equal(await page.locator('#ct-ui').count(),0);
 console.log('PASS Signal desktop rail, translation row, Chinese guard and missing translator');
 }finally{await b.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
