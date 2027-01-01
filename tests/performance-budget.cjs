'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {compare,measurements} = require('./e2e/performance-pairs.cjs');
const {checkSoakPage}=require('./e2e/performance-evidence.cjs');
test('soak probes recheck every submission and the native draft before each approval',()=>{
  const prefix='Approved 2 😊';
  const input={count:834,prefix,before:true};
  const rows=Array.from({length:input.count},(_,i)=>['click',prefix+' '+i]);
  assert.equal(checkSoakPage({...input,count:0},[],''),0);
  assert.equal(checkSoakPage(input,rows,''),834);
  assert.throws(()=>checkSoakPage(input,rows,'未确认'),/draft/);
  for(const before of [true,false]){
    const probe=events=>checkSoakPage({...input,before},events,'');
    assert.throws(()=>probe(rows.slice(1)),/number/);
    assert.throws(()=>probe([...rows,rows.at(-1)]),/number/);
    for(const index of [0,416,833]){
      for(const replacement of [rows[(index+1)%834],['keydown',rows[index][1]],
        ['click','中文'],['click','Approved 3 😊 '+index],[...rows[index],'extra'],null]){
        const events=rows.slice();
        events[index]=replacement;
        assert.throws(()=>probe(events),new RegExp('index '+index+'$'));
      }
    }
  }
});
function sample(change=()=>{}) {
  const lines=[JSON.stringify({inject:'baseline',day:'2026-12-29',level:'load',options:['--load-full']})];
  for(const pages of [1,5,10,20,25,30,50]){
    const fill=Array(pages).fill(90),send=Array(pages).fill(200);
    const routes=fill.map((_,i)=>'route'+(i%12));
    const raw={pages,routes,fill,send,switch:Array(5*pages).fill(3),scrollFrame:fill.map(()=>[16]),
      scrollStart:fill.map(()=>({top:17,frames:1})),
      fillSteps:fill.map((_,i)=>({route:routes[(i*(pages%3?3:7))%pages],ready:10,click:10,select:20,insert:40,read:10})),
      resources:{processes:pages+4,rssMiB:8100,anonymousMiB:750,privateMiB:700,cpuMs:35000}};
    const row={pages,actionsMs:1200,readyMs:300,fillMs:90,sendMs:200,fillP95Ms:90,sendP95Ms:200,
      heapMiB:200,retainedMiB:140,rssMiB:8100,anonymousMiB:750,privateMiB:700,longTasks:2,
      cpuMs:35000,nodes:85000,hiddenControls:0,
      latency:{fill:{n:pages,p95:90},send:{n:pages,p95:200,over500:0},
        switch:{n:pages*5,p95:3},scrollFrame:{n:pages,p95:16}}};
    row.processes=pages+4;
    row.maxFillMs=90;
    row.fillMs=90;
    for(const summary of Object.values(row.latency))
      Object.assign(summary,{mean:summary.p95,median:summary.p95,max:summary.p95,over500:0});
    Object.assign(row,{listeners:250,layouts:60,taskMs:420});
    raw.renderers={};
    raw.stalls=fill.map(()=>[]);
    raw.stalls[0]=[{startTime:60,duration:55,stage:'input'},{startTime:140,duration:70,stage:'submit'}];
    for(const key of ['longTasks','nodes','hiddenControls','heapMiB','retainedMiB','listeners','layouts','taskMs']){
      const unit=key.replace('MiB','Bytes').replace('taskMs','taskSeconds');
      raw.renderers[unit]=Array(pages).fill(0);
      raw.renderers[unit][0]=row[key]*(key.endsWith('MiB')?1048576:key==='taskMs'?0.001:1);
    }
    change(row,raw);
    lines.push('SAMPLES '+JSON.stringify(raw),'LOAD '+JSON.stringify(row),
      'RELEASE '+JSON.stringify({pages,closed:pages,contexts:0,targets:0}));
  }
  lines.push('PASS load 2026-12-29');
  return measurements(lines.join('\n'),'baseline');
}
const trials=()=>['AB','BA','BA','AB'].map(order=>({order,A:sample(),B:sample()}));
const gate=pairs=>compare(pairs,()=>{});

test('requires matched complete logs and validates raw latency samples',()=>{
  gate(trials());
  assert.throws(()=>sample((row,raw)=>raw.send.pop()),/missing samples/);
  assert.throws(()=>sample((row,raw)=>raw.fill.fill(150)),/differs from samples/);
  assert.throws(()=>sample(row=>row.sendMs=1),/mean send time/);
  const pairs=trials();
  delete pairs[1].B.at(-1).anonymousMiB;
  assert.throws(()=>gate(pairs),/anonymousMiB missing/);
  const incomplete=trials();
  delete incomplete[0].B.at(-2).privateMiB;
  assert.throws(()=>gate(incomplete),/privateMiB missing/);
  assert.throws(()=>gate(trials().slice(1)));
});
test('rejects forged peaks, invalid input phases and substituted process counters',()=>{
  assert.throws(()=>sample(row=>row.latency.send.max=1),/max differs/);
  assert.throws(()=>sample((_,raw)=>raw.fillSteps[0].insert=0),/input stages/);
  assert.throws(()=>sample(row=>row.rssMiB--),/raw counters/);
  assert.throws(()=>sample((_,raw)=>raw.resources.privateMiB++),/privateMiB differs from raw counters/);
  assert.throws(()=>sample(row=>row.fillMs*=row.pages),/strictly equal/);
  assert.throws(()=>sample((_,raw)=>raw.routes[0]='other'),/mismatched route/);
  const {verifyBuilds}=require('./e2e/performance-evidence.cjs');
  const a='a'.repeat(40), b='b'.repeat(40);
  verifyBuilds(a,b,d=>d==='.'?b:a);
  assert.throws(()=>verifyBuilds(a,a,()=>a),/identical/);
  assert.throws(()=>verifyBuilds(a,b,()=>b),/checkout mismatch/);
});

test('detects retained contexts, page targets and incomplete renderer measurements',()=>{
  const {verifyRelease}=require('./e2e/performance-evidence.cjs');
  const good={pages:50,closed:50,contexts:0,targets:0};
  verifyRelease(good,50);
  for(const key of ['closed','contexts','targets'])assert.throws(()=>verifyRelease({...good,[key]:1},50),/incomplete page release/);
  assert.throws(()=>sample(row=>row.longTasks=0),/raw mismatch/);
  assert.throws(()=>sample((_,raw)=>raw.stalls.pop()),/missing stall timeline/);
  assert.throws(()=>sample((_,raw)=>raw.stalls[0].pop()),/stall count mismatch/);
  assert.throws(()=>sample((_,raw)=>raw.stalls[0][0].duration=-1),/invalid stall time/);
  assert.throws(()=>sample((_,raw)=>raw.stalls[0][0].stage='unknown'),/unknown interaction/);
  assert.throws(()=>sample((_,raw)=>raw.renderers.nodes.pop()),/renderer samples/);
  assert.throws(()=>sample((_,raw)=>raw.scrollStart.pop()),/missing scroll baseline/);
  for(const start of [{top:0,frames:1},{top:17,frames:0},{top:17,frames:2}])
    assert.throws(()=>sample((_,raw)=>raw.scrollStart[0]=start),/inactive scroll before input/);
  assert.throws(()=>sample(row=>row.retainedMiB--),/raw mismatch/);
});

test('detects recurring isolated slow sends and persistent route degradation',()=>{
  const pairs=trials();
  pairs[0].B.at(-1).over500=1;
  pairs[0].A.at(-1).over500=0;
  pairs[1].A.at(-1).over500=2;
  gate(pairs);
  pairs[2].B.at(-1).over500=1;
  assert.throws(()=>gate(pairs),/recurring tail/);
  const single=trials();
  for(const pair of single)pair.B.at(-1).byRoute.route0.fill(350);
  assert.throws(()=>gate(single),/sustained route/);
  single[0].B.at(-1).byRoute.route0.fill(200);
  gate(single);
});

test('rejects the one-order send stalls observed on the 779 candidate',()=>{
  const pairs=trials();
  pairs[0].A.at(-1).sendP95Ms=292.7;
  Object.assign(pairs[0].B.at(-1),{sendP95Ms:486.2,over500:2});
  assert.throws(()=>gate(pairs),/repeated send stalls/);
  pairs[0].A.at(-1).sendP95Ms=pairs[0].B.at(-1).sendP95Ms=505;
  assert.throws(()=>gate(pairs),/exceeds 500 ms/);
});
test('rejects sustained load and memory regressions at both high loads',()=>{
  for(const index of [-2,-1])for(const metric of ['fillP95Ms','sendP95Ms','sendMs','longTasks',
    'retainedMiB','heapMiB','rssMiB','anonymousMiB','privateMiB','actionsMs','switchP95Ms','scrollP95Ms','readyMs',
    'cpuMs','nodes','hiddenControls']){
    const pairs=trials();
    // A single noisy pair is tolerated only below the independent hard limit.
    if(metric==='sendP95Ms'){
      pairs[0].B.at(index)[metric]+=100;
      gate(pairs);
      pairs[0].B.at(index)[metric]+=9900;
      assert.throws(()=>gate(pairs),/send P95 exceeds 500 ms/);
    }else{
      pairs[0].B.at(index)[metric]+=10000;
      gate(pairs);
    }
    for(const p of pairs.slice(1))p.B.at(index)[metric]+=10000;
    assert.throws(()=>gate(pairs),new RegExp(metric));
  }
});

test('paired runs must exercise the same routes with the same sample counts',()=>{
  for(const i of [0,1,2,3]){
    const pairs=trials();
    const cohort=pairs[i].B.at(-1).byRoute;
    cohort.route1.push(cohort.route0.pop());
    assert.throws(()=>gate(pairs),/route coverage/);
  }
});
