'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {attach,store,hooks}=require('./inject-host.cjs');
const {chatRoutes,editorKind,fixture,mountEditor}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const stress=require('../fixtures/random-input.cjs');

async function run(browser,seed,count,rounds){
 const tabs=[],errors=[], switches=[];
 const resourceSample=async()=>{
   const cdp=await browser.newBrowserCDPSession();
   try{
     const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
     const result={processes:processInfo.length,cpuMs:Math.round(processInfo.reduce((sum,p)=>sum+p.cpuTime,0)*1000)};
     if(process.platform==='linux'){
       // Sum process RSS at the sampling point. Shared pages may be counted
       // more than once. Omit the sum if a child has already exited.
       const rows=processInfo.map(({id})=>{
         try{
           const status=require('node:fs').readFileSync('/proc/'+Number(id)+'/status','utf8');
           return ['VmRSS','RssAnon'].map(key=>Number(new RegExp('^'+key+':\\s+(\\d+) kB$','m').exec(status)?.[1]));
         }catch{return [NaN,NaN];}
       });
       // PSS apportions file mappings shared by renderers. Keep the original
       // RSS counters and omit incomplete samples when a child has exited.
       const privateRows=processInfo.map(({id})=>{
         try{
           const info=require('node:fs').readFileSync('/proc/'+Number(id)+'/smaps_rollup','utf8');
           const kib=k=>Number(new RegExp('^'+k+':\\s+(\\d+) kB$','m').exec(info)?.[1]);
           return [kib('Pss'),kib('Private_Clean')+kib('Private_Dirty')];
         }catch{return [NaN,NaN];}
       });
       for(const [i,name] of ['pssMiB','privateMiB'].entries()){
         if(privateRows.every(row=>Number.isFinite(row[i])))result[name]=Math.round(privateRows.reduce((s,row)=>s+row[i],0)/1024);
       }
       // Anonymous RSS excludes file-backed mappings but can still include shared pages.
       for(const [i,name] of ['rssMiB','anonymousMiB'].entries()){
         if(rows.every(row=>Number.isFinite(row[i])))result[name]=Math.round(rows.reduce((s,row)=>s+row[i],0)/1024);
       }
     }
     if(process.platform==='win32'){
       const ids=processInfo.map(p=>Number(p.id));
       const script='Get-Process -Id '+ids.join(',')+' -ErrorAction Stop | Select-Object WorkingSet64,HandleCount | ConvertTo-Json -Compress';
       const rows=[].concat(JSON.parse(require('node:child_process').execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,encoding:'utf8'})));
       result.workingSetMiB=Math.round(rows.reduce((s,p)=>s+p.WorkingSet64,0)/1048576);
       result.handles=rows.reduce((s,p)=>s+p.HandleCount,0);
     }
     return result;
   }finally{await cdp.detach();}
 };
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
   if(rounds)await session.send('Performance.enable');
   if(count){
     await session.send('Performance.enable');
     await page.addInitScript(()=>{
       window.longTasks=0;
       // Measure the interval from the last user gesture to the fixture's approved click.
       for(const name of ['click','keydown'])window.addEventListener(name,e=>{
         if(e.isTrusted)window.gestureAt=performance.now();
       },true);
       document.addEventListener('click',e=>{
         if(e.target.id==='go')window.sendMs=performance.now()-window.gestureAt;
       },true);
       window.debugTasks=[];window.debugFrames=[];window.events=[];
       window.addEventListener('keydown',()=>events.push(performance.now()),true);
       window.addEventListener('pointerdown',()=>events.push(performance.now()),true);
       new PerformanceObserver(list=>{
         longTasks+=list.getEntries().length;
         for(const t of list.getEntries())debugTasks.push({at:Math.round(t.startTime),ms:t.duration});
       }).observe({type:'longtask'});
       if(PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'))
         new PerformanceObserver(list=>{
           for(const f of list.getEntries())for(const s of f.scripts){
             if(s.duration>10)debugFrames.push([Math.round(s.startTime),Math.round(s.duration),s.invoker,s.sourceFunctionName,s.sourceCharPosition,Math.round(s.forcedStyleAndLayoutDuration)]);
           }
         }).observe({type:'long-animation-frame'});
     });
   }
   if(count)await session.send('Page.addScriptToEvaluateOnNewDocument',{worldName:'bt_patch',source:"("+function(){
     const perf=window.samplePerf={};
     let inDraw=false,signals=0,scrollEvent=false;
     function measured(name,fn){
       return function(...a){
         const draw=name==='requestAnimationFrame-draw';
         if(draw){inDraw=true;signals=0;}
         if(name==='scroll-scrolled')scrollEvent=true;
         if(inDraw && name==='ready')signals++;
         const t=performance.now();
         try{return fn.apply(this,a);}
         finally{
           const d=performance.now()-t, label=draw?name+'-'+signals+'-'+(scrollEvent?'scroll':'ordinary'):name;
           const c=perf[label]??=[0,0,0,0]; c[0]++;c[1]+=d;c[2]=Math.max(d,c[2]);c[3]+=+(d>=48);
           if(draw){inDraw=false;scrollEvent=false;}
         }
       };
     }
     for(const kind of ['requestAnimationFrame','setTimeout','setInterval']){
       const orig=window[kind];
       window[kind]=function(cb,...args){
         return orig.call(window,typeof cb==='function'?measured(kind+'-'+(cb.name||args[0]||'anon'),cb):cb,...args);
       };
     }
     const listen=EventTarget.prototype.addEventListener;
     EventTarget.prototype.addEventListener=function(kind,cb,options){
       return listen.call(this,kind,kind==='scroll'&&typeof cb==='function'?measured(kind+'-'+(cb.name||'anon'),cb):cb,options);
     };
     const dispatch=EventTarget.prototype.dispatchEvent;
     EventTarget.prototype.dispatchEvent=function(e){
        if(e.type!=='bt-strict-send-guard-ready')return dispatch.call(this,e);
        return measured('ready',dispatch).call(this,e);
     };
     for(const kind of ['getBoundingClientRect','querySelector','querySelectorAll','getClientRects','closest']){
       const fn=Element.prototype[kind];
       Element.prototype[kind]=function(...a){
         if(!inDraw)return fn.apply(this,a);
         return measured('draw-'+kind,fn).apply(this,a);
       };
     }
     for(const kind of ['MutationObserver','IntersectionObserver','ResizeObserver']){
       const C=window[kind];
       window[kind]=class extends C{constructor(cb,...a){super(measured(kind+'-'+(cb.name||'anon'),cb),...a)}};
     }
   }.toString()+")()"});
   await attach(session,[]);
   await page.goto(url);
   await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
   await page.locator('#entry').evaluate(mountEditor,editorKind(site));
   const ui=await panel(page,session);
   await page.locator('#conversation-message-list').evaluate(n=>{
     window.startHistory=performance.now();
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
 const ready=performance.now(), timings=[], fillSteps=[];
 for(const t of tabs)await t.page.evaluate(()=>{
   window.startScroll=performance.now();
   const n=document.querySelector('#conversation-message-list');
   let i=0,last;
   // Measure frame spacing during synthetic scrolling, separately from input latency.
   window.scrollFrames=[];
   function move(now){
     if(window.loadFinished)return;
     if(last!=null)window.scrollFrames.push(now-last);
     last=now;
     n.scrollTop=(i*17)%16000;
     if(++i<900)requestAnimationFrame(move);
   }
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
     if(round===0 || round===rounds-1 || (round+1)%50===0){
       // Measure the running pages without forcing collection between rounds.
       const stats=await Promise.all(tabs.map(async ({session})=>{
         const {metrics}=await session.send('Performance.getMetrics');
         return Object.fromEntries(metrics.map(m=>[m.name,m.value]));
       }));
       const sum=k=>stats.reduce((n,s)=>n+s[k],0);
       const live={heapMiB:Math.round(sum('JSHeapUsedSize')/1048576),listeners:sum('JSEventListeners'),nodes:sum('Nodes')};
       assert(Object.values(live).every(Number.isFinite));
       console.log('RESOURCES',round+1,JSON.stringify({...await resourceSample(),...live}));
     }
     console.log('PASS round',round+1,'events',(round+1)*tabs.length,'elapsedMs',Math.round(performance.now()-ready));
   }
   return;
 }
 for(let pass=0;pass<5;pass++){
  // The stride must be coprime with the page count, including 30.
  const stride=tabs.length%3 ? 3 : tabs.length%5 ? 5 : 7;
  const visited=new Set();
  for(let i=0;i<tabs.length;++i){
   const t=tabs[(i*stride+pass*7)%tabs.length];
   assert(!visited.has(t),'page visited twice in one pass');
   visited.add(t);
   const {page,ui,body,out,site}=t;
   const switching=performance.now();
   await page.bringToFront();
   switches.push(performance.now()-switching);
   const read=async()=>page.evaluate(()=>[sent,draft]);
   if(pass===0){
     const marks=count?{}:null;
     const start=performance.now();
     await ui.fill('field',body,marks);
     const finish=performance.now();
     timings.push(finish-start);
     if(marks)fillSteps.push({route:site,ready:marks.ready-start,click:marks.clicked-marks.ready,
       select:marks.selected-marks.clicked,insert:marks.inserted-marks.selected,read:finish-marks.inserted});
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
     return {...Object.fromEntries(metrics.map(m=>[m.name,m.value])),...await page.evaluate(()=>{
       window.loadFinished=true;
       return {debug:{debugTasks,debugFrames,startHistory,startScroll,events},longTasks,sendMs,scrollFrames,hiddenControls:document.querySelectorAll('#ct-bar select,#ct-bar option').length};
     })};
   }));
   const resources=await resourceSample();
   const totals={startup:0,load:0,scroll:0,input:0,idle:0};
   const costs={};
   for(const [i,sample] of samples.entries()){
     const {debugTasks:tasks,debugFrames:frames,startHistory:h,startScroll:s,events}=sample.debug;
     for(const t of tasks){
       const phase=t.at<h?'startup':t.at<s?'load':events.some(v=>Math.abs(v-t.at)<45)?'input':t.at<s+16000?'scroll':'idle';
       totals[phase]++;
       const matches=frames.filter(f=>Math.abs(f[0]-t.at)<t.ms+3);
       console.log('STALL',i,phase,t.at,t.ms,JSON.stringify(matches.slice(0,4)));
     }
     for(const [,ms,name,fn,pos] of frames){
       const key=[name,fn,pos].join('/');
       costs[key]=(costs[key]||0)+ms;
     }
   }
   console.log('RESULT',JSON.stringify(totals),JSON.stringify(Object.entries(costs).sort((a,b)=>b[1]-a[1]).slice(0,14)));
   const all={};
   for(const {session} of tabs){
     const frameId=(await session.send('Page.getFrameTree')).frameTree.frame.id;
     const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'});
     const data=(await session.send('Runtime.evaluate',{contextId:executionContextId,expression:'window.samplePerf',returnByValue:true})).result.value;
     for(const [k,[n,sum,max,slow]] of Object.entries(data)){
       const t=all[k]??=[0,0,0,0];t[0]+=n;t[1]+=sum;t[2]=Math.max(t[2],max);t[3]+=slow;
     }
   }
   for(const [k,xs] of Object.entries(all).sort((a,b)=>b[1][1]-a[1][1]).slice(0,22))console.log('RESULT COST',k,...xs.map(Math.round));
   // Sample the steady JS heap after all timed work. Bound the number of
   // simultaneous collections so the measurement itself cannot flood the runner.
   let retained=0;
   const retainedBytes=[];
   for(let i=0;i<tabs.length;i+=3){
     const batch=await Promise.all(tabs.slice(i,i+3).map(async ({session})=>{
       await session.send('HeapProfiler.collectGarbage');
       return (await session.send('Runtime.getHeapUsage')).usedSize;
     }));
     retainedBytes.push(...batch);
     retained+=batch.reduce((a,b)=>a+b,0);
   }
   function distribution(values){
     assert(values.length && values.every(n=>Number.isFinite(n) && n>=0));
     const sorted=values.slice().sort((a,b)=>a-b),n=sorted.length;
     const round=x=>+x.toFixed(2);
     return {n,mean:round(sorted.reduce((a,b)=>a+b,0)/n),
       median:round((sorted[(n-1)>>1]+sorted[n>>1])/2),
       p95:round(sorted[Math.ceil(n*.95)-1]),max:round(sorted[n-1]),
       over500:sorted.filter(value=>value>500).length};
   }
   const sends=samples.map(s=>s.sendMs);
   const latency={fill:distribution(timings),send:distribution(sends),switch:distribution(switches)};
   const parts=Object.fromEntries(['ready','click','select','insert','read'].map(
     k=>[k,distribution(fillSteps.map(s=>s[k]))]));
   const frames=samples.flatMap(s=>s.scrollFrames);
   if(frames.length)latency.scrollFrame=distribution(frames);
   const renderer=k=>samples.map(s=>s[k]);
   // Keep byte and second counters unrounded until the cohort is summed.
   const renderers={longTasks:renderer('longTasks'),nodes:renderer('Nodes'),hiddenControls:renderer('hiddenControls'),
     heapBytes:renderer('JSHeapUsedSize'),retainedBytes,listeners:renderer('JSEventListeners'),
     layouts:renderer('LayoutCount'),taskSeconds:renderer('TaskDuration')};
   console.log('SAMPLES',JSON.stringify({pages:count,routes,resources,renderers,fill:timings,fillSteps,send:sends,switch:switches,
     scrollFrame:samples.map(s=>s.scrollFrames)}));
   const sum=name=>samples.reduce((total,m)=>total+m[name],0);
   console.log('LOAD',JSON.stringify({pages:count,...resources,retainedMiB:Math.round(retained/1048576),
     latency,parts,fillP95Ms:latency.fill.p95,sendP95Ms:latency.send.p95,
     switchMs:+(switches.reduce((a,b)=>a+b,0)/switches.length).toFixed(2),sendMs:+(sum('sendMs')/count).toFixed(2),readyMs:Math.round(ready-started),actionsMs:Math.round(finished-ready),
     fillMs:Math.round(timings.reduce((a,b)=>a+b,0)/timings.length),maxFillMs:Math.round(Math.max(...timings)),
     taskMs:Math.round(sum('TaskDuration')*1000),longTasks:sum('longTasks'),layouts:sum('LayoutCount'),
     heapMiB:Math.round(sum('JSHeapUsedSize')/1048576),nodes:sum('Nodes'),listeners:sum('JSEventListeners'),
     hiddenControls:sum('hiddenControls')}));
   // Only after every timed sample and the retained-heap diagnostic.
   await Promise.all(tabs.map(t=>t.page.close()));
   const probe=await browser.newBrowserCDPSession();
   try{
     const {targetInfos}=await probe.send('Target.getTargets');
     const release={pages:count,closed:tabs.filter(t=>t.page.isClosed()).length,
       contexts:browser.contexts().length,targets:targetInfos.filter(t=>t.type==='page').length};
     console.log('RELEASE',JSON.stringify(release));
     require('./performance-evidence.cjs').verifyRelease(release,count);
   }finally{await probe.detach();}
 }
}

function seeds(arg){
  if(arg==='--fixed')return [null];
  if(arg==='--all')return [null,...Array.from({length:14},(_,i)=>740+i),20261226];
  if(arg!=null){
    const match=/^--seed=(\d{1,10})$/.exec(arg);
    if(!match || Number(match[1])>0xffffffff)throw Error('Use --fixed, --all, --load, --load-full, --soak=1..99999 or --seed=0..4294967295');
    return [Number(match[1])];
  }
  // Commit-derived coverage with stable replay, even on a different machine.
  const sha=process.env.GITHUB_SHA;
  const extra=sha && /^[a-f\d]{40}$/i.test(sha)?[parseInt(sha.slice(0,8),16)]:[];
  return [...new Set([null,740,741,20261226,...extra])];
}
async function main(){
  if(process.argv[3]==='--timing'&&process.env.GITHUB_ACTIONS==='true'){
    const browser=await chromium.launch();
    try{await run(browser,null,50);}finally{await browser.close();}
    return;
  }
  if(!process.argv[2] || process.argv.length>4)throw Error('Expected the inject directory and optionally one run selection');
  const soak=/^--soak=([1-9]\d{0,4})$/.exec(process.argv[3]||'');
  if((soak || ['--all','--load','--load-full'].includes(process.argv[3])) &&
    process.env.GITHUB_ACTIONS!=='true' && process.env.BEYOND_DEDICATED_RUNNER!=='1')
    throw Error('Run Stability replay in GitHub Actions, or explicitly select an isolated machine with BEYOND_DEDICATED_RUNNER=1');
  if(soak){
    const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
    try{await run(browser,null,undefined,Number(soak[1]));}finally{await browser.close();}
    return;
  }
  if(['--load','--load-full'].includes(process.argv[3])){
    for(const count of process.argv[3]==='--load-full'?[1,5,10,20,25,30,50]:[1,5,10,20,25]){
      const start=performance.now();
      const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
      console.log('STARTUP',count,Math.round(performance.now()-start));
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
