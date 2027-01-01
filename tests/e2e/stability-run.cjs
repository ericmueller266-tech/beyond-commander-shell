'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');
const {verifyLoad,verifySoak,verifyRelease,assessSoak} = require('./performance-evidence.cjs');

const levels = {
  load:    {load:true},
  smoke:   {seeds:1,   rounds:2},
  nightly: {seeds:15,  rounds:60},
  weekly:  {seeds:100, rounds:834, load:true}
};

function plan(level, day) {
  assert(Object.hasOwn(levels, level), 'Choose smoke, nightly, weekly or load');
  assert(/^\d{4}-\d\d-\d\d$/.test(day) && new Date(day).toISOString().startsWith(day), 'Expected a UTC date');
  const {seeds, rounds, load} = levels[level];
  if (level==='load') return ['--load-full'];
  const first = Math.floor(Date.parse(day)/86400000)*128;
  return ['--fixed', ...Array.from({length:seeds},(_,i)=>'--seed='+((first+i)>>>0)),
    '--soak='+rounds,...(load ? ['--load-full'] : [])];
}

// A zero exit without the final assertions could mean that the event loop drained early.
function checkResult(option, output) {
  const lines = output.split(/\r?\n/);
  if (option==='--load-full') {
    const loads=lines.filter(l=>l.startsWith('LOAD ')).map(l=>JSON.parse(l.slice(5)));
    assert.deepEqual(loads.map(l=>l.pages),[1,5,10,20,25,30,50]);
    for(const row of loads) for(const metric of ['actionsMs','readyMs','fillMs','sendMs','fillP95Ms','sendP95Ms','heapMiB','retainedMiB','longTasks'])
      assert(Number.isFinite(row[metric]) && row[metric]>=0,metric+' at '+row.pages+' pages');
    return verifyLoad(lines);
  } else if (option.startsWith('--soak=')) {
    return readSoak(lines,Number(option.split('=')[1]),verifySoak);
  } else if (option.startsWith('--seed=')) {
    const seed = option.split('=')[1];
    assert(lines.some(l=>l.startsWith('PASS '+seed+' ') && / [1-9]\d* operations 12 independent simulated submissions$/.test(l)));
  } else {
    assert.equal(option,'--fixed');
    assert(lines.includes('PASS 12 pages, 60 selections, independent stale drafts, native clear, isolated edits and simulated submits while scrolling'));
  }
}

function readSoak(lines,rounds,assess) {
    const done = lines.filter(l=>l.startsWith('PASS round '));
    assert.equal(done.length,rounds);
    done.forEach((l,i)=>assert(l.startsWith('PASS round '+(i+1)+' events '+(i+1)*12+' elapsedMs ') &&
      / elapsedMs \d+$/.test(l)));
    const result=assess(lines,rounds);
    const readOnce=prefix=>{
      const found=lines.filter(line=>line.startsWith(prefix));
      assert.equal(found.length,1,'expected one '+prefix);
      return JSON.parse(found[0].slice(prefix.length));
    };
    const retained=readOnce('SOAK_RETAINED ');
    assert(Array.isArray(retained)&&retained.length===12&&retained.every(size=>Number.isFinite(size)&&size>0));
    verifyRelease(readOnce('RELEASE '),12);
    assert(readOnce('AFTER_CLOSE ').processes>0);
    return result;
}

function auditSoak(lines) {
  const {samples,failures}=readSoak(lines,834,assessSoak);
  const rows=samples.map(({index,values})=>({...values,index}));
  const first=rows.find(row=>row.index===450).privateMiB;
  const increase=rows.at(-1).privateMiB-first;
  assert(Number.isFinite(increase) && first>0);
  return {samples:rows,failures,increase,growth:100*increase/first};
}

function run(level, day=new Date().toISOString().slice(0,10), comparison=process.env.BEYOND_REPLAY_INJECT) {
  const options = plan(level,day);
  const dir = fs.mkdtempSync('stability-results-');
  const log = line => {
    fs.appendFileSync(dir+'/run.log',line+'\n');
    console.log(line);
  };
  const inject = level==='load' && comparison || 'payload/resources/app/patch/inject';
  log(JSON.stringify({day,level,options,inject}));
  for (const option of options) {
    const args = ['tests/e2e/multi-page.cjs',inject,option];
    log('Replay: node '+args.join(' '));
    const result = spawnSync(process.execPath,args,{encoding:'utf8',timeout:option.startsWith('--soak=') ? 7200000 : 600000,
      windowsHide:true,maxBuffer:8*1024*1024});
    log(result.stdout || '');
    if (result.stderr) log(result.stderr);
    if (result.error) throw result.error;
    assert.equal(result.status,0,option+' failed, see '+dir);
    checkResult(option,result.stdout);
  }
  log('PASS '+level+' '+day);
  return dir+'/run.log';
}

if (require.main === module) {
  assert(process.argv.length===3 || process.argv.length===4);
  run(...process.argv.slice(2));
}
module.exports = {plan,checkResult,run,auditSoak};
