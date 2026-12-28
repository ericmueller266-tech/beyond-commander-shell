'use strict';

const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {plan,checkResult}=require('../../tests/e2e/stability-run.cjs');
const {LEVEL:level,AUDIT_STAGE:stage}=process.env;
const sha=process.env.ARCHIVED_SHA||process.env.GITHUB_SHA;
const root='replay-proof';
const logs=fs.readdirSync(root,{recursive:true}).filter(p=>path.basename(p)==='run.log');
const data=new Map();
assert.equal(logs.length,level==='load'?2:1);
for(const file of logs){
  const log=fs.readFileSync(path.join(root,file),'utf8').trimEnd();
  const [header,...lines]=log.split(/\r?\n/);
  const info=JSON.parse(header);
  assert.equal(info.level,level);
  assert.deepEqual(info.options,plan(level,info.day));
  assert.equal(lines.at(-1),'PASS '+level+' '+info.day);
  const prefix='Replay: node tests/e2e/multi-page.cjs '+info.inject+' ';
  // Fixed and seeded children echo the outer command before launching
  // the browser. Soak and load have only the outer command.
  const markers=lines.flatMap((s,i)=>s.startsWith(prefix)?[i]:[]);
  const starts=[];
  let index=0;
  for(const option of info.options){
    const start=markers[index++];
    assert.equal(lines[start],prefix+option);
    starts.push(start);
    if(option==='--fixed'||option.startsWith('--seed=')){
      assert.equal(markers[index++],start+1);
      assert.equal(lines[start+1],prefix+option);
    }
  }
  assert.equal(markers.length,index);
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
      if (!process.env.ARCHIVED_SHA) {
        assert.equal(raw[i].fillSteps.length,row.pages);
        for (const [index,m] of raw[i].fillSteps.entries()) {
          const parts=['ready','click','select','insert','read'].map(k=>m[k]);
          assert(parts.every(v=>Number.isFinite(v)&&v>=0));
          assert(Math.abs(parts.reduce((x,y)=>x+y,0)-raw[i].fill[index])<0.001);
        }
      }
      for(const k of ['fill','send','switch']){
        assert.equal(raw[i][k].length,row.pages*(k==='switch'?5:1));
        assert.equal(row.latency[k].n,raw[i][k].length);
        assert.equal(row.latency[k].over500,raw[i][k].filter(t=>t>500).length);
      }
    }
  }
  data.set(name,loads);
  const seeds=info.options.filter(o=>o.startsWith('--seed='));
  const resources=lines.filter(l=>l.startsWith('RESOURCES '));
  if(resources.length)console.log('::notice title=Resource trend::',stage,resources[0],resources.at(-1));
  const events=lines.filter(l=>l.startsWith('PASS round ')).length*12;
  console.log('::notice title=Verified archive::',stage,name,name==="779"?"4fb876d56061a7c7bb1bd0c69d479642d21b1079":sha,info.day,seeds.length,seeds[0],seeds.at(-1),events,'events',loads.length,'loads');
}
assert.deepEqual([...data.keys()].sort(),level==='load'?['779','candidate']:['candidate']);
const summary=['## '+stage+' '+sha,'','|build|pages|ready|actions|fill P95|send P95|send >500|tasks|heap|retained|RSS|','|---|---|---|---|---|---|---|---|---|---|---|'];
for(const [name,rows] of data)for(const row of rows){
  const values=[name,row.pages,row.readyMs,row.actionsMs,row.fillP95Ms,row.sendP95Ms,row.latency.send.over500,row.longTasks,row.heapMiB,row.retainedMiB,row.rssMiB??'NA'];
  summary.push('|'+values.join('|')+'|');
  if(row.pages===30||row.pages===50)console.log('::notice title='+row.pages+' pages::',stage,name,JSON.stringify(row));
}
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary.join('\n')+'\n');
