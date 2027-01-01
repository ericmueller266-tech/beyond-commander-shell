'use strict';
// The audit uses the same driver on both sides. Preserve the raw log before
// validation, including errors and incomplete runs. No filter based on timing.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync,spawnSync}=require('node:child_process');
const {verifyLoad,verifyBuilds,auditSizes}=require('./performance-evidence.cjs');
const {checkResult}=require('./stability-run.cjs');
const {compare}=require('./performance-pairs.cjs');
const {GITHUB_SHA:head,BASE:base,RUNNER_NAME:runner,ImageVersion:image}=process.env;
const mode=process.argv[2], order=process.argv[3];
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert(['load','soak'].includes(mode) && ['AB','BA'].includes(order));
verifyBuilds(base,head,dir=>execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim());
const dir='evidence/'+mode+'-'+order;
fs.mkdirSync(dir,{recursive:true});
const evidence={base,head,mode,order,runner,image,machine:require('node:os').hostname(),node:process.version,browser:require('playwright/package.json').version,trials:[]};
const save=()=>fs.writeFileSync(dir+'/measurements.json',JSON.stringify(evidence,null,2));
const stat=values=>{
  const s=values.slice().sort((a,b)=>a-b), n=s.length;
  return {n,p50:(s[(n-1)>>1]+s[n>>1])/2,p95:s[Math.ceil(n*.95)-1],p99:s[Math.ceil(n*.99)-1],max:s[n-1],
    ...Object.fromEntries([300,500,1000].map(t=>['over'+t,s.filter(x=>x>t).length]))};
};
function load(lines){
  const verified=verifyLoad(lines,true);
  const read=prefix=>{
    const data=lines.filter(s=>s.startsWith(prefix+' ')).map(s=>JSON.parse(s.slice(prefix.length+1)));
    assert.deepEqual(data.map(r=>r.pages),auditSizes,prefix);
    return data;
  };
  const samples=read('SAMPLES'),idle=read('IDLE'),work=read('HOST_WORK'),closed=read('AFTER_CLOSE');
  return verified.map((r,i)=>{
    const sample=samples[i];
    assert(work[i].peak>0 && work[i].burst>0 && work[i].pending>=0);
    assert(closed[i].processes>0 && idle[i].ms>=1900);
    return {...r,idle:idle[i],work:work[i],closed:closed[i],
      tails:Object.fromEntries(['fill','send','switch','scrollFrame'].map(k=>[k,stat(sample[k].flat())]))};
  });
}
function soak(lines){
  const samples=lines.filter(s=>s.startsWith('RESOURCES ')).map(s=>{
    const [,index,json]=/^RESOURCES (\d+) (.+)$/.exec(s);
    return {index:+index,...JSON.parse(json)};
  });
  const tail=samples.filter(r=>r.index>834/2);
  const growth=100*(tail.at(-1).privateMiB/tail[0].privateMiB-1);
  return {samples,growth};
}
const runs=mode==='load'?['AB','BA','BA','AB']:[order];
const errors=[];
for(const sequence of runs){
  const trial={order:sequence};
  evidence.trials.push(trial);
  for(const side of sequence){
    const path=(side==='A'?'comparison/':'')+'payload/resources/app/patch/inject';
    const flag=mode==='load'?'--load-audit':'--soak=834';
    const filename=evidence.trials.length+side+'.log';
    trial[side+'Log']=filename;
    trial[side+'Start']=new Date().toISOString();
    save();
    const fd=fs.openSync(dir+'/'+filename,'w');
    const result=spawnSync(process.execPath,['tests/e2e/multi-page.cjs',path,flag],{
      stdio:['ignore',fd,fd],timeout:mode==='load'?1200000:7200000});
    fs.closeSync(fd);
    trial[side+'End']=new Date().toISOString();
    const raw=fs.readFileSync(dir+'/'+filename,'utf8'),lines=raw.split(/\r?\n/);
    try{
      if(result.error)throw result.error;
      assert.equal(result.status,0,'driver exit '+result.status);
      if(mode==='load'){
        trial[side]=load(lines);
        const fifty=trial[side].find(r=>r.pages===50);
        console.log(filename,JSON.stringify(fifty.tails),fifty.privateMiB);
      }else{
        trial[side]=soak(lines);
        console.log('::notice::'+side+' private memory growth '+trial[side].growth.toFixed(2)+'%');
        checkResult(flag,raw);
        if(side==='B')assert(trial[side].growth<=10,'candidate exceeds 10% late private growth');
      }
    }catch(error){
      errors.push(filename+' '+error.message);
      console.log('::error::'+filename+' '+error.message+' '+raw.slice(-700).replace(/[\r\n]/g,' '));
    }
    evidence.errors=errors;
    save();
  }
}
assert.deepEqual(errors,[]);
if(mode==='load'){
  // Apply the established budget to all seven reference sizes. The two extra
  // sizes have full evidence but no invented historical budgets.
  const original=rows=>rows.filter(r=>![40,60].includes(r.pages));
  compare(evidence.trials.map(({order,A,B})=>({order,A:original(A),B:original(B)})));
}
console.log('PASS',mode,order);
