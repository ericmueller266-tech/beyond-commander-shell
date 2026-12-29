'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {plan,checkResult} = require('./e2e/stability-run.cjs');

test('historical regression references still resolve; P0 entries name an actual test location',()=>{
  const lines = fs.readFileSync(path.join(__dirname,'fixtures/regressions.tsv'),'utf8').trimEnd().split(/\r?\n/);
  const cases = new Map(), sources = new Map();
  for(const line of lines.slice(1)) {
    const fields = line.split('\t');
    assert.equal(fields.length,5,line);
    const [id,priority,title,file,anchor] = fields;
    assert(id && !cases.has(id) && title && anchor,line);
    assert.match(priority,/^(P[0-3]|重点复查|构建失败|回归)$/);
    assert.match(file,/^(tests|src|installer)\/(?!.*\.\.)[\w./-]+$/);
    if(!sources.has(file)) sources.set(file,fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
    if(priority==='P0') {
      assert(file.startsWith('tests/'),id);
      assert.notEqual(anchor,'-',id);
      assert.equal(sources.get(file).split(anchor).length,2,id+' requires one specific reference');
    }
    if(anchor!=='-') assert(sources.get(file).includes(anchor),id+' case not found in '+file);
    cases.set(id,priority);
  }
  // Historical IDs stay addressable when cases move or share a parameterized test.
  const ids = (prefix,count,pad=1)=>Array.from({length:count},(_,i)=>prefix+String(i+1).padStart(pad,'0'));
  for(const id of [
    '775-GV','775-UI','775-EM','779-F1','779-P1','779-U1',
    '779-W3','779-W4','779-W5','779-W6','779-Z1','779-P2','779-I1',
    '779-D1','779-D2','779-D3','779-D4','779-S1','779-S2','779-M1','779-W1','779-W2','779-T1','779-S3','779-S4',
    ...ids('746-',87),...ids('749-R',7),...ids('749-H',10),...ids('749-S',5),...ids('749-C',6),
    ...'D1 D2 D3 T1 W2 W1 T2 F1 R8 Q1 Q2 Q3'.split(' ').map(k=>'755-'+k),
    ...ids('761-S',8),...ids('761-D',13,2),...ids('761-W',7),...ids('761-T',4),
    ...'edit async C1 WT1 WT2 ST1 CI1 U1 I1 M01 B1 B2 F1 BT1'.split(' ').map(k=>'761-'+k),
    ...ids('R',12,2),...ids('UX',23,2),
    ...'G1 G2 G3 A1 D1 F1 D2 M1 L1 S1 S2 Q1 Q2 W1 R1 H1 I1 Z1 T1 P1 N1 K1 D3 L2 Q3 H2 G4 S3 S4 D4 U1 M2 S5 U2 H3 T2 S6 Q4 U3 T3 D5 P2 U4 U5 S7 U6 U7 U8 U9 U10 U11'.split(' ').map(k=>'769-'+k)
  ]) assert(cases.has(id),id+' missing');
  for(const id of [
    '779-D1','779-D2','779-D3','779-D4','779-D5','779-D6','779-D7','779-D8','779-D9','779-S3','779-V1',
    '746-23','746-24','746-25','746-33','746-35','749-R1','749-R2',...ids('749-C',3),
    ...ids('755-D',3),...ids('761-S',4),'761-S7','761-S8',...ids('761-D',7,2),'761-D12',
    '761-B1','761-B2','R01','R02','R08','R09','R10','769-G1','769-G2','769-G3','769-A1','769-D1','769-S1','769-S2','769-D4','769-D5'
  ]) assert.equal(cases.get(id),'P0',id);
});

test('stability selections are bounded, reproducible, and rotate daily',()=>{
  const day='2026-12-27';
  const nightly=plan('nightly',day);
  assert.deepEqual(plan('nightly',day),nightly);
  assert.equal(new Set(nightly).size,17);
  assert.equal(nightly.at(-1),'--soak=60');
  assert(!plan('weekly','2026-12-28').some(s=>s.startsWith('--seed=') && nightly.includes(s)));
  assert.equal(plan('weekly',day).length,103);
  assert.deepEqual(plan('weekly',day).slice(-2),['--soak=834','--load-full']);
  assert.equal(plan('smoke',day).length,3);
  assert.deepEqual(plan('load',day),['--load-full']);
  assert.throws(()=>plan('weekly','2026-02-30'));
  assert.throws(()=>plan('other',day));
});

test('truncated or unrelated output cannot pass a stress check',()=>{
  for(const option of plan('weekly','2026-12-27')) assert.throws(()=>checkResult(option,''));
  checkResult('--seed=10','PASS 10 130 operations 12 independent simulated submissions\n');
  assert.throws(()=>checkResult('--seed=11','PASS 10 130 operations 12 independent simulated submissions\n'));
  checkResult('--soak=1','PASS round 1 events 12 elapsedMs 90');
  assert.throws(()=>checkResult('--soak=2','PASS round 1 events 12 elapsedMs 90'));
  assert.throws(()=>checkResult('--soak=1','PASS round 1 events 12 elapsedMs '));
  assert.throws(()=>checkResult('--fixed','PASS 12 pages, 60 selections,'));
  assert.throws(()=>checkResult('--load-full',[1,5,10,20,25,30,50].map(p=>'LOAD '+JSON.stringify({pages:p})).join('\n')));
  assert.throws(()=>checkResult('--load-full','LOAD {"pages":50}'));
  const report=[1,5,10,20,25,30,50].map(pages=>'LOAD '+JSON.stringify({pages,actionsMs:30,readyMs:25,
    fillMs:2,sendMs:3,fillP95Ms:4,sendP95Ms:6,heapMiB:24,retainedMiB:14,longTasks:0})).join('\n');
  checkResult('--load-full',report);
  for(const key of ['fillP95Ms','sendP95Ms','retainedMiB'])
    assert.throws(()=>checkResult('--load-full',report.replace(key,'missing')));
});
