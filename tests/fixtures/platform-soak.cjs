'use strict';
// Supplement the fixed 12-route comparison. Keep the editor and event history
// alive for the whole run and never request GC during memory sampling.
const assert=require('node:assert/strict');
const fs=require('node:fs');
module.exports=async function platformSoak(page,session,ui,platform,inspect,reset,heartbeat){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.platform,'linux');
  const rounds=834, events=[],samples=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const browser=await page.context().browser().newBrowserCDPSession();
  await session.send('Performance.enable');
  try{
    for(let i=1;i<=rounds;i++){
      if(heartbeat)await heartbeat();
      await ui.fill('field','测试消息 '+i);
      await page.keyboard.press('Enter');
      await ui.until(s=>s.field.value==='Hello' && !s.field.busy && s.field.visible);
      const before=await page.evaluate(inspect);
      assert.equal(before.count,i-1,platform+' before confirmation '+i);
      assert.equal(before.draft,'',platform+' native draft before confirmation '+i);
      const out='Approved '+i+' 😊';
      await ui.fill('field',out);
      if(i%2)await ui.click('send');
      else await page.keyboard.press('Enter');
      await ui.until(s=>s.field.value===''&&!s.field.busy);
      const after=await page.evaluate(inspect);
      assert.equal(after.count,i,platform+' after confirmation '+i);
      assert.equal(after.last,out,platform+' approved text '+i);
      events.push(out);
      if(reset)await page.evaluate(reset);
      assert.deepEqual(errors,[]);
      if(i===1||i%50===0||i===rounds){
        const {processInfo}=await browser.send('SystemInfo.getProcessInfo');
        let privateKiB=0;
        for(const {id} of processInfo){
          const mem=fs.readFileSync('/proc/'+Number(id)+'/smaps_rollup','utf8');
          for(const key of ['Private_Clean','Private_Dirty'])
            privateKiB+=Number(new RegExp('^'+key+':\\s+(\\d+) kB$','m').exec(mem)[1]);
        }
        const {metrics}=await session.send('Performance.getMetrics');
        const stat=Object.fromEntries(metrics.map(m=>[m.name,m.value]));
        samples.push({i,privateKiB,heap:stat.JSHeapUsedSize,nodes:stat.Nodes,listeners:stat.JSEventListeners});
        console.log('RESOURCE',platform,JSON.stringify(samples.at(-1)));
      }
    }
    assert.deepEqual(await page.evaluate(()=>window.soakEvents??window.sent),events);
    const tail=samples.filter(x=>x.i>rounds/2);
    const growth=(tail.at(-1).privateKiB/tail[0].privateKiB-1)*100;
    console.log('PLATFORM',platform,events.length,'private growth %',growth.toFixed(2));
    assert(growth<=10,platform+' late private memory growth '+growth);
  }finally{await browser.detach();}
};
