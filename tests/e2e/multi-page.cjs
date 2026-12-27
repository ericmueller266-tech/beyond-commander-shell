'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {attach,store,hooks}=require('./inject-host.cjs');
const {chatRoutes,editorKind,fixture,mountEditor}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const stress=require('../fixtures/random-input.cjs');

async function run(browser,seed,count,rounds){
 const tabs=[],errors=[];
 const routes=count ? Array.from({length:count},(_,i)=>chatRoutes[i%chatRoutes.length]) : chatRoutes;
 const started=performance.now();
 hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
    body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
 for(const site of routes){
   const page=await browser.newPage({serviceWorkers:'block',deviceScaleFactor:count?[1,1.25,1.5,1.75,2][tabs.length%5]:1});
   page.on('pageerror',e=>errors.push(site+':'+e.message));
   await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
   const url='https://'+site;
   store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={draft:'edge',reverse:'off',bubble:'off',lang:'en',sendMode:'quick',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
   const session=await page.context().newCDPSession(page);
   if(count){
     await session.send('Performance.enable');
     await page.addInitScript(()=>{
       window.longTasks=0;
       new PerformanceObserver(list=>longTasks+=list.getEntries().length).observe({type:'longtask'});
     });
   }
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
   // The inserted history moves the editor before the overlay's next layout frame.
   // A hit inside the shadow root alone can still refer to the previous position.
   const box=await page.locator('#entry').boundingBox();
   assert(box?.width && box.height,site+' visible native editor');
   await ui.until(({field:f})=>f.visible&&f.clickable&&
     f.x>=box.x&&f.x<box.x+box.width&&f.y>=box.y&&f.y<box.y+box.height);
   tabs.push({site,page,session,ui,body:'草稿'+tabs.length+'👩🏽‍💻',out:'Approved '+tabs.length+' 😊'});
 }
 assert.equal(chatRoutes.length,12,'Review the platform matrix after adding a route');
 assert.equal(tabs.length,count??12);console.log('Open pages',tabs.length);
 const ready=performance.now(), timings=[];
 for(const t of tabs)await t.page.evaluate(()=>{
   const n=document.querySelector('#conversation-message-list');
   let i=0;
   function move(){n.scrollTop=(i*17)%16000;if(++i<900)requestAnimationFrame(move)}
   requestAnimationFrame(move);
 });
 if(seed!==null)return stress(tabs,errors,seed);
 if(rounds){
   // 同一批页面持续使用，不清空站点事件记录。延迟重复提交也会在后续轮次中被发现。
   for(const t of tabs)t.expected=[];
   for(let round=0;round<rounds;round++){
     for(const [index,t] of tabs.entries()){
       await t.page.bringToFront();
       await t.ui.fill('field',t.body+' '+round);
       await t.ui.click('field');
       await t.page.keyboard.press('Enter');
     }
     for(const [index,t] of tabs.entries()){
       await t.ui.until(s=>s.field.value==='Hello'&&!s.field.busy);
       assert.deepEqual(await t.page.evaluate(()=>[sent,draft]),[t.expected,''],t.site+' before approval '+round);
       const out=t.out+' '+round;
       await t.ui.fill('field',out);
       if((round+index)%2)await t.ui.click('send');
       else{await t.ui.click('field');await t.page.keyboard.press('Enter');}
       t.expected.push(['click',out]);
     }
     for(const t of tabs){
       await t.ui.until(s=>s.field.value===''&&!s.field.busy);
       assert.deepEqual(await t.page.evaluate(()=>sent),t.expected,t.site+' after approval '+round);
     }
     assert.deepEqual(errors,[]);
     console.log('PASS round',round+1,'events',(round+1)*tabs.length,'elapsedMs',Math.round(performance.now()-ready));
   }
   return;
 }
 for(let pass=0;pass<5;pass++){
  for(let i=0;i<tabs.length;++i){
   // A stride of 5 would revisit the same page for the 5/10/20-page loads.
   const t=tabs[(i*(count?3:5)+pass*7)%tabs.length];
   const {page,ui,body,out,site}=t;
   await page.bringToFront();
   const read=async()=>page.evaluate(()=>[sent,draft]);
   if(pass===0){
     const start=performance.now();
     await ui.fill('field',body);
     timings.push(performance.now()-start);
   }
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
 console.log('PASS',tabs.length,'pages,',tabs.length*5,'selections, independent stale drafts, native clear, isolated edits and simulated submits while scrolling');
 if(count){
   const finished=performance.now();
   const samples=await Promise.all(tabs.map(async ({session,page})=>{
     const {metrics}=await session.send('Performance.getMetrics');
     return {...Object.fromEntries(metrics.map(m=>[m.name,m.value])),longTasks:await page.evaluate(()=>longTasks)};
   }));
   const sum=name=>samples.reduce((total,m)=>total+m[name],0);
   console.log('LOAD',JSON.stringify({pages:count,readyMs:Math.round(ready-started),actionsMs:Math.round(finished-ready),
     fillMs:Math.round(timings.reduce((a,b)=>a+b,0)/timings.length),maxFillMs:Math.round(Math.max(...timings)),
     taskMs:Math.round(sum('TaskDuration')*1000),longTasks:sum('longTasks'),layouts:sum('LayoutCount'),
     heapMiB:Math.round(sum('JSHeapUsedSize')/1048576),nodes:sum('Nodes'),listeners:sum('JSEventListeners')}));
 }
}

function seeds(arg){
  if(arg==='--fixed')return [null];
  if(arg==='--all')return [null,...Array.from({length:14},(_,i)=>740+i),20261226];
  if(arg!=null){
    const match=/^--seed=(\d{1,10})$/.exec(arg);
    if(!match || Number(match[1])>0xffffffff)throw Error('Use --fixed, --all, --load, --soak=1..99999 or --seed=0..4294967295');
    return [Number(match[1])];
  }
  // Commit-derived coverage with stable replay, even on a different machine.
  const sha=process.env.GITHUB_SHA;
  const extra=sha && /^[a-f\d]{40}$/i.test(sha)?[parseInt(sha.slice(0,8),16)]:[];
  return [...new Set([null,740,741,20261226,...extra])];
}
async function main(){
  if(!process.argv[2] || process.argv.length>4)throw Error('Expected the inject directory and optionally one run selection');
  const soak=/^--soak=([1-9]\d{0,4})$/.exec(process.argv[3]||'');
  if(soak){
    const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
    try{await run(browser,null,undefined,Number(soak[1]));}finally{await browser.close();}
    return;
  }
  if(process.argv[3]==='--load'){
    for(const count of [1,5,10,20,25]){
      const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
      try{await run(browser,null,count);}finally{await browser.close();}
    }
    return;
  }
  for(const seed of seeds(process.argv[3])){
    const option=seed===null?'--fixed':'--seed='+seed;
    console.log('Replay: node tests/e2e/multi-page.cjs payload/resources/app/patch/inject '+option);
    const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
    try{await run(browser,seed);}finally{await browser.close();}
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
