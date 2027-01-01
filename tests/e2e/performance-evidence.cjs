'use strict';
const assert=require('node:assert/strict');
const standardSizes=[1,5,10,20,25,30,50];
const precise=(value,expected,name)=>{
  assert(Number.isFinite(value)&&Math.abs(value-expected)<.011,name+' differs from samples');
};
// The load driver creates a fresh isolated context for every tab. Once a
// cohort closes, neither a context nor a CDP page target may survive it.
// Remaining browser/GPU memory is measured separately, without a forced GC.
function verifyRelease(info,pages){
  assert.deepEqual(info,{pages,closed:pages,contexts:0,targets:0},'incomplete page release');
}
const auditSizes=Object.freeze([1,5,10,20,25,30,40,50,60]);
function verifyLoad(lines,extended=false){
  const sizes=extended?auditSizes:standardSizes;
  const events=lines.filter(l=>l.startsWith('SAMPLES ')||l.startsWith('LOAD '));
  assert.equal(events.length,2*sizes.length,'missing samples or duplicate load');
  const releases=lines.filter(l=>l.startsWith('RELEASE '));
  assert.equal(releases.length,sizes.length,'missing release samples');
  return sizes.map((pages,i)=>{
    verifyRelease(JSON.parse(releases[i].slice(8)),pages);
    assert(events[i*2].startsWith('SAMPLES ')&&events[i*2+1].startsWith('LOAD '),'sample order');
    const sample=JSON.parse(events[i*2].slice(8)), row=JSON.parse(events[i*2+1].slice(5));
    assert.equal(sample.pages,pages);
    assert.equal(row.pages,pages);
    assert.equal(sample.scrollFrame.length,pages);
    assert.equal(sample.scrollStart?.length,pages,'missing scroll baseline');
    for(const [tab,start] of sample.scrollStart.entries()){
      assert(Number.isFinite(start?.top) && start.top>0 && Number.isInteger(start.frames) &&
        start.frames>0 && start.frames<=sample.scrollFrame[tab].length,'inactive scroll before input');
    }
    const frames=sample.scrollFrame.flat();
    for(const [key,xs,n] of [['fill',sample.fill,pages],['send',sample.send,pages],
      ['switch',sample.switch,5*pages],['scrollFrame',frames,frames.length]]){
      assert(n>0&&xs.length===n&&xs.every(v=>Number.isFinite(v)&&v>=0),key+' missing samples');
      const sorted=xs.slice().sort((a,b)=>a-b),summary=row.latency[key];
      assert.equal(summary.n,n);
      precise(summary.p95,sorted[Math.ceil(n*.95)-1],key+' p95');
      precise(summary.max,sorted[n-1],key+' max');
      precise(summary.mean,xs.reduce((a,b)=>a+b,0)/n,key+' mean');
      precise(summary.median,(sorted[(n-1)>>1]+sorted[n>>1])/2,key+' median');
      assert.equal(summary.over500,xs.filter(x=>x>500).length);
    }
    assert.equal(row.fillP95Ms,row.latency.fill.p95);
    assert.equal(row.sendP95Ms,row.latency.send.p95);
    precise(row.sendMs,sample.send.reduce((a,b)=>a+b,0)/pages,'mean send time');
    assert.equal(row.fillMs,Math.round(sample.fill.reduce((a,b)=>a+b,0)/pages));
    assert.equal(row.maxFillMs,Math.round(Math.max(...sample.fill)));
    assert.equal(sample.fillSteps.length,pages);
    for(const [k,step] of sample.fillSteps.entries()){
      const parts=['ready','click','select','insert','read'].map(name=>step[name]);
      assert(parts.every(v=>Number.isFinite(v)&&v>=0),'missing input stage');
      precise(parts.reduce((a,b)=>a+b,0),sample.fill[k],'input stages');
    }
    // Input follows the traversal stride. Send timestamps are sampled in tab order.
    assert.equal(sample.routes.length,pages);
    const stride=pages%3?3:pages%5?5:7;
    const byRoute={};
    for(let k=0;k<pages;k++){
      const route=sample.routes[k];
      assert(typeof route==='string' && route.length>0);
      assert.equal(sample.fillSteps[k].route,sample.routes[(k*stride)%pages],'mismatched route');
      (byRoute[route]??=[]).push(sample.send[k]);
    }
    if(pages>=30)assert.equal(Object.keys(byRoute).length,12);
    for(const key of ['longTasks','nodes','hiddenControls','heapMiB','retainedMiB','listeners','layouts','taskMs']){
      const xs=sample.renderers[key.replace('MiB','Bytes').replace('taskMs','taskSeconds')];
      assert(xs.length===pages&&xs.every(v=>Number.isFinite(v)&&v>=0),'missing renderer samples');
      const total=xs.reduce((s,x)=>s+x,0);
      assert.equal(row[key],key.endsWith('MiB')?Math.round(total/1048576):key==='taskMs'?Math.round(total*1000):total,key+' raw mismatch');
    }
    assert.equal(sample.stalls?.length,pages,'missing stall timeline');
    for(const [k,tasks] of sample.stalls.entries()){
      assert(Array.isArray(tasks)&&tasks.length===sample.renderers.longTasks[k],'stall count mismatch');
      for(const {startTime,duration,stage} of tasks){
        assert(Number.isFinite(startTime)&&startTime>=0&&Number.isFinite(duration)&&duration>0,'invalid stall time');
        assert(['load','scroll','click','enter','key','input','submit'].includes(stage),'unknown interaction');
      }
    }
    for(const key of ['rssMiB','anonymousMiB','privateMiB','cpuMs','processes']){
      if(key.endsWith('MiB')){
        if(process.platform!=='linux'&&row[key]==null)continue;
      }
      assert(row[key]>0 && Number.isFinite(row[key]),key+' missing');
      assert.equal(sample.resources[key],row[key],key+' differs from raw counters');
    }
    return {...row,byRoute,over500:row.latency.send.over500,
      switchP95Ms:row.latency.switch.p95,scrollP95Ms:row.latency.scrollFrame?.p95};
  });
}
// Runs in the fixture. Check every earlier event at both checkpoints, but
// return only a scalar. Copying an ever-growing list through Playwright twice
// per round made the measuring tool allocate quadratically inside the renderer.
function checkSoakPage({count,prefix,before},events=globalThis.sent,body=globalThis.draft){
  if(before && body!=='')throw Error('native draft changed before approval');
  if(!Array.isArray(events) || events.length!==count)throw Error('unexpected number of submissions');
  for(let i=0;i<count;i++){
    const event=events[i];
    if(!Array.isArray(event) || event.length!==2 || event[0]!=='click' || event[1]!==prefix+' '+i)
      throw Error('unexpected submission at index '+i);
  }
  return events.length;
}
function assessSoak(lines, rounds){
  const failures=[];
  const expected=[];
  for(let i=1;i<=rounds;i++)if(i===1||i===rounds||i%50===0)expected.push(i);
  const samples=lines.filter(l=>l.startsWith('RESOURCES ')).map(l=>{
    const [,index,json]=/^RESOURCES (\d+) (.+)$/.exec(l);
    return {index:Number(index),values:JSON.parse(json)};
  });
  assert.deepEqual(samples.map(s=>s.index),expected,'missing soak resource sample');
  for(const {values} of samples){
    for(const key of ['heapMiB','nodes','listeners','processes','cpuMs',
      ...(process.platform==='linux'?['rssMiB','anonymousMiB','privateMiB']:[])]){
      assert(Number.isFinite(values[key])&&values[key]>0,'invalid soak '+key);
    }
  }
  // In the reference 834-round soak, anonymous RSS rose by 38 MiB from
  // round 450 to 834. Ignore warm-up and require persistent late growth.
  if(rounds>=800 && process.platform==='linux'){
    // Private file mappings can grow while anonymous RSS is steady.
    for(const kind of ['anonymous','private']){
      const tail=samples.filter(s=>s.index>rounds/2).map(s=>s.values[kind+'MiB']);
      const rises=tail.slice(1).filter((v,i)=>v>tail[i]).length;
      if(tail.at(-1)-tail[0]>Math.max(100,tail[0]*.10) && rises>=(tail.length-1)*.75)
        failures.push('sustained late '+kind+' memory growth');
      if(kind==='private' && (tail.at(-1)-tail[0])*10>tail[0])
        failures.push('late private memory growth exceeds 10%');
    }
  }
  return {samples,failures};
}
function verifySoak(lines,rounds){
  const result=assessSoak(lines,rounds);
  assert.equal(result.failures.length,0,result.failures.join(', '));
  return result;
}
// This paired audit replays the known failing release, in both orders. Only
// that exact reference may report growth failures without failing the pair.
function verify874Pair(base,A,B){
  assert.equal(base,'a89c789bd6f6fcd4b82c2ab46335fbd0b1dc5110');
  assert.equal(B.failures.length,0,B.failures.join(', '));
  assert(B.growth<=10,'candidate exceeds 10% late private growth');
  assert(B.growth<A.growth,'candidate must reduce late private growth');
  assert(B.increase<A.increase,'candidate must save actual MiB, not inflate the warmup');
}
function verifyBuilds(base,head,git){
  for(const rev of [base,head])assert.match(rev,/^[a-f0-9]{40}$/);
  assert.notEqual(base,head,'identical comparison commits');
  assert.equal(git('comparison'),base,'comparison checkout mismatch');
  assert.equal(git('.'),head,'candidate checkout mismatch');
}
module.exports={verifyLoad,assessSoak,verify874Pair,verifySoak,verifyBuilds,verifyRelease,checkSoakPage,auditSizes};
