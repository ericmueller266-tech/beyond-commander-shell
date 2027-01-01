'use strict';
// No host loop is running. Inspect only the synthetic operations a reconnect
// would receive, in the same isolated world as the shipped runtime.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
async function probe(browser,desktop){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'runtime-queue-'));
  const html=path.join(dir,'background.html');
  fs.writeFileSync(html,'<!doctype html><main></main>');
  const page=await browser.newPage({serviceWorkers:'block'});
  try{
    const session=await page.context().newCDPSession(page);
    const source=fs.readFileSync(path.join(process.argv[2],desktop?'signal-desktop.js':'bundle-isolated.js'),'utf8');
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'}):r.abort());
    await session.send('Page.enable');
    await session.send('Page.addScriptToEvaluateOnNewDocument',{source,worldName:'bt_patch'});
    await page.goto(desktop?require('node:url').pathToFileURL(html).href:'https://web.messenger.invalid/');
    const {frameTree}=await session.send('Page.getFrameTree');
    const {executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const {result,exceptionDetails}=await session.send('Runtime.evaluate',{contextId,returnByValue:true,awaitPromise:true,expression:`(async()=>{
      const {host,bgFetch}=globalThis.__btRuntime;
      const check=p=>p.then(()=>false,()=>true);
      const first=host('storage.keys',{probe:1},5000);
      const deadline=Array.from({length:32},(_,i)=>check(host('storage.set',{items:{synthetic:i}},5)));
      const cancelled=Array.from({length:16},()=>{
        const a=new AbortController();
        const p=check(bgFetch('https://offline.invalid/translate',{method:'POST',body:'fixture',signal:a.signal}));
        a.abort();
        return p;
      });
      const expired=(await Promise.all([...deadline,...cancelled])).filter(Boolean).length;
      const last=host('storage.bytes',{keys:null,probe:2},5000);
      const queue=await __btPump(true);
      const selected=queue.filter(x=>x.data?.probe);
      for(const [i,m] of selected.entries())__btReply(m.id,true,i+1);
      const values=await Promise.all([first,last]);
      const inFlight=new AbortController();
      const request=check(bgFetch('https://offline.invalid/inflight',{signal:inFlight.signal}));
      const issued=(await __btPump()).find(x=>x.op==='fetch');
      inFlight.abort();
      const stopped=await request;
      __btReply(issued.id,true,{status:200});
      const resumed=host('storage.keys',{},5000);
      const next=(await __btPump()).find(x=>x.op==='storage.keys');
      __btReply(next.id,true,77);
      return {expired,stopped,values,resumed:await resumed,
        stale:queue.filter(m=>m.op==='storage.set'&&m.data.items.synthetic!==undefined).length,
        aborted:queue.filter(m=>m.op==='fetch'&&m.data.url.includes('offline.invalid')).length};
    })()`});
    assert(!exceptionDetails,'runtime probe failed at '+exceptionDetails?.exception?.description?.split('\n')[0]);
    const value=result.value;
    console.log('::notice::runtime stale='+value.stale+' aborted='+value.aborted+' desktop='+desktop);
    assert.deepEqual(value,{expired:48,stopped:true,values:[1,2],resumed:77,stale:0,aborted:0},
      'reconnect must not replay expired writes or aborted fetches');
    // A caller may reuse the same request as soon as sendMessage returns.
    // Exercise both promise and callback delivery in the built isolated world.
    const snapshot=await session.send('Runtime.evaluate',{contextId,awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const {onMessage,sendMessage}=chrome.runtime;
      const listener=(m,s,reply)=>{if(m.channel==='snapshot-probe')reply([m.request.id,s.url]);};
      onMessage.addListener(listener);
      const request={id:1},message={channel:'snapshot-probe',request};
      const first=sendMessage(message);
      request.id=2;
      const second=new Promise(resolve=>sendMessage(message,resolve));
      request.id=3;
      const url=location.href;
      history.replaceState(null,'','#next');
      const replies=await Promise.all([first,second]);
      onMessage.removeListener(listener);
      const cycle={};
      cycle.self=cycle;
      const bad=(m,s,reply)=>{if(m.channel==='invalid-reply')reply(cycle);};
      onMessage.addListener(bad);
      const rejected=await Promise.all([cycle,{channel:'invalid-reply'}].map(m=>
        sendMessage(m).then(()=>false,e=>e instanceof TypeError)));
      onMessage.removeListener(bad);
      return {url,replies,rejected};
    })()`});
    assert(!snapshot.exceptionDetails,snapshot.exceptionDetails?.exception?.description);
    const {url,replies,rejected}=snapshot.result.value;
    assert.deepEqual(rejected,[true,true],'serialization errors must settle both call and reply');
    assert.deepEqual(replies,[[1,url],[2,url]],'each queued call must keep its own payload and sender');
    const storage=await session.send('Runtime.evaluate',{contextId,returnByValue:true,expression:`(()=>{
      const event=chrome.storage.onChanged;
      const seen=[],all=[];
      let copies=0;
      // The unrelated bulk value is observable only if a receiver actually copies it.
      const bulk={toJSON(){copies++;return 'large';}};
      const one=c=>{seen.push(Object.keys(c).sort());c.settings.newValue.lang='changed';event.removeListener(two);};
      const two=(c,area)=>seen.push([area,c.settings.newValue.lang]);
      const ordinary=c=>all.push(Object.keys(c).sort());
      event.addKeyListener(['settings','removed'],one);
      event.addKeyListener(['settings'],two);
      for(let i=0;i<20;i++)__btEvent('storage',{bulk:{newValue:bulk}});
      const skipped=copies;
      event.addListener(ordinary);
      const changes={settings:{newValue:{lang:'en'}},bulk:{newValue:bulk},removed:{oldValue:1}};
      const ok=__btEvent('storage',changes);
      for(const fn of [one,two,ordinary]) event.removeListener(fn);
      event.addListener(one);
      __btEvent('storage',{settings:changes.settings,extra:{newValue:1}});
      event.removeListener(one);
      return {ok,skipped,copies,seen,all,lang:changes.settings.newValue.lang};
    })()`});
    assert.deepEqual(storage.result.value,{ok:true,skipped:0,copies:1,lang:'en',
      seen:[['removed','settings'],['local','en'],['extra','settings']],all:[['bulk','removed','settings']]},
      'select keys before cloning without sharing mutable data or changing normal subscriptions');
    if(desktop){
      const evaluate=async expression=>{
        const r=await session.send('Runtime.evaluate',{contextId,returnByValue:true,awaitPromise:true,expression});
        assert(!r.exceptionDetails,'desktop observer lifecycle');
        return r.result.value;
      };
      // Keep one target alive while previous conversations lose their last
      // owner. Its observer must still work until the desktop guard stops.
      await evaluate(`(()=>{
        globalThis.__probeCalls=0;
        new MutationObserver(()=>__probeCalls++).observe(document.body,{attributes:true,attributeFilter:['data-lifetime']});
        globalThis.__oldEditors=Array.from({length:40},()=>{
          const el=document.createElement('footer');
          document.body.append(el);
          const observer=new MutationObserver(()=>el.isConnected);
          observer.observe(el,{subtree:true,childList:true});
          el.remove();
          return new WeakRef(el);
        });
      })()`);
      await session.send('HeapProfiler.collectGarbage');
      const retained=await evaluate('__oldEditors.filter(ref=>ref.deref()).length');
      console.log('::notice::desktop retained footers='+retained);
      await evaluate('document.body.dataset.lifetime="active"');
      assert.equal(await evaluate('__probeCalls'),1);
      await evaluate('__sdGate.stop();document.body.dataset.lifetime="closed"');
      assert.equal(await evaluate('__probeCalls'),1,'live observation must stop with the desktop guard');
      assert.equal(retained,0,'observer registry must not pin discarded desktop editors');
    }
  }finally{
    await page.close();
    fs.unlinkSync(html);
    fs.rmdirSync(dir);
  }
}
(async()=>{
  const browser=await chromium.launch();
  try{await probe(browser,process.argv.includes('--desktop'));}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
