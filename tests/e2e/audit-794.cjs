'use strict';
if(process.env.GITHUB_ACTIONS!=='true')throw Error('This diagnostic is restricted to GitHub Actions.');
const {chromium}=require('playwright');
const {attach,store,hooks}=require('./inject-host.cjs');
const {chatRoutes,editorKind,fixture,mountEditor}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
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
     const read=method==='Runtime.evaluate'&&opts.expression.includes('data-bt-read')&&opts.returnByValue;
     if(read)opts={...opts,expression:'(()=>{const begin=performance.now();const value=('+opts.expression+');return [value,performance.now()-begin]})()'};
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
async function sample(browser,tabs,phase,cycle){
 assert.equal(browser.contexts().length,tabs.length,'orphaned contexts in diagnostic');
 const cdp=await browser.newBrowserCDPSession();
 try{
 const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
 if(process.platform==='win32'){
   const ids=processInfo.map(p=>Number(p.id));
   const script=`
     $ErrorActionPreference='Stop'
     Add-Type -Namespace Audit -Name Gui -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetGuiResources(System.IntPtr handle,uint flags);'
     $rows=foreach($p in (Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue)){
       [pscustomobject]@{id=$p.Id;working=$p.WorkingSet64;privateBytes=$p.PrivateMemorySize64;handles=$p.HandleCount;threads=$p.Threads.Count;gdi=[Audit.Gui]::GetGuiResources($p.Handle,0);user=[Audit.Gui]::GetGuiResources($p.Handle,1)}
     }
     $mem=Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
     [pscustomobject]@{rows=@($rows);systemCommit=$mem.CommittedBytes;available=$mem.AvailableMBytes}|ConvertTo-Json -Depth 4 -Compress`;
   const win=JSON.parse(require('node:child_process').execFileSync('pwsh',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true}));
   const rows=processInfo.map(({type,id,cpuTime})=>{
     const rec=win.rows.find(p=>p.id===id);
     if(!rec)return {type,cpuTime};
     const {id:_,...rest}=rec;
     return {type,cpuTime,...rest};
   });
   const sum=['working','privateBytes','handles','threads','gdi','user'].map(key=>rows.reduce((s,r)=>s+r[key],0));
   record('win',{at:now(),phase,cycle,n:tabs.length,rows,sum,commit:win.systemCommit,avail:win.available});
   return;
 }
 const rows=[];
 for(const {id,type,cpuTime} of processInfo){
   let metrics;
   try{
     const smaps=fs.readFileSync('/proc/'+id+'/smaps_rollup','utf8');
     const status=fs.readFileSync('/proc/'+id+'/status','utf8');
     const get=(data,key)=>Number(new RegExp('^'+key+':\\s+(\\d+) kB','m').exec(data)?.[1])/1024;
     metrics=[get(status,'VmRSS'),get(status,'RssAnon'),get(smaps,'Pss'),get(smaps,'Private_Clean')+get(smaps,'Private_Dirty')];
   }catch{}
   rows.push({type,cpuTime,metrics});
 }
 const sum=[0,1,2,3].map(k=>Math.round(rows.reduce((s,r)=>s+r.metrics?.[k],0)));
 const pageMetrics=await Promise.all(tabs.map(async t=>{
   const {metrics}=await t.session.send('Performance.getMetrics');
   return Object.fromEntries(metrics.filter(m=>['Nodes','Documents','JSEventListeners','JSHeapUsedSize','LayoutCount','TaskDuration'].includes(m.name)).map(m=>[m.name,m.value]));
 }));
 const avail=Number(/^MemAvailable:\s+(\d+)/m.exec(fs.readFileSync('/proc/meminfo','utf8'))?.[1])/1024;
 record('sample',{at:now(),phase,cycle,n:tabs.length,rows,sum,avail,pageMetrics,driver:process.memoryUsage()});
 console.log(mode,phase,cycle,tabs.length,...sum);
 }finally{await cdp.detach();}
}
async function memory(){
 const browser=await chromium.launch();
 try{
 const tabs=[];
 await sample(browser,tabs,'empty',0);
 if(mode==='counters'){
   tabs.push(await open(browser,0));
   await sample(browser,tabs,'one',0);
   return;
 }
 for(let cycle=1;cycle<=2;cycle++){
   for(let i=0;i<50;i++){
     tabs.push(await open(browser,i));
     if([1,5,10,20,25,30,50].includes(i+1))await sample(browser,tabs,'open',cycle);
   }
   for(const t of tabs){
     await t.page.bringToFront();
     await t.page.evaluate(()=>{document.querySelector('#conversation-message-list').scrollTop=8700;});
   }
   await wait(30000);
   await sample(browser,tabs,'idle',cycle);
   for(const phase of ['half','closed']){
     while(tabs.length>(phase==='half'?25:0))await tabs.pop().page.close();
     const closed=performance.now();
     for(const ms of [0,30000,120000,300000]){
       await wait(Math.max(0,ms-performance.now()+closed));
       await sample(browser,tabs,phase+ms,cycle);
     }
   }
 }
 assert.equal(errors.length,0);
 }finally{await browser.close();}
}
async function trace(){
 for(const [count,scroll,round] of [[1,true,1],[30,true,1],[50,true,1],[50,false,2],[50,false,3],[50,true,4]]){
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
         record('timing',{scroll,round,count,i,route:i%12,click:t.click,fill:t.fill,send:stop-start,start,stop,events,trace:t.trace,phases});
       }
     }
     console.log('finished',count,errors.length);
   }finally{await browser.close();}
 }
 assert.equal(errors.length,0);
}
(mode==='trace'?trace():memory()).catch(e=>{console.error('Failed',e.name,e.stack.split('\n').filter(l=>l.includes('audit-794.cjs:')).map(l=>l.match(/cjs:(\d+)/)?.[1]));process.exitCode=1;});
