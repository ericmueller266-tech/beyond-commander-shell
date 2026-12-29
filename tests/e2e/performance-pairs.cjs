'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {run,checkResult} = require('./stability-run.cjs');

const order = ['AB','BA','BA','AB'];
const sizes = [1,5,10,20,25,30,50];
const median = xs => {
  const sorted = xs.slice().sort((a,b)=>a-b);
  return (sorted[1]+sorted[2])/2;
};

// Compare paired measurements, not absolute speeds from different runners.
// Small floors account for timer granularity and near-zero event counts.
const limits = {
  fillP95Ms:[1.15,5], sendP95Ms:[1.12,10], sendMs:[1.10,8],
  actionsMs:[1.12,100], readyMs:[1.15,200], longTasks:[1.25,4], cpuMs:[1.15,100],
  nodes:[1.03,100], hiddenControls:[1,0],
  retainedMiB:[1.03,2], heapMiB:[1.05,4], rssMiB:[1.025,16], anonymousMiB:[1.04,10],
  switchP95Ms:[1.25,2], scrollP95Ms:[1.20,4], over500:[1,0]
};

function measurements(log,inject){
  checkResult('--load-full',log);
  const lines = log.trim().split(/\r?\n/);
  const info = JSON.parse(lines[0]);
  assert.equal(info.inject,inject);
  assert.equal(lines.at(-1),'PASS load '+info.day);
  const select = prefix => lines.filter(l=>l.startsWith(prefix)).map(l=>JSON.parse(l.slice(prefix.length)));
  const raw = select('SAMPLES '), rows = select('LOAD ');
  assert.deepEqual(raw.map(x=>x.pages),sizes);
  return rows.map((row,i)=>{
    const sample=raw[i];
    const frames=sample.scrollFrame.flat();
    assert.equal(sample.scrollFrame.length,row.pages);
    for(const [k,xs,n] of [['fill',sample.fill,row.pages],['send',sample.send,row.pages],
                            ['switch',sample.switch,5*row.pages],['scrollFrame',frames,frames.length]]){
      // A one-page run can finish before Chromium paints a second scroll frame.
      if(k==='scrollFrame' && n===0 && row.pages<30) continue;
      assert(n>0 && xs.length===n && xs.every(v=>Number.isFinite(v)&&v>=0),k+' missing samples');
      const summary=row.latency[k];
      assert.equal(summary.n,n);
      const sorted=xs.slice().sort((a,b)=>a-b);
      assert(Math.abs(sorted[Math.ceil(.95*n)-1]-summary.p95)<.011,k+' p95 differs from samples');
    }
    assert.equal(row.fillP95Ms,row.latency.fill.p95);
    assert.equal(row.sendP95Ms,row.latency.send.p95);
    assert(Math.abs(sample.send.reduce((total,v)=>total+v,0)/row.pages-row.sendMs)<.011,
      'mean send time differs from samples');
    const over500=sample.send.filter(v=>v>500).length;
    assert.equal(row.latency.send.over500,over500);
    return {...row,over500,switchP95Ms:row.latency.switch.p95,scrollP95Ms:row.latency.scrollFrame?.p95};
  });
}

function compare(pairs, report=console.log){
  assert.deepEqual(pairs.map(p=>p.order),order);
  for(const {A,B} of pairs)for(const rows of [A,B]){
    assert.deepEqual(rows.map(r=>r.pages),sizes);
    for(const row of rows)for(const metric of Object.keys(limits)){
      if(metric==='scrollP95Ms' && row.pages<30 && row[metric]==null)continue;
      const value=row[metric];
      assert(Number.isFinite(value) && value>=0,metric+' missing at '+row.pages);
      if(metric.endsWith('MiB') || ['sendP95Ms','cpuMs','nodes'].includes(metric))assert(value>0,metric+' is zero');
    }
  }
  const errors=[];
  for(const pages of [30,50]){
    const index=sizes.indexOf(pages);
    const a=pairs.map(p=>p.A[index]), b=pairs.map(p=>p.B[index]);
    for(const [key,[ratio,floor]] of Object.entries(limits)){
      const delta=b.map((r,i)=>r[key]-ratio*a[i][key]-floor);
      const line=pages+' '+key+' '+median(a.map(r=>r[key])).toFixed(2)+' -> '+median(b.map(r=>r[key])).toFixed(2);
      report(line);
      if(median(delta)>0)errors.push(line);
    }
    // Don't average away a severe, one-order-only stall such as the 779 trace.
    b.forEach((r,i)=>{
      if(r.sendP95Ms>500)errors.push(pages+' pages, pair '+(i+1)+': send P95 exceeds 500 ms');
      if(r.over500>=a[i].over500+2 && r.sendP95Ms>1.4*a[i].sendP95Ms+40)
        errors.push(pages+' pages, pair '+(i+1)+': repeated send stalls');
    });
  }
  assert.equal(errors.length,0,'Performance regression\n'+errors.join('\n'));
}

if(require.main===module){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  const day=new Date().toISOString().slice(0,10);
  const path='payload/resources/app/patch/inject';
  const pairs=[];
  const evidence=fs.mkdtempSync('stability-results-')+'/pairs.json';
  for(const sequence of order){
    const entry={order:sequence};
    for(const role of sequence){
      const log=run('load',day,role==='A'?'comparison/'+path:null);
      const inject=role==='A'?'comparison/'+path:path;
      entry[role]=measurements(fs.readFileSync(log,'utf8'),inject);
      entry[role+'Log']=log;
    }
    pairs.push(entry);
    fs.writeFileSync(evidence,JSON.stringify({base:process.env.BASE_SHA,head:process.env.GITHUB_SHA,pairs},null,2));
  }
  compare(pairs);
  console.log('PASS paired performance budget');
}
module.exports={compare,measurements};
