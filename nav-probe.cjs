const fs=require('node:fs');
const source=fs.readFileSync('baseline/tests/e2e/host-loading.cjs','utf8');
const start=source.indexOf("  assert.equal(await page.locator('#btnHealth').count(), 0);",source.indexOf('the final selected tab must be visible after a rapid switch'));
if(start<0)throw Error('Fixture changed');
async function probe(page,UI) {
  const result=await page.evaluate(()=>{
    const box=document.getElementById('navTabs');
    const tabs=Array.from({length:20},(_,i)=>({id:'page'+i,title:'Tab '+i,url:'https://example.test/'+i}));
    const change=i=>__ls.navbar({tabId:2,supported:true,active:'page'+i%20,tabs:structuredClone(tabs)});
    let epoch=4;
    const swap=i=>__ls.selection({activeId:1+i%2,shownId:1+i%2,layoutEpoch:++epoch,navMode:true});
    function run(handler,n){
      const observer=new MutationObserver(()=>{});
      observer.observe(box,{childList:true});
      let elapsed=0;
      for(let i=0;i<n;i++){
        const t=performance.now();
        handler(i);
        const selected=box.querySelector('.nav-tab.active');
        if(!selected||selected.getBoundingClientRect().width<=0)throw Error('No active tab');
        elapsed+=performance.now()-t;
        if(box.children.length!==20||selected.ariaSelected!=='true')throw Error('Invalid strip');
      }
      const changes=observer.takeRecords().length;
      observer.disconnect();
      return [Number(elapsed.toFixed(2)),changes];
    }
    run(change,20);run(swap,20);
    const samples=[];
    for(let i=0;i<5;i++)samples.push({tabs:run(change,100),windows:run(swap,100)});
    return samples;
  });
  console.log('NAV_SAMPLES',UI.includes('/baseline/')?'831':'pr',JSON.stringify(result));
}
fs.writeFileSync('compare-nav.cjs',source.slice(0,start)+'  await ('+probe.toString()+')(page,UI);\n'+source.slice(start));
