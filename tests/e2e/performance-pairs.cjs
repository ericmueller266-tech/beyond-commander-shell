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
  retainedMiB:[1.03,2], heapMiB:[1.05,4], rssMiB:[1.025,16], anonymousMiB:[1.04,10], privateMiB:[1.04,10],
  switchP95Ms:[1.25,2], scrollP95Ms:[1.20,4], over500:[1,0]
};

function measurements(log,inject){
  const result=checkResult('--load-full',log);
  const lines = log.trim().split(/\r?\n/);
  const info = JSON.parse(lines[0]);
  assert.equal(info.inject,inject);
  assert.equal(info.level,'load');
  assert.deepEqual(info.options,['--load-full']);
  assert.match(info.day,/^\d{4}-\d\d-\d\d$/);
  assert.equal(lines.at(-1),'PASS load '+info.day);
  return result;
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
  // A changed route mix can make both the overall and per-site comparisons
  // look faster even when the slowest site's samples were simply omitted.
  const coverage=row=>Object.fromEntries(Object.entries(row.byRoute).map(([route,xs])=>[route,xs.length]));
  const reference=pairs[0].A.map(coverage);
  for(const {A,B} of pairs)for(const rows of [A,B])
    assert.deepEqual(rows.map(coverage),reference,'route coverage differs between runs');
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
    // Trace every outlier. Two separate pairs with new stalls must not be
    // hidden by a fast pair or by the other routes' aggregate P95.
    const stalled=b.filter((r,i)=>r.over500>a[i].over500);
    if(stalled.length>=2)errors.push(pages+' pages: recurring tail over 500 ms');
    const mean=values=>values.reduce((s,v)=>s+v,0)/values.length;
    for(const route of Object.keys(a[0].byRoute)){
      const baseline=a.map(r=>mean(r.byRoute[route]));
      const candidate=b.map(r=>mean(r.byRoute[route]));
      // Require a large excess on every run, in both orders. This is
      // independent of the tighter aggregate ratios above.
      if(candidate.every((v,i)=>v>baseline[i]*1.25+40))
        errors.push(pages+' pages: sustained route regression '+route);
    }
    // Don't average away a severe, one-order-only stall such as the 779 trace.
    b.forEach((r,i)=>{
      if(r.over500)report(pages+' pages, pair '+(i+1)+' long sends: '+JSON.stringify(
        Object.entries(r.byRoute).map(([name,xs])=>[name,xs.filter(v=>v>500)]).filter(([,xs])=>xs.length)));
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
  const git=dir=>require('node:child_process').execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  require('./performance-evidence.cjs').verifyBuilds(process.env.BASE_SHA,process.env.GITHUB_SHA,git);
  assert.notEqual(fs.realpathSync('comparison/'+path),fs.realpathSync(path));
  const os=require('node:os');
  const resources=()=>({load:os.loadavg(),available:os.freemem(),total:os.totalmem(),
    cpus:os.cpus().length,node:process.version,playwright:require('playwright/package.json').version,
    image:process.env.ImageVersion,at:Date.now()});
  const pairs=[];
  const evidence=fs.mkdtempSync('stability-results-')+'/pairs.json';
  for(const sequence of order){
    const entry={order:sequence};
    for(const role of sequence){
      entry[role+'Start']=resources();
      const log=run('load',day,role==='A'?'comparison/'+path:null);
      entry[role+'End']=resources();
      const inject=role==='A'?'comparison/'+path:path;
      entry[role]=measurements(fs.readFileSync(log,'utf8'),inject);
      entry[role+'Log']=log;
    }
    pairs.push(entry);
    fs.writeFileSync(evidence,JSON.stringify({base:process.env.BASE_SHA,head:process.env.GITHUB_SHA,pairs},null,2));
  }
  // Keep the measurements visible even if a failed assertion exits before
  // the runner drains the asynchronous console pipe.
  compare(pairs,line=>fs.writeSync(1,line+'\n'));
  console.log('PASS paired performance budget');
}
module.exports={compare,measurements};
