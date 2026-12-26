'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {attach,store,hooks}=require('./inject-host.cjs');
const {chatRoutes,editorKind,fixture,mountEditor}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const stress=require('../fixtures/random-input.cjs');

async function run(browser,seed){
 const tabs=[],errors=[];
 hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
    body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
 for(const site of chatRoutes){
   const page=await browser.newPage({serviceWorkers:'block'});
   page.on('pageerror',e=>errors.push(site+':'+e.message));
   await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
   const url='https://'+site;
   store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={draft:'edge',reverse:'off',bubble:'off',lang:'en',sendMode:'quick',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
   const session=await page.context().newCDPSession(page);
   await attach(session,[]);
   await page.goto(url);
   await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
   await page.locator('#entry').evaluate(mountEditor,editorKind(site));
   const ui=await panel(page,session);
   await page.locator('#conversation-message-list').evaluate(n=>{
     n.style.cssText='overflow:auto;height:320px;width:620px';
     for(let x=0;x<700;x++){
       const item=document.createElement('div'); item.textContent='Test row '+x;item.style.height='25px';n.appendChild(item);
     }
   });
   await ui.until(s=>s.field.visible&&s.field.clickable);
   tabs.push({site,page,session,ui,body:'草稿'+tabs.length+'👩🏽‍💻',out:'Approved '+tabs.length+' 😊'});
 }
 assert.equal(tabs.length,12,'Review the platform matrix after adding a route');console.log('Open pages',tabs.length);
 for(const t of tabs)await t.page.evaluate(()=>{
   const n=document.querySelector('#conversation-message-list');
   let i=0;
   function move(){n.scrollTop=(i*17)%16000;if(++i<900)requestAnimationFrame(move)}
   requestAnimationFrame(move);
 });
 if(seed!==null)return stress(tabs,errors,seed);
 for(let pass=0;pass<5;pass++){
  for(let i=0;i<tabs.length;++i){
   const t=tabs[(i*5+pass*7)%tabs.length];
   const {page,ui,body,out,site}=t;
   await page.bringToFront();
   const read=async()=>page.evaluate(()=>[sent,draft]);
   if(pass===0)await ui.fill('field',body);
   if(pass===1){
     assert.equal((await ui.snapshot()).field.value,body,site);
     assert.deepEqual(await read(),[[],'你好'],site+' no native draft change');
     await ui.click('field');await page.keyboard.press('Enter');
   }
   if(pass===2){
     await ui.until(s=>s.field.value==='Hello');
     assert.deepEqual(await read(),[[],''],site+' clean before approval');
     await ui.fill('field',out);
   }
   if(pass===3){
     assert.equal((await ui.snapshot()).field.value,out,site);
     if(i%2)await ui.click('send');else {await ui.click('field');await page.keyboard.press('Enter')}
   }
   if(pass===4){
     await ui.until(s=>!s.field.busy&&s.field.value==='');
     assert.deepEqual((await read())[0],[['click',out]],site+' exactly one approved local event');
   }
  }
  console.log('PASS', ['type drafts','request translation','edit translations','submit','verify submissions'][pass],tabs.length);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS 12 pages, 60 selections, independent stale drafts, native clear, isolated edits and simulated submits while scrolling');
}

function seeds(arg){
  if(arg==='--fixed')return [null];
  if(arg==='--all')return [null,...Array.from({length:14},(_,i)=>740+i),20261226];
  if(arg!=null){
    const match=/^--seed=(\d{1,10})$/.exec(arg);
    if(!match || Number(match[1])>0xffffffff)throw Error('Use --fixed, --all or --seed=0..4294967295');
    return [Number(match[1])];
  }
  // Commit-derived coverage with stable replay, even on a different machine.
  const sha=process.env.GITHUB_SHA;
  const extra=sha && /^[a-f\d]{40}$/i.test(sha)?[parseInt(sha.slice(0,8),16)]:[];
  return [...new Set([null,740,741,20261226,...extra])];
}
async function main(){
  if(!process.argv[2] || process.argv.length>4)throw Error('Expected the inject directory and optionally one run selection');
  for(const seed of seeds(process.argv[3])){
    const option=seed===null?'--fixed':'--seed='+seed;
    console.log('Replay: node tests/e2e/multi-page.cjs payload/resources/app/patch/inject '+option);
    const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
    try{await run(browser,seed);}finally{await browser.close();}
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
