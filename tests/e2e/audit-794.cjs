'use strict';
if(process.env.GITHUB_ACTIONS!=='true')throw Error('This diagnostic is restricted to GitHub Actions.');
const {chromium}=require('playwright');
const {attach,store,hooks}=require('./inject-host.cjs');
const {chatRoutes,editorKind,fixture,mountEditor}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const mode=process.argv[3],plain=mode==='plain';
const now=()=>performance.timeOrigin+performance.now();
const record=(kind,data)=>fs.appendFileSync('numeric/'+mode+'.jsonl',JSON.stringify({kind,...data})+'\n');
const errors=[];
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
  body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
async function open(browser,i){
 const site=chatRoutes[i%chatRoutes.length];
 const page=await browser.newPage({serviceWorkers:'block',deviceScaleFactor:[1,1.25,1.5,1.75,2][i%5]});
 page.on('pageerror',()=>errors.push(i));
 await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
 const url='https://'+site;
 store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={draft:'edge',reverse:'off',bubble:'off',lang:'en',sendMode:'quick',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
 const session=await page.context().newCDPSession(page);
 await session.send('Performance.enable');
 const trace=[];
 if(mode==='trace'){
   await page.addInitScript(()=>{
     const at=()=>performance.timeOrigin+performance.now();
     const log=window.times=[];
     for(const e of ['keydown','click','input','paste','focusin','focusout'])addEventListener(e,x=>{
       if(x.target.id==='bt-safe-composer'||x.target.id==='entry'||x.target.id==='go')
         log.push([e,x.target.id,x.isTrusted,at()]);
     },true);
     new PerformanceObserver(l=>l.getEntries().forEach(x=>log.push(['long',x.duration,0,performance.timeOrigin+x.startTime]))).observe({type:'longtask'});
   });
   const call=session.send.bind(session);
   session.send=async (method,opts)=>{
     const start=now();
     // Only the diagnostic mock uses this wrapper. It separates synchronous
     // editor code from the entire runtime round trip on the driver clock.
     const cached=method==='Runtime.callFunctionOn'&&opts.functionDeclaration.includes('this(tag,mode)');
     const read=cached||method==='Runtime.evaluate'&&opts.expression.includes('data-bt-read')&&opts.returnByValue;
     if(cached)opts={...opts,functionDeclaration:'function(...args){const t=performance.now();return [('+opts.functionDeclaration+').apply(this,args),performance.now()-t]}'};
     else if(read)opts={...opts,expression:'(()=>{const begin=performance.now();const value=('+opts.expression+');return [value,performance.now()-begin]})()'};
     const result=await call(method,opts);
     if(read&&Array.isArray(result.result?.value)){
       const [value,duration]=result.result.value;
       result.result.value=value;
       trace.push(['read',duration,start,now()]);
     }
     if(method==='Runtime.evaluate'){
       if(opts.expression.startsWith('typeof __btPump') && Array.isArray(result.result?.value)){
         for(const item of result.result.value)if(['fetch','verifyDraft','checkDraft'].includes(item.op))
           trace.push([item.op,item.id,item.data?.stage,now()]);
       }else if(opts.expression.startsWith('__btReply(')){
         trace.push(['reply',Number(opts.expression.split('(')[1].split(',')[0]),start,now()]);
       }
     }
     return result;
   };
 }
 if(!plain)await attach(session,[]);
 await page.goto(url);
 if(!plain)await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
 await page.locator('#entry').evaluate(mountEditor,editorKind(site));
 const ui=plain?null:await panel(page,session);
 await page.locator('#conversation-message-list').evaluate(n=>{
   n.style.cssText='overflow:auto;height:320px;width:620px';
   for(let x=0;x<700;x++){
     const el=document.createElement('div');el.textContent='Test row '+x;el.style.height='25px';n.append(el);
   }
 });
 const box=await page.locator('#entry').boundingBox();
 if(ui)await ui.until(({field:f})=>f.visible&&f.clickable&&f.x>=box.x&&f.x<box.x+box.width&&f.y>=box.y&&f.y<box.y+box.height);
 return {i,page,session,ui,trace};
}
async function trace(){
 for(const [count,scroll,round] of [[50,true,1],[50,false,2],[50,false,3],[50,true,4],[50,true,5],[50,true,6]]){
   const browser=await chromium.launch();
   try{
     const tabs=[];
     for(let i=0;i<count;i++)tabs.push(await open(browser,i));
     if(scroll)for(const t of tabs)await t.page.evaluate(()=>{
       let i=0;
       const list=document.querySelector('#conversation-message-list');
       function move(){list.scrollTop=(i*17)%16000;if(++i<900)requestAnimationFrame(move);}
       requestAnimationFrame(move);
     });
     for(let pass=0;pass<5;pass++)for(let j=0;j<count;j++){
       const t=tabs[(j*(count===30?7:3)+pass*7)%count],{i,page,ui}=t;
       await page.bringToFront();
       const out='Approved '+i+' 😊';
       const read=()=>page.evaluate(()=>[sent,draft]);
       if(pass===0){
         const start=now();
         await ui.fill('field','草稿'+i+'👩🏽‍💻');
         t.fill=now()-start;
       }
       if(pass===1){
         assert.deepEqual(await read(),[[],'你好']);
         await ui.click('field');await page.keyboard.press('Enter');
       }
       if(pass===2){
         await ui.until(s=>s.field.value==='Hello');
         assert.deepEqual(await read(),[[],'']);
         await ui.fill('field',out);
       }
       if(pass===3){
         t.click=!!(j%2);
         if(t.click)await ui.click('send');else{await ui.click('field');await page.keyboard.press('Enter');}
       }
       if(pass===4){
         await ui.until(s=>!s.field.busy&&!s.field.value);
         assert.deepEqual((await read())[0],[['click',out]]);
         const events=await page.evaluate(()=>times);
         const stop=events.find(e=>e[0]==='click'&&e[1]==='go')[3];
         const start=events.filter(e=>e[3]<=stop&&e[2]&&e[0]===(t.click?'click':'keydown')).at(-1)[3];
         const phases=t.trace.filter(e=>e[3]>=start&&e[3]<=stop+10);
         const reads=phases.filter(p=>p[0]==='read'&&p[2]>=start-1);
         assert(reads.length>0&&reads.every(p=>Number.isFinite(p[1])&&p[1]>=0));
         const sum=(fn)=>Math.round(reads.reduce((n,r)=>n+fn(r),0)*100)/100;
         const overlap=events.filter(e=>e[0]==='long'&&e[3]<stop&&e[3]+e[1]>start);
         console.log('PHASE',JSON.stringify({round,scroll,i,ms:Math.round(stop-start),reads:reads.length,inside:sum(r=>r[1]),readTrip:sum(r=>r[3]-r[2]),long:overlap.map(e=>e[1])}));
         record('timing',{scroll,round,count,i,route:i%12,click:t.click,fill:t.fill,send:stop-start,start,stop,events,trace:t.trace,phases});
       }
     }
     console.log('finished',count,errors.length);
   }finally{await browser.close();}
 }
 assert.equal(errors.length,0);
}
trace().catch(e=>{console.error(e);process.exitCode=1;});
