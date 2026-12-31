'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {attach,store,hooks}=require('./inject-host.cjs');
const {chatRoutes,editorKind,fixture,mountEditor}=require('./sites-send-safety.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const stress=require('../fixtures/random-input.cjs');

// Do not force collection during timed operations or between soak rounds.
async function retainedHeap(tabs){
 const bytes=[];
 for(let i=0;i<tabs.length;i+=3){
   const batch=await Promise.all(tabs.slice(i,i+3).map(async ({session})=>{
     await session.send('HeapProfiler.collectGarbage');
     return (await session.send('Runtime.getHeapUsage')).usedSize;
   }));
   bytes.push(...batch);
 }
 return bytes;
}
async function releasePages(browser,tabs){
 await Promise.all(tabs.map(t=>t.page.close()));
 const probe=await browser.newBrowserCDPSession();
 try{
   const {targetInfos}=await probe.send('Target.getTargets');
   const release={pages:tabs.length,closed:tabs.filter(t=>t.page.isClosed()).length,
     contexts:browser.contexts().length,targets:targetInfos.filter(t=>t.type==='page').length};
   console.log('RELEASE',JSON.stringify(release));
   require('./performance-evidence.cjs').verifyRelease(release,tabs.length);
 }finally{await probe.detach();}
}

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
       // Attribute a stall to the last interaction at task end. Observer
       // delivery can lag behind a later click. Never record draft text or keys.
       window.stalls=[];
       const markers=[[0,'load']];
       window.markStage=stage=>markers.push([performance.now(),stage]);
       // Measure the interval from the last user gesture to the fixture's approved click.
       for(const name of ['click','keydown'])window.addEventListener(name,e=>{
         if(e.isTrusted){
           window.gestureAt=performance.now();
           markStage(name==='click'?'click':e.key==='Enter'?'enter':'key');
         }
       },true);
       document.addEventListener('click',e=>{
         if(e.target.id==='go'){
           window.sendMs=performance.now()-window.gestureAt;
           markStage('submit');
         }
       },true);
       document.addEventListener('beforeinput',e=>{if(e.isTrusted)markStage('input');},true);
       new PerformanceObserver(list=>{
         const entries=list.getEntries();
         longTasks+=entries.length;
         for(const {startTime,duration} of entries){
           const [,stage]=markers.findLast(([at])=>at<=startTime+duration);
           stalls.push({startTime,duration,stage});
         }
       }).observe({type:'longtask'});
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
 const ready=performance.now(), timings=[], fillSteps=[];
 const profile=process.env.MEASURE_STACKS;
 if(profile)for(const {session} of tabs){
   await session.send('Profiler.enable');
   await session.send('Profiler.setSamplingInterval',{interval:300});
   await session.send('Profiler.start');
 }
 for(const t of tabs)await t.page.evaluate(()=>{
   const n=document.querySelector('#conversation-message-list');
   let i=0,last;
   // Measure frame spacing during synthetic scrolling, separately from input latency.
   window.scrollFrames=[];
   window.markStage?.('scroll');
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
       const measure=k=>Math.round(sum(k)*100)/100;
       console.log('PROCESS',JSON.stringify(Object.fromEntries(['TaskDuration','LayoutCount','RecalcStyleCount','LayoutDuration','RecalcStyleDuration','ScriptDuration','JSHeapTotalSize','ArrayBufferContents'].map(k=>[k,measure(k)]))));
       const {processInfo}=await (await browser.newBrowserCDPSession()).send('SystemInfo.getProcessInfo');
       console.log('TYPES',processInfo.map(p=>{
         const data=require('fs').readFileSync('/proc/'+p.id+'/smaps_rollup','utf8');
         return p.type+':'+Math.round(Number(/Private_Dirty:\s+(\d+)/.exec(data)[1])/1024);
       }).join(' '));
     }
     console.log('PASS round',round+1,'events',(round+1)*tabs.length,'elapsedMs',Math.round(performance.now()-ready));
   }
   if(profile){
     const own={},total={},callers={};
     for(const {session} of tabs){
       const {profile:{nodes}}=await session.send('Profiler.stop');
       const byId=new Map(nodes.map(n=>[n.id,n]));
       for(const n of nodes)for(const id of n.children||[])byId.get(id).parent=n;
       const name=n=>n.callFrame.functionName||'anon'+n.callFrame.lineNumber;
       for(const n of nodes){
         if(!(n.hitCount>0)||['(idle)','(root)'].includes(name(n)))continue;
         const add=(obj,key)=>obj[key]=(obj[key]||0)+n.hitCount;
         add(own,name(n));add(callers,[n.parent?.parent,n.parent,n].filter(Boolean).map(name).join('/'));
         for(let p=n;p;p=p.parent)add(total,name(p));
       }
     }
     for(const [label,obj] of Object.entries({own,total,callers}))for(const [key,value] of Object.entries(obj).sort((a,b)=>b[1]-a[1]).slice(0,42))console.log('PROFILE',label,value,key);
   }
   const retained=await retainedHeap(tabs);
   console.log('COLLECTED',JSON.stringify(await resourceSample()));
   if(process.env.MEASURE_MEMORY){
     const stats=await Promise.all(tabs.map(({session})=>session.send("Memory.getDOMCounters")));
     console.log("MEM_TYPES",JSON.stringify(stats));
     for (const {session,site} of [tabs[0],tabs[4]]){
       let raw='';
       session.on('HeapProfiler.addHeapSnapshotChunk',({chunk})=>raw+=chunk);
       await session.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false});
       const h=JSON.parse(raw),m=h.snapshot.meta, sizes=new Map();
       const stride=m.node_fields.length, det=m.node_fields.indexOf('detachedness');
       for(let i=0;i<h.nodes.length;i+=stride){
         const type=m.node_types[0][h.nodes[i]];
         const name=type==='object'||type==='native'||type==='closure'?h.strings[h.nodes[i+1]].slice(0,55):type;
         const key=(det>=0&&h.nodes[i+det]===2?'detached ':'')+name;
         const data=sizes.get(key)||[key,0,0]; data[1]++; data[2]+=h.nodes[i+3]; sizes.set(key,data);
       }
       const from=new Map([[0,null]]), order=[0], paths=new Map(), origin=[];
       const e=m.edge_fields.length,step=m.node_fields.indexOf('edge_count');
       let pos=0;
       for(let i=0;i<h.nodes.length;i+=stride){origin[i/stride]=pos;pos+=h.nodes[i+step]*e;}
       const name=i=>h.strings[h.nodes[i+1]].slice(0,50);
       for(let u=0;u<order.length;u++){
         const i=order[u];
         if(m.node_types[0][h.nodes[i]]==='native'&&/^(Text|<p>|<span data-lexical|<br>)/.test(name(i))){
           const path=[];
           for(let r=i;r!=null&&path.length<18;r=from.get(r))path.push(name(r));
           const key=path.join(' < ');paths.set(key,(paths.get(key)||0)+1);
         }
         const first=origin[i/stride];
         for(let j=first;j<first+h.nodes[i+step]*e;j+=e){
           const target=h.edges[j+2];
           if(m.edge_types[0][h.edges[j]]==='weak'||from.has(target))continue;
           from.set(target,i);order.push(target);
         }
       }
       for(const [path,n] of [...paths].sort((a,b)=>b[1]-a[1]).slice(0,13))console.log('MEM_PATH',site,n,path);
     }
     await Promise.all(tabs.map(t=>t.session.send('DOM.disable')));
     await retainedHeap(tabs);
     console.log("MEM_NO_DOM",JSON.stringify(await Promise.all(tabs.map(({session})=>session.send("Memory.getDOMCounters")))));
     for(const op of ['safe','native']){
       for(const {page} of tabs)await page.evaluate(op=>{
         const n=document.querySelector(op==='safe'?'#bt-safe-composer':'#entry');
         if(n){
          const p=n.parentNode,next=n.nextSibling;
          n.remove();
          p.insertBefore(n,next);
         }
       },op);
       await retainedHeap(tabs);
       console.log('MEM_DISCONNECT',op,JSON.stringify(await Promise.all(tabs.map(async({session})=>(await session.send('Memory.getDOMCounters')).nodes))));
     }
   }
   console.log('SOAK_RETAINED',JSON.stringify(retained));
   await releasePages(browser,tabs);
   console.log('AFTER_CLOSE',JSON.stringify(await resourceSample()));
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
       return {longTasks,stalls,sendMs,scrollFrames,hiddenControls:document.querySelectorAll('#ct-bar select,#ct-bar option').length};
     })};
   }));
   const resources=await resourceSample();
   const retainedBytes=await retainedHeap(tabs);
   const retained=retainedBytes.reduce((a,b)=>a+b,0);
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
     stalls:renderer('stalls'),scrollFrame:samples.map(s=>s.scrollFrames)}));
   const sum=name=>samples.reduce((total,m)=>total+m[name],0);
   console.log('LOAD',JSON.stringify({pages:count,...resources,retainedMiB:Math.round(retained/1048576),
     latency,parts,fillP95Ms:latency.fill.p95,sendP95Ms:latency.send.p95,
     switchMs:+(switches.reduce((a,b)=>a+b,0)/switches.length).toFixed(2),sendMs:+(sum('sendMs')/count).toFixed(2),readyMs:Math.round(ready-started),actionsMs:Math.round(finished-ready),
     fillMs:Math.round(timings.reduce((a,b)=>a+b,0)/timings.length),maxFillMs:Math.round(Math.max(...timings)),
     taskMs:Math.round(sum('TaskDuration')*1000),longTasks:sum('longTasks'),layouts:sum('LayoutCount'),
     heapMiB:Math.round(sum('JSHeapUsedSize')/1048576),nodes:sum('Nodes'),listeners:sum('JSEventListeners'),
     hiddenControls:sum('hiddenControls')}));
   await releasePages(browser,tabs);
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
