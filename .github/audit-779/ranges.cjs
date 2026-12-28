// Keep only registry identifiers and counts. Raw V8 files stay on the runner.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const suite=process.env.SUITE;
const folder=path.join(process.env.RUNNER_TEMP,'v8-'+suite);
const cases=new Map();
for(const line of fs.readFileSync('tests/fixtures/regressions.tsv','utf8').trimEnd().split(/\r?\n/).slice(1)){
  const [id,rank,,name,needle]=line.split('\t');
  if(!name.startsWith('tests/')||!name.endsWith('.cjs')||needle==='-')continue;
  const url=pathToFileURL(name).href;
  const code=fs.readFileSync(name,'utf8');
  const row={id,rank,name,offset:code.indexOf(needle),max:0,observed:false};
  if(row.offset<0 || row.offset!==code.lastIndexOf(needle))continue;
  if(!cases.has(url))cases.set(url,[]);
  cases.get(url).push(row);
}
for(const filename of fs.readdirSync(folder)){
  if(!filename.endsWith('.json'))continue;
  const report=JSON.parse(fs.readFileSync(path.join(folder,filename),'utf8'));
  for(const {url,functions} of report.result){
    if(!cases.has(url))continue;
    for(const row of cases.get(url)){
      let width=Infinity,count=0;
      // Offsets are UTF-16 code units. The tightest enclosing execution range
      // can cover multiple statements and is not an assertion-level trace.
      for(const {ranges} of functions)for(const {startOffset:a,endOffset:b,count:n} of ranges){
        if(a<=row.offset && row.offset<b && b-a<width){width=b-a;count=n;}
      }
      if(Number.isFinite(width)){
        row.observed=true;
        row.max=Math.max(row.max,count);
      }
    }
  }
}
const results=[];
for(const rows of cases.values())for(const row of rows){
  if(row.observed)results.push([row.id,row.rank,row.name,suite,row.max].join('\t'));
}
fs.writeFileSync('ranges-'+suite+'.tsv',results.join('\n')+'\n');
console.log('::notice title=V8 ranges::',suite,results.length,results.filter(s=>s.includes('\tP0\t')).map(s=>{
  const r=s.split('\t');return r[0]+'='+r[4];
}).join(' '));
