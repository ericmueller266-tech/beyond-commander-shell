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
    if (id==='R04'||id==='R06') assert.equal(sources.get(file).split(anchor).length,2,id+' requires one assertion');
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
    ...ids('874-S',14),...ids('874-B',7),...ids('874-C',4),...ids('874-H',9),...ids('874-T',3),...ids('874-U',3),...ids('874-G',7),
    ...ids('794-W',6),...ids('794-D',3),...ids('794-M',8),...ids('794-G',8),...ids('794-P',3),...ids('794-C',5),'794-S1',
    '775-GV','775-UI','775-EM','779-F1','779-P1','779-U1',
    ...ids('779-L',5),
    ...ids('779-W',8),'779-Z1','779-P2','779-P3','779-I1','779-I2','779-T2','779-M2','779-C1',
    ...ids('779-H',4),...ids('779-K',4),...ids('779-D',16),...ids('779-S',4),'779-M1','779-T1','779-V1',
    ...ids('746-',87),...ids('749-R',7),...ids('749-H',10),...ids('749-S',5),...ids('749-C',6),
    ...'D1 D2 D3 T1 W2 W1 T2 F1 R8 Q1 Q2 Q3'.split(' ').map(k=>'755-'+k),
    ...ids('761-S',8),...ids('761-D',13,2),...ids('761-W',7),...ids('761-T',4),
    ...'edit async C1 WT1 WT2 ST1 CI1 U1 I1 M01 B1 B2 F1 BT1'.split(' ').map(k=>'761-'+k),
    ...ids('R',12,2),...ids('UX',23,2),
    ...'G1 G2 G3 A1 D1 F1 D2 M1 L1 S1 S2 Q1 Q2 W1 R1 H1 I1 Z1 T1 P1 N1 K1 D3 L2 Q3 H2 G4 S3 S4 D4 U1 M2 S5 U2 H3 T2 S6 Q4 U3 T3 D5 P2 U4 U5 S7 U6 U7 U8 U9 U10 U11'.split(' ').map(k=>'769-'+k)
  ]) assert(cases.has(id),id+' missing');
  for(const id of [
    '874-S1','874-S2','874-S3','874-S4','874-S5','874-S8','874-S9','874-S10','874-S11','874-S12','874-S14',
    '874-B1','874-B2','874-B3','874-B5','874-B6','874-C1','874-H8',
    '794-C1','794-C3','794-C5','794-D1','794-W2','794-G8',...ids('779-D',15),'779-S3','779-V1','779-K1','779-K3',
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
  const resource={heapMiB:100,nodes:100,listeners:50,processes:16,cpuMs:10,rssMiB:2000,anonymousMiB:900,privateMiB:800};
  const prior='RESOURCES 1 '+JSON.stringify(resource)+'\nPASS round 1 events 12 elapsedMs 90';
  const complete=prior+'\nSOAK_RETAINED '+JSON.stringify(Array(12).fill(100))+
    '\nRELEASE {"pages":12,"closed":12,"contexts":0,"targets":0}\nAFTER_CLOSE {"processes":4}';
  checkResult('--soak=1',complete);
  assert.throws(()=>checkResult('--soak=1',prior),/SOAK_RETAINED/);
  assert.throws(()=>checkResult('--soak=1',complete.replace('"targets":0','"targets":1')),/incomplete page release/);
  assert.throws(()=>checkResult('--soak=1','PASS round 1 events 12 elapsedMs 90'),/missing soak/);
  assert.throws(()=>checkResult('--soak=2','PASS round 1 events 12 elapsedMs 90'));
  assert.throws(()=>checkResult('--soak=1','PASS round 1 events 12 elapsedMs '));
  assert.throws(()=>checkResult('--fixed','PASS 12 pages, 60 selections,'));
  assert.throws(()=>checkResult('--load-full',[1,5,10,20,25,30,50].map(p=>'LOAD '+JSON.stringify({pages:p})).join('\n')));
  assert.throws(()=>checkResult('--load-full','LOAD {"pages":50}'));
  const report=[1,5,10,20,25,30,50].map(pages=>'LOAD '+JSON.stringify({pages,actionsMs:30,readyMs:25,
    fillMs:2,sendMs:3,fillP95Ms:4,sendP95Ms:6,heapMiB:24,retainedMiB:14,longTasks:0})).join('\n');
  assert.throws(()=>checkResult('--load-full',report),/missing samples/);
  for(const key of ['fillP95Ms','sendP95Ms','retainedMiB'])
    assert.throws(()=>checkResult('--load-full',report.replace(key,'missing')));
});

test('paired soak records old growth and requires a strict improvement on the candidate',()=>{
  const {auditSoak}=require('./e2e/stability-run.cjs');
  const {verify874Pair}=require('./e2e/performance-evidence.cjs');
  const base='a89c789bd6f6fcd4b82c2ab46335fbd0b1dc5110';
  const report=(increase,anon=20)=>{
    const lines=[];
    for(let n=1;n<=834;n++){
      lines.push('PASS round '+n+' events '+n*12+' elapsedMs '+n);
      if(n===1||n%50===0||n===834){
        const late=Math.max(0,n-450)/384;
        lines.push('RESOURCES '+n+' '+JSON.stringify({rssMiB:2000,privateMiB:800+Math.round(increase*late),
          anonymousMiB:850+Math.round(anon*late),heapMiB:80,listeners:30,nodes:100,processes:15,cpuMs:n}));
      }
    }
    return lines.concat('SOAK_RETAINED '+JSON.stringify(Array(12).fill(100)),
      'RELEASE {"pages":12,"closed":12,"contexts":0,"targets":0}','AFTER_CLOSE {"processes":3}');
  };
  const old=report(110),A=auditSoak(old),B=auditSoak(report(80));
  assert.equal(B.growth,10);
  verify874Pair(base,A,B);
  assert.throws(()=>verify874Pair(base,B,B),/must reduce/);
  assert.throws(()=>verify874Pair(base,A,auditSoak(report(81))),/10%/);
  assert.throws(()=>verify874Pair(base,A,{...B,increase:110}),/actual MiB/);
  assert.throws(()=>verify874Pair('0'.repeat(40),A,B));
  assert.throws(()=>auditSoak(old.slice(0,-1)),/AFTER_CLOSE/);
  assert.throws(()=>auditSoak(old.filter(s=>!s.startsWith('PASS round 834 '))));
  assert.throws(()=>auditSoak(old.filter(s=>!s.startsWith('RESOURCES 450 '))),/missing soak/);
  if(process.platform==='linux'){
    assert(A.failures.some(reason=>reason.includes('sustained late private')));
    assert.throws(()=>checkResult('--soak=834',old.join('\n')),/sustained late private/);
    assert.throws(()=>checkResult('--soak=834',report(81).join('\n')),/10%/);
    assert.throws(()=>verify874Pair(base,A,auditSoak(report(50,150))),/sustained late anonymous/);
  }
});

test('distinguishes warm-up from sustained late memory growth',()=>{
  const {verifySoak}=require('./e2e/performance-evidence.cjs');
  const rows=(step,privateStep=4)=>[1,...Array.from({length:16},(_,i)=>50*(i+1)),834].map((r,i)=>
    'RESOURCES '+r+' '+JSON.stringify({rssMiB:2000,anonymousMiB:i===0?400:900+step*i,privateMiB:i===0?350:800+privateStep*i,
      heapMiB:200,listeners:3,nodes:100,processes:4,cpuMs:100}));
  verifySoak(rows(4),834);
  assert.throws(()=>verifySoak(rows(4).slice(1),834),/missing soak/);
  if(process.platform==='linux'){
    assert.throws(()=>verifySoak(rows(30),834),/sustained late anonymous/);
    assert.throws(()=>verifySoak(rows(4,30),834),/sustained late private/);
  }
});
