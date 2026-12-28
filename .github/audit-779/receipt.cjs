'use strict';

const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {plan,checkResult}=require('../../tests/e2e/stability-run.cjs');
const {LEVEL:level,AUDIT_STAGE:stage,GITHUB_SHA:sha}=process.env;
const root='replay-proof';
const logs=fs.readdirSync(root,{recursive:true}).filter(p=>path.basename(p)==='run.log');
const data=new Map();
for(const file of logs){
  const log=fs.readFileSync(path.join(root,file),'utf8').trimEnd();
  const [header,...lines]=log.split(/\r?\n/);
  const info=JSON.parse(header);
  assert.equal(info.level,level);
  assert.deepEqual(info.options,plan(level,info.day));
  assert.equal(lines.at(-1),'PASS '+level+' '+info.day);
  const prefix='Replay: node tests/e2e/multi-page.cjs '+info.inject+' ';
  const starts=lines.flatMap((s,i)=>s.startsWith(prefix)?[i]:[]);
  assert.deepEqual(starts.map(i=>lines[i].slice(prefix.length)),info.options);
  for(const [i,start] of starts.entries()){
    checkResult(info.options[i],lines.slice(start+1,starts[i+1]).join('\n'));
  }
  const name=info.inject.startsWith('comparison/')?'779':'candidate';
  assert.equal(info.inject,(name==='779'?'comparison/':'')+'payload/resources/app/patch/inject');
  assert(!data.has(name));
  const loads=lines.filter(l=>l.startsWith('LOAD ')).map(l=>JSON.parse(l.slice(5)));
  if(info.options.includes('--load-full')){
    const raw=lines.filter(l=>l.startsWith('SAMPLES ')).map(l=>JSON.parse(l.slice(8)));
    assert.equal(raw.length,7);
    for(const [i,row] of loads.entries()){
      assert.equal(raw[i].pages,row.pages);
      for(const k of ['fill','send','switch']){
        assert.equal(raw[i][k].length,row.pages*(k==='switch'?5:1));
        assert.equal(row.latency[k].n,raw[i][k].length);
        assert.equal(row.latency[k].over500,raw[i][k].filter(t=>t>500).length);
      }
    }
  }
  data.set(name,loads);
  const seeds=info.options.filter(o=>o.startsWith('--seed='));
  const events=lines.filter(l=>l.startsWith('PASS round ')).length*12;
  console.log('::notice title=Verified archive::',stage,name,sha,info.day,seeds.length,seeds[0],seeds.at(-1),events,'events',loads.length,'loads');
}
assert.deepEqual([...data.keys()].sort(),level==='load'?['779','candidate']:['candidate']);
const summary=['## '+stage+' '+sha,'','|build|pages|ready|actions|fill P95|send P95|send >500|tasks|heap|retained|RSS|','|---|---|---|---|---|---|---|---|---|---|---|'];
for(const [name,rows] of data)for(const row of rows){
  const values=[name,row.pages,row.readyMs,row.actionsMs,row.fillP95Ms,row.sendP95Ms,row.latency.send.over500,row.longTasks,row.heapMiB,row.retainedMiB,row.rssMiB??'NA'];
  summary.push('|'+values.join('|')+'|');
  if(row.pages===50)console.log('::notice title=50 pages::',stage,name,JSON.stringify(row));
}
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary.join('\n')+'\n');
