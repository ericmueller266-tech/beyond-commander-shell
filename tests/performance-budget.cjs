'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {compare,measurements} = require('./e2e/performance-pairs.cjs');
function sample(change=()=>{}) {
  const lines=[JSON.stringify({inject:'baseline',day:'2026-12-29'})];
  for(const pages of [1,5,10,20,25,30,50]){
    const fill=Array(pages).fill(90),send=Array(pages).fill(200);
    const raw={pages,fill,send,switch:Array(5*pages).fill(3),scrollFrame:fill.map(()=>[16])};
    const row={pages,actionsMs:1200,readyMs:300,fillMs:90,sendMs:200,fillP95Ms:90,sendP95Ms:200,
      heapMiB:200,retainedMiB:140,rssMiB:8100,anonymousMiB:750,longTasks:2,
      cpuMs:35000,nodes:85000,hiddenControls:0,
      latency:{fill:{n:pages,p95:90},send:{n:pages,p95:200,over500:0},
        switch:{n:pages*5,p95:3},scrollFrame:{n:pages,p95:16}}};
    change(row,raw);
    lines.push('SAMPLES '+JSON.stringify(raw),'LOAD '+JSON.stringify(row));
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
  assert.throws(()=>gate(trials().slice(1)));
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
    'retainedMiB','heapMiB','rssMiB','anonymousMiB','actionsMs','switchP95Ms','scrollP95Ms','readyMs',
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
