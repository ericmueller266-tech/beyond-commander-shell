// Emit only the test fixture for replay by a second process on this disposable runner.
'use strict';
const fs=require('node:fs');
const {chromium}=require('playwright');
const probe=require('../../tests/e2e/replies-import.cjs');

(async()=>{
  const build=process.argv[3];
  const expected=build==='779'?['first','incoming']:['concurrent','incoming'];
  const browser=await chromium.launch();
  let delta;
  try{
    await probe(browser,null,null,req=>{delta=req;});
    if(build==='779')throw Error('missing original failure');
  }catch(e){
    if(build!=='779'||!delta||e.code!=='ERR_ASSERTION')throw e;
  }finally{await browser.close();}
  const assert=require('node:assert/strict');
  for(const key of ['terms','phrases']){
    assert.deepEqual(delta.before[key].map(r=>r.id),['concurrent']);
    assert.deepEqual(delta.next[key].map(r=>r.id),expected);
  }
  fs.writeFileSync('delta-'+build+'.json',JSON.stringify(delta),{flag:'wx'});
})().catch(e=>{console.error(e);process.exitCode=1;});
